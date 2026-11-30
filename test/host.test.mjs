/**
 * Host-half checks that never touch the machine's power state: a fake command
 * line writes a file, so the route contract (validation, dry run, delayed
 * spawn, JSON answer) is exercised end to end without rebooting anything.
 *
 * Run with: node --test test/host.test.mjs
 */

import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  apply, normalizeConfig, resolveExecutable, POWEROFF_PATH, REBOOT_PATH, WINDOWS_PATH,
} from '../index.js';

/** Collect the routes one apply() registered, with a stand-in logger. */
function install(config) {
  const routes = new Map();
  const errors = [];
  const ctx = {
    logger: () => ({ info() {}, warn() {}, error: (...args) => { errors.push(args); } }),
    effect: (factory) => {
      const dispose = factory();
      return dispose;
    },
    connection: {
      fetch: {
        register(route) {
          routes.set(route.path, route);
          return () => { routes.delete(route.path); };
        },
      },
    },
  };
  apply(ctx, config);
  return { routes, errors };
}

/** POST one route the way the browser does. */
function post(route, query = '') {
  return route.fetch(new Request(`http://dsh.internal/api${query}`, { method: 'POST' }));
}

/** Write one word to `file` as a stand-in command. */
function writer(file, word) {
  return ['/bin/sh', '-c', `printf %s ${word} > ${JSON.stringify(file)}`];
}

/** Let a scheduled command run. */
function settle(ms = 700) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

test('normalizeConfig keeps defaults and clamps the delay', () => {
  const defaults = normalizeConfig({});
  assert.deepEqual(defaults.rebootCommand, ['systemctl', 'reboot']);
  assert.deepEqual(defaults.poweroffCommand, ['systemctl', 'poweroff']);
  assert.deepEqual(defaults.windowsCommand, ['sudo', '-n', '/usr/local/bin/dsh-boot-windows']);
  assert.deepEqual(defaults.windowsCheckCommand, ['sudo', '-n', '/usr/local/bin/dsh-boot-windows', '--check']);
  assert.equal(defaults.delaySeconds, 3);
  assert.equal(normalizeConfig({ delaySeconds: -5 }).delaySeconds, 0);
  assert.equal(normalizeConfig({ delaySeconds: 999 }).delaySeconds, 60);
  assert.deepEqual(normalizeConfig({ rebootCommand: [] }).rebootCommand, ['systemctl', 'reboot']);
  assert.deepEqual(normalizeConfig({ rebootCommand: ['a', 1] }).rebootCommand, ['systemctl', 'reboot']);
});

test('resolveExecutable finds a PATH command and rejects a missing one', () => {
  assert.match(resolveExecutable('sh'), /(^|\/)sh$/);
  assert.throws(() => resolveExecutable('dsh-no-such-command-xyz'), /not found on PATH/);
});

test('dry run reports the executable and schedules nothing', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'power-buttons-dry-'));
  const marker = path.join(directory, 'rebooted');
  try {
    const { routes } = install({
      rebootCommand: writer(marker, 'ok'),
      delaySeconds: 0.2,
    });
    const response = await post(routes.get(REBOOT_PATH), '?dry=1');
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.ok, true);
    assert.equal(body.dryRun, true);
    assert.equal(body.action, 'reboot');
    assert.equal(body.executable, '/bin/sh');
    assert.equal(body.delaySeconds, 0.2);
    await new Promise(resolve => setTimeout(resolve, 400));
    await assert.rejects(readFile(marker, 'utf8'), /ENOENT/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('a real POST answers first and then starts the command', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'power-buttons-run-'));
  const marker = path.join(directory, 'powered');
  try {
    const { routes, errors } = install({
      poweroffCommand: writer(marker, 'off'),
      delaySeconds: 0.3,
    });
    const response = await post(routes.get(POWEROFF_PATH));
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.ok, true);
    assert.equal(body.action, 'poweroff');
    // The answer comes back before the command has run.
    await assert.rejects(readFile(marker, 'utf8'), /ENOENT/);
    await new Promise(resolve => setTimeout(resolve, 900));
    assert.equal(await readFile(marker, 'utf8'), 'off');
    assert.deepEqual(errors, []);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('a missing executable fails before anything is scheduled', async () => {
  const { routes } = install({ rebootCommand: ['dsh-no-such-command-xyz'], delaySeconds: 0 });
  const response = await post(routes.get(REBOOT_PATH));
  assert.equal(response.status, 500);
  const body = await response.json();
  assert.equal(body.ok, false);
  assert.match(body.error, /not found on PATH/);
});

test('the Windows action sets the boot entry first, then holds the reboot', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'power-buttons-win-'));
  const bootEntry = path.join(directory, 'bootnext');
  const rebooted = path.join(directory, 'rebooted');
  try {
    const { routes, errors } = install({
      windowsCommand: writer(bootEntry, 'windows'),
      rebootCommand: writer(rebooted, 'rebooted'),
      delaySeconds: 0.3,
    });
    const response = await post(routes.get(WINDOWS_PATH));
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.ok, true);
    assert.equal(body.action, 'windows');
    // The boot entry is already set when the page hears back.
    assert.equal(await readFile(bootEntry, 'utf8'), 'windows');
    await assert.rejects(readFile(rebooted, 'utf8'), /ENOENT/);
    await settle();
    assert.equal(await readFile(rebooted, 'utf8'), 'rebooted');
    assert.deepEqual(errors, []);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('the Windows dry run checks the setup without scheduling a reboot', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'power-buttons-wincheck-'));
  const rebooted = path.join(directory, 'rebooted');
  try {
    const { routes } = install({
      windowsCheckCommand: ['/bin/sh', '-c', 'exit 0'],
      rebootCommand: writer(rebooted, 'rebooted'),
      delaySeconds: 0.2,
    });
    const response = await post(routes.get(WINDOWS_PATH), '?dry=1');
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.dryRun, true);
    assert.equal(body.action, 'windows');
    await settle(500);
    await assert.rejects(readFile(rebooted, 'utf8'), /ENOENT/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('a failing Windows setup reports stderr and schedules no reboot', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'power-buttons-winfail-'));
  const rebooted = path.join(directory, 'rebooted');
  try {
    const { routes } = install({
      windowsCommand: ['/bin/sh', '-c', 'echo "sudo: a password is required" >&2; exit 1'],
      rebootCommand: writer(rebooted, 'rebooted'),
      delaySeconds: 0.2,
    });
    const response = await post(routes.get(WINDOWS_PATH));
    assert.equal(response.status, 500);
    const body = await response.json();
    assert.equal(body.ok, false);
    assert.match(body.error, /a password is required/);
    await settle(500);
    await assert.rejects(readFile(rebooted, 'utf8'), /ENOENT/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('every route is registered as a POST-only exact route', () => {
  const { routes } = install({});
  assert.deepEqual([...routes.keys()].sort(), [POWEROFF_PATH, REBOOT_PATH, WINDOWS_PATH].sort());
  for (const route of routes.values()) {
    assert.deepEqual([...route.methods], ['POST']);
    assert.equal(route.requestBody, 'buffered');
  }
});
