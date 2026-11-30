/**
 * Render-time smoke test for the Client half.
 *
 * The header entry is rendered with a real React (the shell ships 18.3.1) in two
 * ways: the closed control, and every dialog step. A render-time exception is
 * exactly what makes the slot entry collapse into an invisible button, and the
 * Host-side tests cannot see it.
 *
 * Needs a Node-resolvable `react` and `react-dom` 18/19. Point the test at any
 * `node_modules` that has them, or it skips:
 *
 *   POWER_BUTTONS_REACT_DIR=/path/to/node_modules node --test test/
 *
 * Portals are flattened (the dialog's tree is asserted without a DOM), and each
 * dialog step is reached by preloading the component's state seats.
 */

import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import test from 'node:test';

/** Directory holding react and react-dom, or undefined to skip. */
const reactDir = process.env.POWER_BUTTONS_REACT_DIR;

/** Capture the client module's registration without a browser kernel. */
const entries = [];
globalThis.window = { __ModuleLoader__: { load: entry => entries.push(entry) } };
// The dialog names document.body as its portal target; the flattened
// createPortal never mounts, so an inert placeholder is enough.
globalThis.document = { body: { nodeType: 1, nodeName: 'BODY' } };

const available = reactDir !== undefined && existsSync(path.join(reactDir, 'react/package.json'));
const skip = available ? false : 'set POWER_BUTTONS_REACT_DIR to a node_modules with react/react-dom';

/** Load the Client bundle and build its component against one react-dom face. */
async function loadComponent(react, dom) {
  const entry = entries[0];
  assert.equal(entry?.id, '@local/power-buttons');
  let component;
  const plugin = entry.factory((name) => {
    if (name === 'react') return react;
    if (name === 'react-dom') return dom;
    throw new Error(`unexpected module request: ${name}`);
  });
  plugin.apply({
    effect: factory => factory(),
    locale: { register: () => () => {} },
    slots: {
      inject: (_key, callback) => callback(),
      register: (_options, registered) => { component = registered; return () => {}; },
    },
  });
  return component;
}

test('the header control renders on its own, with no dialog mounted', { skip }, async () => {
  const require = createRequire(path.join(reactDir, 'noop.js'));
  const React = require('react');
  const ReactDOM = require('react-dom');
  const { renderToStaticMarkup } = require('react-dom/server');
  await import('../client.js');
  const component = await loadComponent(React, ReactDOM);
  const markup = renderToStaticMarkup(React.createElement(component, { t: key => key }));
  assert.match(markup, /class="dsh-pb__button"/);
  assert.match(markup, /aria-haspopup="dialog"/);
  assert.doesNotMatch(markup, /class="dsh-pb-layer"/, 'a closed dialog must not mount its layer');
});

test('every dialog step renders', { skip }, async () => {
  const require = createRequire(path.join(reactDir, 'noop.js'));
  const React = require('react');
  const ReactDOM = require('react-dom');
  const { renderToStaticMarkup } = require('react-dom/server');
  await import('../client.js');
  const component = await loadComponent(React, { ...ReactDOM, createPortal: node => node });

  /**
   * Render the component with its first five state seats preloaded.
   * @param state - step, phase, note, probe, probeError.
   * @returns static markup.
   */
  const render = ({ step, phase = 'idle', note = '', probe = 'idle', probeError = '' }) => {
    const realUseState = React.useState;
    const preset = [step, phase, note, probe, probeError];
    let seat = 0;
    React.useState = initial => (seat < preset.length ? [preset[seat++], () => {}] : realUseState(initial));
    try {
      return renderToStaticMarkup(React.createElement(component, { t: key => key }));
    } finally {
      React.useState = realUseState;
    }
  };
  const DANGER = 'class="dsh-pb-button dsh-pb-button--danger"';
  const CANCEL = 'class="dsh-pb-button dsh-pb-button--cancel"';

  const chooser = render({ step: 'choose' });
  assert.match(chooser, /class="dsh-pb-layer"/);
  for (const kind of ['reboot', 'windows', 'poweroff']) {
    assert.match(chooser, new RegExp(`data-dsh-power="${kind}"`));
  }
  assert.doesNotMatch(chooser, new RegExp(DANGER), 'the chooser must not confirm anything');

  for (const step of ['reboot', 'poweroff', 'windows']) {
    const markup = render({ step, probe: 'ready' });
    assert.match(markup, new RegExp(DANGER), `${step} confirm`);
    assert.match(markup, new RegExp(CANCEL), `${step} back`);
  }

  assert.match(render({ step: 'windows', probe: 'checking' }), /windows\.checking/);
  assert.match(render({ step: 'windows', probe: 'failed', probeError: 'sudo: a password is required' }), /windows\.setupHint/);
  assert.match(render({ step: 'windows', probe: 'failed', probeError: 'HTTP 404' }), /windows\.staleHost/);

  assert.match(render({ step: 'reboot', phase: 'sending' }), /sending/);
  assert.match(render({ step: 'reboot', phase: 'failed', note: 'error: x' }), /retry/);
  const sent = render({ step: 'reboot', phase: 'sent', note: 'reboot.sent' });
  assert.match(sent, /close/);
  assert.doesNotMatch(sent, new RegExp(DANGER), 'a sent action must not offer its confirm again');
});
