/**
 * Power buttons — Client half.
 *
 * Adds one power button to the Session header's right-aligned utilities. It
 * opens a body-portaled dialog listing the three actions — restart Ubuntu,
 * reboot into Windows once (dual boot), power off — and choosing one moves the
 * same dialog to its confirmation step. Destructive actions therefore never run
 * on a single click, and the header keeps one 28px control.
 *
 * The Windows entry preflights its Host setup when its confirmation step opens
 * (the Host runs a read-only `--check`), so a missing sudo rule is reported
 * before the user confirms instead of after.
 *
 * The endpoints are document-relative (`api/power.reboot`), so the plugin
 * follows a page mounted below a directory exactly like the Host routes do.
 * Nothing here executes a command; the Host validates and schedules it.
 */

window.__ModuleLoader__.load({
  id: '@local/power-buttons',
  factory(require) {
    const React = require('react');
    const { createPortal } = require('react-dom');
    const h = React.createElement;

    /** Locale namespace owning this bundle's copy. */
    const NS = 'powerButtons';

    /** Host route per action, relative to the page so a mounted page keeps working. */
    const ROUTES = {
      reboot: 'api/power.reboot',
      windows: 'api/power.windows',
      poweroff: 'api/power.poweroff',
    };

    /** Copy keys per action, in menu order. */
    const ACTIONS = {
      reboot: { label: 'reboot.label', hint: 'reboot.hint', title: 'reboot.title', body: 'reboot.body', confirm: 'confirm.reboot', sent: 'reboot.sent' },
      windows: { label: 'windows.label', hint: 'windows.hint', title: 'windows.title', body: 'windows.body', confirm: 'confirm.windows', sent: 'windows.sent' },
      poweroff: { label: 'poweroff.label', hint: 'poweroff.hint', title: 'poweroff.title', body: 'poweroff.body', confirm: 'confirm.poweroff', sent: 'poweroff.sent' },
    };

    /** Placeholder used before the Host answers with its own delay. */
    const FALLBACK_DELAY_SECONDS = 3;

    /** How long the dialog waits for the Host before it reports a timeout. */
    const REQUEST_TIMEOUT_MS = 10_000;

    const en = {
      'trigger.label': 'Power actions',
      'menu.title': 'Power actions',
      'menu.body': 'Choose what this computer should do.',
      'reboot.label': 'Restart computer',
      'reboot.hint': 'Restart into Ubuntu',
      'windows.label': 'Restart into Windows',
      'windows.hint': 'Boot Windows once, then Ubuntu again',
      'poweroff.label': 'Shut down computer',
      'poweroff.hint': 'Power off and stay off',
      'reboot.title': 'Restart this computer?',
      'windows.title': 'Restart into Windows?',
      'poweroff.title': 'Shut down this computer?',
      'reboot.body': 'Harness and every running program stop now. Unsaved work is lost; this page reconnects once the machine starts again.',
      'windows.body': 'The computer restarts now and the firmware boots Windows once. When Windows shuts down or restarts, Ubuntu is the default again.',
      'poweroff.body': 'Harness and every running program stop now. The computer then stays off until it is powered on again.',
      'cancel': 'Cancel',
      'close': 'Close',
      'back': 'Back',
      'retry': 'Retry',
      'confirm.reboot': 'Restart',
      'confirm.windows': 'Restart to Windows',
      'confirm.poweroff': 'Shut down',
      'sending': 'Sending…',
      'reboot.sent': 'Restart requested. This computer restarts in {seconds} seconds.',
      'windows.sent': 'Windows is set as the next boot target. This computer restarts in {seconds} seconds.',
      'poweroff.sent': 'Shut-down requested. This computer powers off in {seconds} seconds.',
      'windows.checking': 'Checking the one-time Windows switch setup on the Host…',
      'windows.unavailable': 'The Windows switch is not set up on this Host yet.',
      'windows.setupHint': 'Run the bundle’s one-time setup (root/install.sh) once, then try again.',
      'windows.staleHost': 'The Host has not loaded this action yet: the plugin code was updated, so restart dsh-web and refresh this page.',
      'error': 'The request failed: {message}',
      'error.offline': 'Could not reach the Harness Host. Check that it is still running, then try again.',
      'error.timeout': 'Timed out waiting for the Host. The command may already have run; check the Host log.',
    };

    const zh = {
      'trigger.label': '电源操作',
      'menu.title': '电源操作',
      'menu.body': '选择这台电脑要做什么。',
      'reboot.label': '重启电脑',
      'reboot.hint': '重新启动并进入 Ubuntu',
      'windows.label': '重启到 Windows',
      'windows.hint': '本次启动进入 Windows（仅一次）',
      'poweroff.label': '关机',
      'poweroff.hint': '关闭电源并保持关机',
      'reboot.title': '重启这台电脑？',
      'windows.title': '重启并进入 Windows？',
      'poweroff.title': '关闭这台电脑？',
      'reboot.body': 'Harness 和所有正在运行的程序都会停止，未保存的内容会丢失；电脑重新启动后本页会自动重连。',
      'windows.body': '电脑会立即重启，固件只这一次直接启动 Windows；之后从 Windows 关机或重启，默认仍回到 Ubuntu。',
      'poweroff.body': 'Harness 和所有正在运行的程序都会停止，之后电脑会保持关机，需要手动重新开机。',
      'cancel': '取消',
      'close': '关闭',
      'back': '返回',
      'retry': '重试',
      'confirm.reboot': '重启',
      'confirm.windows': '重启到 Windows',
      'confirm.poweroff': '关机',
      'sending': '正在发送…',
      'reboot.sent': '已发送重启请求，电脑将在 {seconds} 秒后重启。',
      'windows.sent': '已把下次启动设为 Windows，电脑将在 {seconds} 秒后重启。',
      'poweroff.sent': '已发送关机请求，电脑将在 {seconds} 秒后关机。',
      'windows.checking': '正在检查 Host 侧的一次性配置…',
      'windows.unavailable': '这台机器上还没有配置好“重启到 Windows”。',
      'windows.setupHint': '请先按 README 运行一次 root/install.sh，然后再试。',
      'windows.staleHost': 'Host 侧还没有加载这个动作（插件代码刚更新过）：请重启 dsh-web 服务并刷新本页。',
      'error': '请求失败：{message}',
      'error.offline': '无法连接到 Harness Host，请确认它仍在运行后重试。',
      'error.timeout': '等待 Host 响应超时；命令可能已经执行，请查看 Host 日志。',
    };

    // Component-local styles: React inserts this element with the component and
    // removes it on unmount. Only theme tokens are used, so light and dark
    // themes, font sizes, and the host's focus ring all follow the shell.
    const CSS = `
.dsh-pb{display:inline-flex;flex:none;align-items:center}
.dsh-pb__button{display:inline-flex;flex:none;align-items:center;justify-content:center;width:28px;height:28px;padding:0;border:0;border-radius:28px;background:transparent;color:var(--dsw-alias-label-tertiary);cursor:pointer;transition:background-color 120ms ease,color 120ms ease}
.dsh-pb__button svg{flex:none}
.dsh-pb__button:focus-visible{color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-interactive-bg-hover);outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:-2px}
.dsh-pb__button[aria-expanded=true]{color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-interactive-bg-hover)}
@media (hover:hover){
.dsh-pb__button:hover{color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-interactive-bg-hover)}
}
.dsh-pb-layer{position:fixed;inset:0;z-index:1000;display:flex;align-items:center;justify-content:center;padding:24px;box-sizing:border-box}
.dsh-pb-mask{position:absolute;inset:0;background:var(--dsw-alias-bg-mask-1);backdrop-filter:var(--dsw-mask-blur)}
.dsh-pb-dialog{position:relative;z-index:1;box-sizing:border-box;width:380px;max-width:100%;max-height:calc(100vh - 48px);overflow:auto;padding:20px;border-radius:var(--dsw-radius-panel);background:var(--dsw-alias-bg-layer-2);box-shadow:var(--dsw-elevation-prominent);color:var(--dsw-alias-label-primary);font-size:13px;line-height:20px}
.dsh-pb-dialog:focus{outline:none}
.dsh-pb-title{margin:0 0 8px;font-size:15px;line-height:22px;font-weight:600;color:var(--dsw-alias-label-primary)}
.dsh-pb-body{margin:0;color:var(--dsw-alias-label-secondary)}
.dsh-pb-menu{display:flex;flex-direction:column;gap:6px;margin-top:14px}
.dsh-pb-row{display:flex;align-items:center;gap:10px;width:100%;padding:9px 12px;border:.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-primary);font:inherit;text-align:left;cursor:pointer;transition:background-color 120ms ease,border-color 120ms ease}
.dsh-pb-row__icon{display:inline-flex;flex:none;align-items:center;justify-content:center;width:28px;height:28px;border-radius:50%;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary)}
.dsh-pb-row__text{display:flex;flex-direction:column;gap:1px;min-width:0}
.dsh-pb-row__label{font-size:13px;line-height:18px}
.dsh-pb-row__hint{font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary)}
.dsh-pb-row:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px}
@media (hover:hover){
.dsh-pb-row:hover{background:var(--dsw-alias-interactive-bg-hover)}
.dsh-pb-row:hover .dsh-pb-row__icon{color:var(--dsw-alias-label-primary)}
.dsh-pb-row[data-dsh-power=poweroff]:hover .dsh-pb-row__label{color:var(--dsw-alias-state-error-primary)}
.dsh-pb-row[data-dsh-power=poweroff]:hover .dsh-pb-row__icon{color:var(--dsw-alias-state-error-primary);background:var(--dsw-alias-interactive-bg-hover-danger)}
}
.dsh-pb-note{margin:12px 0 0;padding:8px 10px;border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px}
.dsh-pb-note--error{color:var(--dsw-alias-state-error-primary)}
.dsh-pb-detail{display:block;margin-top:4px;color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:16px;word-break:break-word}
.dsh-pb-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:18px}
.dsh-pb-button{height:32px;padding:0 14px;border-radius:var(--dsw-radius-sm);border:.5px solid var(--dsw-alias-border-l4);background:transparent;font:inherit;font-size:13px;line-height:18px;cursor:pointer;transition:background-color 120ms ease,border-color 120ms ease,color 120ms ease}
.dsh-pb-button--cancel{color:var(--dsw-alias-label-primary)}
.dsh-pb-button--danger{color:var(--dsw-alias-state-error-primary);border-color:var(--dsw-alias-state-error-primary)}
.dsh-pb-button:disabled{opacity:.5;cursor:default}
.dsh-pb-button:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px}
@media (hover:hover){
.dsh-pb-button--cancel:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}
.dsh-pb-button--danger:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover-danger)}
}
`;

    /** Restart glyph: a circular arrow, drawn at the dialog's 16px icon size. */
    function IconRestart({ size = 16 } = {}) {
      return h('svg', {
        viewBox: '0 0 16 16', width: size, height: size, fill: 'none', stroke: 'currentColor',
        strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true',
      },
      h('polyline', { points: '15.33 2.67 15.33 6.67 11.33 6.67' }),
      h('path', { d: 'M13.66 10a6 6 0 1 1-1.41-6.24L15.33 6.67' }));
    }

    /** Switch glyph: two opposed arrows, the neutral mark for booting another system. */
    function IconSwitch({ size = 16 } = {}) {
      return h('svg', {
        viewBox: '0 0 16 16', width: size, height: size, fill: 'none', stroke: 'currentColor',
        strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true',
      },
      h('path', { d: 'M2.67 5.33h10.66' }),
      h('path', { d: 'M11.33 3.33l2 2-2 2' }),
      h('path', { d: 'M13.33 10.67H2.67' }),
      h('path', { d: 'M4.67 8.67l-2 2 2 2' }));
    }

    /** Power glyph: the familiar circle-and-stem switch. */
    function IconPower({ size = 16 } = {}) {
      return h('svg', {
        viewBox: '0 0 16 16', width: size, height: size, fill: 'none', stroke: 'currentColor',
        strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true',
      },
      h('path', { d: 'M12.24 4.43a6 6 0 1 1-8.49 0' }),
      h('line', { x1: 8, y1: 1.33, x2: 8, y2: 8 }));
    }

    /**
     * Read a thrown failure as dialog copy.
     * @param error - anything thrown by the request.
     * @returns the message text.
     */
    function errorDetail(error) {
      if (error instanceof Error && error.message !== '') return error.message;
      return String(error);
    }

    /**
     * POST one action route and validate the Host's JSON answer.
     * @param kind - action key.
     * @param query - suffix such as `?dry=1`.
     * @returns the Host payload on success.
     * @throws on a Host failure, a transport failure, or the request timeout.
     */
    async function postAction(kind, query = '') {
      const controller = new AbortController();
      const timer = setTimeout(() => { controller.abort(); }, REQUEST_TIMEOUT_MS);
      try {
        const response = await fetch(`${ROUTES[kind]}${query}`, {
          method: 'POST',
          headers: { accept: 'application/json' },
          credentials: 'same-origin',
          signal: controller.signal,
        });
        const payload = await response.json().catch(() => undefined);
        if (!response.ok || payload?.ok !== true) {
          const detail = typeof payload?.error === 'string' && payload.error !== ''
            ? payload.error
            : `HTTP ${response.status}`;
          throw new Error(detail);
        }
        return payload;
      } finally {
        clearTimeout(timer);
      }
    }

    /**
     * The header power button, its action list, and the confirm step.
     * @param props - slot props; `t` comes from the registered locale namespace.
     * @returns the trigger plus, while open, the portaled dialog.
     */
    function PowerButtons({ t }) {
      // The slot framework supplies `t` for a registration that declares a
      // locale namespace; falling back to the key keeps a missing seat visible
      // instead of crashing the whole header entry.
      const tr = typeof t === 'function' ? t : key => key;
      // 'choose' shows the action list; an action key shows its confirmation.
      const [step, setStep] = React.useState(null);
      const [phase, setPhase] = React.useState('idle');
      const [note, setNote] = React.useState('');
      // Windows needs a one-time root setup; 'probe' reports whether this Host has it.
      const [probe, setProbe] = React.useState('idle');
      const [probeError, setProbeError] = React.useState('');
      // A late preflight answer must not overwrite a newer step's state.
      const probeSeq = React.useRef(0);
      const panel = React.useRef(null);
      // A second click can land before the `sending` render disables the button;
      // the ref rejects it synchronously so one confirm sends one request.
      const inFlight = React.useRef(false);
      const trigger = React.useRef(null);
      const firstRow = React.useRef(null);
      const titleId = React.useId();
      const bodyId = React.useId();

      /** Read the Host's read-only Windows preflight before the user confirms. */
      const checkWindows = async () => {
        const seq = ++probeSeq.current;
        setProbe('checking');
        setProbeError('');
        try {
          await postAction('windows', '?dry=1');
          if (probeSeq.current === seq) setProbe('ready');
        } catch (error) {
          if (probeSeq.current !== seq) return;
          setProbe('failed');
          setProbeError(error instanceof DOMException && error.name === 'AbortError'
            ? tr('error.timeout')
            : errorDetail(error));
        }
      };

      const open = () => {
        inFlight.current = false;
        setStep('choose');
        setPhase('idle');
        setNote('');
        setProbe('idle');
        setProbeError('');
      };

      const close = () => {
        probeSeq.current += 1;
        setStep(null);
        setPhase('idle');
        setNote('');
        setProbe('idle');
        setProbeError('');
        trigger.current?.focus();
      };

      const choose = (kind) => {
        setPhase('idle');
        setNote('');
        setProbe('idle');
        setProbeError('');
        setStep(kind);
        if (kind === 'windows') void checkWindows();
      };

      const back = () => {
        probeSeq.current += 1;
        setPhase('idle');
        setNote('');
        setProbe('idle');
        setProbeError('');
        setStep('choose');
      };

      // Keep focus inside the dialog across step and phase changes: disabling or
      // unmounting the focused button otherwise drops focus to <body>, where
      // Escape and the Tab loop no longer reach this panel.
      React.useEffect(() => {
        if (step === null) return;
        if (step === 'choose') {
          firstRow.current?.focus();
          return;
        }
        const root = panel.current;
        if (root === null) return;
        const enabled = [...root.querySelectorAll('.dsh-pb-button:not([disabled])')];
        (enabled[0] ?? root).focus();
      }, [step, phase, probe]);

      const blocked = kind => kind === 'windows' && probe !== 'ready';

      const submit = async (kind) => {
        if (inFlight.current || blocked(kind)) return;
        inFlight.current = true;
        setPhase('sending');
        setNote('');
        let payload;
        try {
          payload = await postAction(kind);
        } catch (error) {
          inFlight.current = false;
          setPhase('failed');
          if (error instanceof DOMException && error.name === 'AbortError') {
            setNote(tr('error.timeout'));
          } else {
            setNote(error instanceof TypeError ? tr('error.offline') : tr('error', { message: errorDetail(error) }));
          }
          return;
        }
        // Success keeps the guard: the same confirm must not send a second command.
        const seconds = typeof payload.delaySeconds === 'number' ? payload.delaySeconds : FALLBACK_DELAY_SECONDS;
        setPhase('sent');
        setNote(tr(ACTIONS[kind].sent, { seconds }));
      };

      const onKeyDown = (event) => {
        if (event.key === 'Escape') {
          if (phase === 'sending') return;
          event.preventDefault();
          event.stopPropagation();
          close();
          return;
        }
        if (event.key !== 'Tab') return;
        const root = panel.current;
        if (root === null) return;
        const focusable = [...root.querySelectorAll('button:not([disabled])')];
        // While sending, every action is disabled; keep Tab on the panel so it
        // cannot walk the page behind the mask.
        if (focusable.length === 0) {
          event.preventDefault();
          root.focus();
          return;
        }
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && (document.activeElement === first || document.activeElement === root)) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      };

      const row = (kind, Icon, ref) => h('button', {
        ref,
        type: 'button',
        className: 'dsh-pb-row',
        'data-dsh-power': kind,
        onClick: () => { choose(kind); },
      },
      h('span', { className: 'dsh-pb-row__icon', 'aria-hidden': 'true' }, h(Icon)),
      h('span', { className: 'dsh-pb-row__text' },
        h('span', { className: 'dsh-pb-row__label' }, tr(ACTIONS[kind].label)),
        h('span', { className: 'dsh-pb-row__hint' }, tr(ACTIONS[kind].hint))));

      // Everything below reads ACTIONS[step], so it may only run while a step is
      // open: building it eagerly under a closed dialog dereferences undefined.
      let overlay = null;
      if (step !== null) {
        const choosing = step === 'choose';

        // The Windows confirm step states its setup problem before the user
        // confirms; the other actions have nothing to preflight. A 404 means this
        // Host has not loaded the route at all (stale plugin code), which is a
        // different fix from a missing root setup.
        const staleHost = probeError === 'HTTP 404';
        const probeNote = step !== 'windows'
          ? null
          : probe === 'checking'
            ? h('p', { className: 'dsh-pb-note', role: 'status' }, tr('windows.checking'))
            : probe === 'failed'
              ? h('p', { className: 'dsh-pb-note dsh-pb-note--error', role: 'alert' },
                staleHost
                  ? tr('windows.staleHost')
                  : [tr('windows.unavailable'), ' ', tr('windows.setupHint')],
                staleHost || probeError === '' ? null : h('span', { className: 'dsh-pb-detail' }, probeError))
              : null;

        const confirmNote = note === '' ? null : h('p', {
          className: phase === 'failed' ? 'dsh-pb-note dsh-pb-note--error' : 'dsh-pb-note',
          role: phase === 'failed' ? 'alert' : 'status',
        }, note);

        const menu = choosing
          ? h('div', { className: 'dsh-pb-menu' },
            row('reboot', IconRestart, firstRow),
            row('windows', IconSwitch, null),
            row('poweroff', IconPower, null))
          : h(React.Fragment, null, probeNote, confirmNote);

        const footer = choosing
          ? h('button', {
            type: 'button',
            className: 'dsh-pb-button dsh-pb-button--cancel',
            onClick: () => { close(); },
          }, tr('cancel'))
          : h(React.Fragment, null,
            h('button', {
              type: 'button',
              className: 'dsh-pb-button dsh-pb-button--cancel',
              disabled: phase === 'sending',
              onClick: () => { if (phase === 'sent') close(); else back(); },
            }, phase === 'sent' ? tr('close') : tr('back')),
            phase === 'sent' ? null : h('button', {
              type: 'button',
              className: 'dsh-pb-button dsh-pb-button--danger',
              disabled: phase === 'sending' || blocked(step),
              onClick: () => { void submit(step); },
            }, phase === 'sending' ? tr('sending') : phase === 'failed' ? tr('retry') : tr(ACTIONS[step].confirm)));

        overlay = createPortal(h('div', { className: 'dsh-pb-layer' },
          h('div', {
            className: 'dsh-pb-mask',
            'aria-hidden': 'true',
            onClick: phase === 'sending' ? undefined : () => { close(); },
          }),
          h('div', {
            ref: panel,
            className: 'dsh-pb-dialog',
            role: 'dialog',
            'aria-modal': 'true',
            'aria-busy': phase === 'sending' ? 'true' : undefined,
            'aria-labelledby': titleId,
            'aria-describedby': bodyId,
            'data-shortcut-modal': 'power',
            tabIndex: -1,
            onKeyDown,
          },
          h('h2', { id: titleId, className: 'dsh-pb-title' }, tr(choosing ? 'menu.title' : ACTIONS[step].title)),
          h('p', { id: bodyId, className: 'dsh-pb-body' }, tr(choosing ? 'menu.body' : ACTIONS[step].body)),
          menu,
          h('div', { className: 'dsh-pb-actions' }, footer))),
        document.body);
      }

      return h('div', { className: 'dsh-pb' },
        h('style', null, CSS),
        h('button', {
          ref: trigger,
          type: 'button',
          className: 'dsh-pb__button',
          'aria-label': tr('trigger.label'),
          'aria-haspopup': 'dialog',
          'aria-expanded': step === null ? undefined : 'true',
          title: tr('trigger.label'),
          onClick: () => { if (step === null) open(); else close(); },
        }, h(IconPower, { size: 15 })),
        overlay);
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'power-buttons: locale');
        ctx.slots.inject('conversation.session.header.utilities', () => ctx.slots.register({
          name: 'conversation.session.header.utilities',
          id: 'power-buttons',
          // Left of the overflow menu (order 0) and of the reminder catalog (-5).
          order: -8,
          locale: NS,
        }, PowerButtons));
      },
    };
  },
});
