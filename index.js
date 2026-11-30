/**
 * Power buttons — Host half.
 *
 * Registers three exact Fetch routes on Connection's authenticated `/api` fence:
 *
 *   POST /api/power.reboot    restart this computer
 *   POST /api/power.poweroff  power this computer off
 *   POST /api/power.windows   reboot into the Windows install once (dual boot)
 *
 * Reboot and power-off resolve the configured executable, answer the browser
 * immediately, then start the command after `delaySeconds` so the response
 * reaches the page before the machine goes down. The Windows action first runs
 * `windowsCommand` to set the firmware's one-shot next boot entry, waits for it,
 * and only then schedules the reboot — a missing privilege or a missing Windows
 * entry reaches the dialog as an error instead of a silent no-op.
 *
 * Because these are exact Fetch routes, they sit behind the same browser-cookie,
 * Host and Origin checks as Remote calls: only the local authenticated page can
 * reach them, and a cross-site request is refused before the handler runs.
 *
 * `?dry=1` validates without changing anything: reboot/power-off resolve their
 * executable, and the Windows action runs its read-only `windowsCheckCommand`
 * (`dsh-boot-windows --check`) instead of setting the boot entry.
 */

import { execFile, spawn } from 'node:child_process';
import { accessSync, constants as fsConstants } from 'node:fs';
import path from 'node:path';

/** Host services required before the routes are registered. */
export const inject = ['connection'];

/** Route of the restart action. */
export const REBOOT_PATH = '/api/power.reboot';

/** Route of the shut-down action. */
export const POWEROFF_PATH = '/api/power.poweroff';

/** Route of the one-shot Windows boot action. */
export const WINDOWS_PATH = '/api/power.windows';

/** Commands and timing used when the row config names none. */
export const DEFAULTS = {
  rebootCommand: ['systemctl', 'reboot'],
  poweroffCommand: ['systemctl', 'poweroff'],
  // Set by the bundle's root/install.sh: a root wrapper that only sets BootNext.
  windowsCommand: ['sudo', '-n', '/usr/local/bin/dsh-boot-windows'],
  windowsCheckCommand: ['sudo', '-n', '/usr/local/bin/dsh-boot-windows', '--check'],
  delaySeconds: 3,
};

/** How long the Windows helper may run before the action reports a timeout. */
const WINDOWS_COMMAND_TIMEOUT_MS = 10_000;

/**
 * Read one configured argv, ignoring malformed entries so defaults survive.
 * @param value - raw `config` field.
 * @returns a copy of a non-empty array of non-empty strings, else undefined.
 */
function argvOf(value) {
  if (!Array.isArray(value) || value.length === 0) return undefined;
  if (!value.every(entry => typeof entry === 'string' && entry !== '')) return undefined;
  return [...value];
}

/**
 * Merge the row config over the defaults.
 * @param raw - value of the row's `config`.
 * @returns commands and a delay clamped to 0–60 seconds.
 */
export function normalizeConfig(raw) {
  const source = typeof raw === 'object' && raw !== null ? raw : {};
  const config = {
    rebootCommand: argvOf(source.rebootCommand) ?? [...DEFAULTS.rebootCommand],
    poweroffCommand: argvOf(source.poweroffCommand) ?? [...DEFAULTS.poweroffCommand],
    windowsCommand: argvOf(source.windowsCommand) ?? [...DEFAULTS.windowsCommand],
    windowsCheckCommand: argvOf(source.windowsCheckCommand) ?? [...DEFAULTS.windowsCheckCommand],
    delaySeconds: DEFAULTS.delaySeconds,
  };
  const delay = source.delaySeconds;
  if (typeof delay === 'number' && Number.isFinite(delay)) {
    config.delaySeconds = Math.min(60, Math.max(0, delay));
  }
  return config;
}

/**
 * Resolve the executable a command line names, the same way a shell would.
 * @param command - first argv entry, either a path or a bare name.
 * @returns the absolute path that will be executed.
 * @throws when no executable file matches, so the caller answers a failure
 * instead of scheduling a command that cannot start.
 */
export function resolveExecutable(command) {
  if (command.includes(path.sep)) {
    accessSync(command, fsConstants.X_OK);
    return path.resolve(command);
  }
  for (const directory of (process.env.PATH ?? '').split(path.delimiter)) {
    if (directory === '') continue;
    const candidate = path.join(directory, command);
    try {
      accessSync(candidate, fsConstants.X_OK);
      return candidate;
    } catch {
      // Keep searching; a missing or non-executable candidate is not an answer.
    }
  }
  throw new Error(`executable not found on PATH: ${command}`);
}

/**
 * Run one command and wait for it, keeping stderr for the dialog.
 * @param argv - executable and arguments.
 * @returns `{ ok: true }`, or `{ ok: false, error }` with the command's message.
 */
export function runSettled(argv) {
  return new Promise((resolve) => {
    execFile(argv[0], argv.slice(1), {
      timeout: WINDOWS_COMMAND_TIMEOUT_MS,
      maxBuffer: 64 * 1024,
    }, (error, _stdout, stderr) => {
      if (error === null) {
        resolve({ ok: true });
        return;
      }
      const detail = String(stderr ?? '').trim() || String(error.message ?? '').trim();
      resolve({ ok: false, error: detail === '' ? 'command failed' : detail });
    });
  });
}

/**
 * Answer with a JSON body the page can read.
 * @param value - serializable payload.
 * @param status - HTTP status.
 * @returns a non-cacheable JSON response.
 */
function json(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    },
  });
}

/**
 * Read a failure as copy the dialog can show.
 * @param error - anything thrown.
 * @returns its message.
 */
function messageOf(error) {
  if (error instanceof Error && error.message !== '') return error.message;
  return String(error);
}

/**
 * Install the routes and the delayed command launcher.
 * @param ctx - Cordis context carrying Connection.
 * @param rawConfig - row config (commands and `delaySeconds`).
 */
export function apply(ctx, rawConfig = {}) {
  const config = normalizeConfig(rawConfig);
  const log = typeof ctx.logger === 'function' ? ctx.logger('power-buttons') : (ctx.logger ?? console);
  const timers = new Set();

  // A pending reboot must not survive the plugin that scheduled it.
  ctx.effect(() => () => {
    for (const timer of timers) clearTimeout(timer);
    timers.clear();
  }, 'power-buttons: pending power actions');

  /**
   * Start one command after the configured delay.
   * @param action - action name, for the log line.
   * @param argv - executable and arguments.
   */
  const schedule = (action, argv) => {
    const timer = setTimeout(() => {
      timers.delete(timer);
      try {
        const child = spawn(argv[0], argv.slice(1), { detached: true, stdio: 'ignore' });
        child.on('error', (error) => { log.error(`power-buttons: ${action} command failed`, error); });
        child.unref();
      } catch (error) {
        log.error(`power-buttons: ${action} command failed`, error);
      }
    }, config.delaySeconds * 1000);
    timers.add(timer);
  };

  /**
   * Build the Fetch handler for a restart or shut-down action.
   * @param action - `reboot` or `poweroff`.
   * @returns a handler that validates, optionally dry-runs, then schedules.
   */
  const powerHandler = action => async (request) => {
    const argv = action === 'reboot' ? config.rebootCommand : config.poweroffCommand;
    let executable;
    try {
      executable = resolveExecutable(argv[0]);
    } catch (error) {
      return json({ ok: false, action, error: messageOf(error) }, 500);
    }
    if (new URL(request.url).searchParams.get('dry') === '1') {
      return json({ ok: true, action, dryRun: true, executable, delaySeconds: config.delaySeconds });
    }
    schedule(action, argv);
    log.info?.(`power-buttons: ${action} in ${config.delaySeconds}s via ${executable}`);
    return json({ ok: true, action, delaySeconds: config.delaySeconds });
  };

  /**
   * Set the one-shot Windows boot entry, then reboot.
   * @param request - the page's POST; `?dry=1` runs the read-only check instead.
   * @returns the JSON answer the dialog renders.
   */
  const windowsHandler = async (request) => {
    const dryRun = new URL(request.url).searchParams.get('dry') === '1';
    const argv = dryRun ? config.windowsCheckCommand : config.windowsCommand;
    try {
      resolveExecutable(argv[0]);
    } catch (error) {
      return json({ ok: false, action: 'windows', error: messageOf(error) }, 500);
    }
    const result = await runSettled(argv);
    if (!result.ok) {
      return json({ ok: false, action: 'windows', error: result.error }, 500);
    }
    if (dryRun) {
      return json({ ok: true, action: 'windows', dryRun: true, delaySeconds: config.delaySeconds });
    }
    schedule('windows', config.rebootCommand);
    log.info?.(`power-buttons: windows boot entry set; reboot in ${config.delaySeconds}s`);
    return json({ ok: true, action: 'windows', delaySeconds: config.delaySeconds });
  };

  ctx.effect(
    () => ctx.connection.fetch.register({
      path: REBOOT_PATH,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: powerHandler('reboot'),
    }),
    'power-buttons: reboot route',
  );
  ctx.effect(
    () => ctx.connection.fetch.register({
      path: POWEROFF_PATH,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: powerHandler('poweroff'),
    }),
    'power-buttons: power off route',
  );
  ctx.effect(
    () => ctx.connection.fetch.register({
      path: WINDOWS_PATH,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: windowsHandler,
    }),
    'power-buttons: windows route',
  );
}
