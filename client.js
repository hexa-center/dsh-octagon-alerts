/**
 * Sound alerts — browser half.
 *
 * Watches the Session status table (running / pending interaction / unread
 * completion) — `uiSession.sessionStatus` as its own service since DSH 0.2.3,
 * a `uiSession` property before that, both read with `ctx.get` — and plays one
 * short synthesized chime per state transition:
 *
 *   approval  — a Session is waiting for the user to grant or deny permission
 *   question  — a Session is waiting for the user to pick an option / answer
 *   done      — a Session stopped running (the turn finished)
 *
 * Each alert kind plays a chime preset the user picks in Settings → Sound alerts
 * (eight synthesized presets, previewable). The Web Audio graph is created
 * lazily and kept alive for the page; nothing is played while the user has
 * muted the alerts. Mute state, the completion preference and the chosen
 * presets persist in localStorage. A small toggle lives in the Session header
 * utilities for quick muting, and the same preferences appear as rows in
 * Settings → General.
 *
 * The same transitions can also raise a card in the frame-wide overlay corner
 * for a Session the user is *not* looking at: an approval or a question card
 * stays until it is dismissed or its Session is opened, a completion card
 * shrinks to a small pill after four seconds. Cards are a separate module from
 * the chimes — their own store, their own subscription, their own failures —
 * so turning cards off or breaking them cannot change what the chimes do.
 *
 * Subagent Sessions are ignored: their turns start and stop constantly and
 * would turn the feature into noise.
 */

window.__ModuleLoader__.load({
  id: '@octagon-teams/dsh-octagon-alerts',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    /*
     * Cards portal into `document.body` like the host's own overlays: the frame
     * overlay lives inside a click-through layer whose entry root also sits
     * under the window chrome, and base.css only un-drags `body > :not(#root)`.
     * A portal keeps the cards clickable wherever the chrome puts a drag row,
     * without mounting anything but our own cards. The inline fallback keeps a
     * host without react-dom (and the unit harness) working unchanged.
     */
    const ReactDOM = (() => {
      try {
        return require('react-dom');
      } catch {
        return undefined;
      }
    })();

    const LOCALE_NS = 'soundAlerts';
    const STORAGE_KEY = 'dsh:sound-alerts:settings:v1';
    const TOGGLE_ID = 'sound-alerts-toggle';

    /** English keys are the message ids; `zh` carries the translations. */
    const EN = Object.freeze({
      'Sound alerts': 'Sound alerts',
      'Mute sound alerts for all sessions': 'Mute sound alerts for all sessions',
      'Unmute sound alerts for all sessions': 'Unmute sound alerts for all sessions',
      'Choose which chime plays for a choice, an approval, or a finished turn.': 'Choose which chime plays for a choice, an approval, or a finished turn.',
      'Choice chime': 'Choice chime',
      'Approval chime': 'Approval chime',
      'Completion chime': 'Completion chime',
      'Preview': 'Preview',
      'Volume': 'Volume',
      'Volume 100% is the default level; 200% doubles it.': 'Volume 100% is the default level; 200% doubles it.',
      'Silent at 0% volume.': 'Silent at 0% volume.',
      'When a Session asks you to pick an option.': 'When a Session asks you to pick an option.',
      'When a Session asks for permission to run a tool.': 'When a Session asks for permission to run a tool.',
      'When a turn finishes.': 'When a turn finishes.',
      'Preview still plays while alerts are muted.': 'Preview still plays while alerts are muted.',
      'When completion chimes': 'When completion chimes',
      'Knock': 'Knock',
      'Bell': 'Bell',
      'Soft descent': 'Soft descent',
      'Arpeggio': 'Arpeggio',
      'Drop': 'Drop',
      'Deep': 'Deep',
      'Marimba': 'Marimba',
      'Pulse': 'Pulse',
      'Only when I am elsewhere': 'Only when I am elsewhere',
      'Every turn': 'Every turn',
      'Session alerts': 'Session alerts',
      'Needs approval': 'Needs approval',
      'Needs a choice': 'Needs a choice',
      'Finished': 'Finished',
      'Open session': 'Jump to session',
      'Allow once': 'Allow once',
      Reject: 'Reject',
      Tool: 'Tool',
      'Dismiss': 'Dismiss',
      'Expand': 'Expand',
      'Collapse': 'Collapse',
      'Waiting for you': 'Waiting for you',
      '{seconds}s left': '{seconds}s left',
      'Waiting {seconds}s': 'Waiting {seconds}s',
      Paused: 'Paused',
      'Chimes and cards for Sessions that need you.': 'Chimes and cards for Sessions that need you.',
      'Sound': 'Sound',
      'Cards': 'Cards',
      'On-screen cards': 'On-screen cards',
      'Show a card in the corner when another Session needs you. Completion cards shrink to a pill after four seconds.': 'Show a card in the corner when another Session needs you. Completion cards shrink to a pill after four seconds.',
      'Card detail': 'Card detail',
      'Minimal': 'Minimal',
      'Medium': 'Medium',
      'Detailed': 'Detailed',
      'Several waiting Sessions': 'Several waiting Sessions',
      'One card per Session': 'One card per Session',
      'One combined card': 'One combined card',
      'Only the newest': 'Only the newest',
      'Jump': 'Jump',
      'More waiting': 'More waiting',
    });
    const ZH = Object.freeze({
      'Sound alerts': '音效提醒',
      'Mute sound alerts for all sessions': '静音所有会话的音效',
      'Unmute sound alerts for all sessions': '开启所有会话的音效',
      'Choose which chime plays for a choice, an approval, or a finished turn.': '为等待选择、等待授权、任务结束分别挑选提示音。',
      'Choice chime': '选择提示音',
      'Approval chime': '授权提示音',
      'Completion chime': '完成提示音',
      'Preview': '试听',
      'Volume': '音量',
      'Volume 100% is the default level; 200% doubles it.': '音量 100% 是默认电平，拉到 200% 会再翻一倍。',
      'Silent at 0% volume.': '音量为 0%，试听无声。',
      'When a Session asks you to pick an option.': '会话请你选择时。',
      'When a Session asks for permission to run a tool.': '会话请求授权时。',
      'When a turn finishes.': '回合结束时。',
      'Preview still plays while alerts are muted.': '静音状态下「试听」仍会发声。',
      'When completion chimes': '完成提示音时机',
      'Knock': '三声轻敲',
      'Bell': '清脆铃',
      'Soft descent': '柔和下行',
      'Arpeggio': '上行琶音',
      'Drop': '水滴',
      'Deep': '低沉双音',
      'Marimba': '木琴',
      'Pulse': '电子脉冲',
      'Only when I am elsewhere': '仅在我不看着时',
      'Every turn': '每个回合',
      'Session alerts': '会话提醒',
      'Needs approval': '等待授权',
      'Needs a choice': '等待选择',
      'Finished': '已完成',
      'Open session': '跳转会话',
      'Allow once': '允许一次',
      Reject: '拒绝',
      Tool: '工具',
      'Dismiss': '关闭',
      'Expand': '展开',
      'Collapse': '收起',
      'Waiting for you': '等你处理',
      '{seconds}s left': '还剩 {seconds} 秒',
      'Waiting {seconds}s': '已等待 {seconds} 秒',
      Paused: '已暂停',
      'Chimes and cards for Sessions that need you.': '会话需要你时，用提示音和卡片提醒。',
      'Sound': '声音',
      'Cards': '卡片',
      'On-screen cards': '右上角卡片',
      'Show a card in the corner when another Session needs you. Completion cards shrink to a pill after four seconds.': '其他会话需要你时在右上角弹一张卡片；完成卡片四秒后缩成小条。',
      'Card detail': '卡片详细程度',
      'Minimal': '最简',
      'Medium': '中等',
      'Detailed': '详细',
      'Several waiting Sessions': '多个会话等待时',
      'One card per Session': '每个会话一张',
      'One combined card': '合并成一张',
      'Only the newest': '只显示最新',
      'Jump': '跳转',
      'More waiting': '还有等待中',
    });

    /* ------------------------------- settings ------------------------------- */

    /** Default chime preset per alert kind; the presets themselves live below. */
    const DEFAULT_CHIMES = Object.freeze({ approval: 'knock', question: 'bell', done: 'soft' });
    /** Per-kind gain multiplier, 0..2: 1 is the default, 2 doubles it again. */
    const DEFAULT_VOLUMES = Object.freeze({ approval: 1, question: 1, done: 1 });
    const VOLUME_MIN = 0;
    const VOLUME_MAX = 2;
    /**
     * The presets keep their original envelope levels. With this base gain the
     * default 100% is 1.5x the previous loudness and 200% doubles that again,
     * so the slider only ever needs its full range for the loudest rooms.
     */
    const BASE_GAIN = 3;

    function clampVolume(value, fallback) {
      const number = typeof value === 'number'
        ? value
        : typeof value === 'string' && value.trim() !== ''
          ? Number(value)
          : Number.NaN;
      if (!Number.isFinite(number)) return fallback;
      const snapped = Math.round(number * 20) / 20;
      return Math.min(VOLUME_MAX, Math.max(VOLUME_MIN, snapped));
    }

    /**
     * The cards are the on-screen half of the same feature: a Session that is
     * not the one on screen raises a card in the frame corner. A completion
     * card shrinks to a pill after four seconds; the others stay until they are
     * dismissed or their Session is opened.
     */
    const CARD_DONE_SHRINK_MS = 4000;
    const CARD_MAX_VISIBLE = 3;
    const CARD_DETAILS = Object.freeze(['minimal', 'medium', 'detailed']);
    const CARD_STACKS = Object.freeze(['each', 'merged', 'latest']);

    const DEFAULT_SETTINGS = Object.freeze({
      muted: false,
      doneMode: 'away',
      chimes: DEFAULT_CHIMES,
      volumes: DEFAULT_VOLUMES,
      cards: true,
      cardDetail: 'medium',
      cardStack: 'each',
    });

    function normalizeSettings(parsed) {
      const chosen = parsed?.chimes && typeof parsed.chimes === 'object' ? parsed.chimes : {};
      const chimes = {};
      for (const kind of Object.keys(DEFAULT_SETTINGS.chimes)) {
        const preset = chosen[kind];
        chimes[kind] = typeof preset === 'string' && CHIME_IDS.includes(preset)
          ? preset
          : DEFAULT_SETTINGS.chimes[kind];
      }
      const chosenVolumes = parsed?.volumes && typeof parsed.volumes === 'object' ? parsed.volumes : {};
      const volumes = {};
      for (const kind of Object.keys(DEFAULT_VOLUMES)) {
        volumes[kind] = clampVolume(chosenVolumes[kind], DEFAULT_VOLUMES[kind]);
      }
      return {
        muted: parsed?.muted === true,
        doneMode: parsed?.doneMode === 'always' ? 'always' : 'away',
        chimes: Object.freeze(chimes),
        volumes: Object.freeze(volumes),
        cards: parsed?.cards !== false,
        cardDetail: CARD_DETAILS.includes(parsed?.cardDetail) ? parsed.cardDetail : 'medium',
        cardStack: CARD_STACKS.includes(parsed?.cardStack) ? parsed.cardStack : 'each',
      };
    }

    let settings = DEFAULT_SETTINGS;
    /** The card store of the active context, or null while the plugin is off. */
    let cardStore = null;
    const settingsListeners = new Set();

    function readSettings() {
      try {
        const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
        if (typeof raw !== 'string' || raw === '') return { ...DEFAULT_SETTINGS };
        return normalizeSettings(JSON.parse(raw));
      } catch {
        return { ...DEFAULT_SETTINGS };
      }
    }

    function updateSettings(patch) {
      const merged = { ...settings, ...patch };
      if (patch?.chimes) merged.chimes = { ...settings.chimes, ...patch.chimes };
      if (patch?.volumes) merged.volumes = { ...settings.volumes, ...patch.volumes };
      settings = Object.freeze(normalizeSettings(merged));
      try {
        globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(settings));
      } catch {
        /* private mode / storage disabled: keep the in-memory preference */
      }
      for (const listener of [...settingsListeners]) {
        try {
          listener();
        } catch {
          /* a broken toggle must not break the others */
        }
      }
    }

    function subscribeSettings(listener) {
      settingsListeners.add(listener);
      return () => {
        settingsListeners.delete(listener);
      };
    }

    /* -------------------------------- locale -------------------------------- */

    let boundTranslate = null;

    function tr(key, params) {
      if (boundTranslate) {
        try {
          const value = boundTranslate(key, params);
          if (typeof value === 'string' && value !== '') return value;
        } catch {
          /* a stale binding after a language switch falls back to the key */
        }
      }
      return key;
    }

    /* --------------------------------- audio -------------------------------- */

    /**
     * Chime presets. A preset is described as notes: `at` is the offset from
     * the start of the chime, `partials` adds quieter overtones so the result
     * reads as a bell rather than a beep. The three defaults (`knock`, `bell`,
     * `soft`) are the original voices; the rest are alternatives the user can
     * pick per alert kind in Settings.
     */
    const CHIMES = Object.freeze({
      knock: Object.freeze({
        level: 0.5,
        notes: Object.freeze([
          Object.freeze({ at: 0, freq: 659.25, dur: 0.13, type: 'triangle', partials: [[2, 0.25]] }),
          Object.freeze({ at: 0.17, freq: 659.25, dur: 0.13, type: 'triangle', partials: [[2, 0.25]] }),
          Object.freeze({ at: 0.34, freq: 659.25, dur: 0.32, type: 'triangle', partials: [[2, 0.2], [3, 0.06]] }),
        ]),
      }),
      bell: Object.freeze({
        level: 0.52,
        notes: Object.freeze([
          Object.freeze({ at: 0, freq: 783.99, dur: 0.45, type: 'sine', partials: [[2, 0.16], [3, 0.05]] }),
          Object.freeze({ at: 0.16, freq: 1046.5, dur: 0.55, type: 'sine', partials: [[2, 0.2], [3, 0.06]] }),
        ]),
      }),
      soft: Object.freeze({
        level: 0.58,
        notes: Object.freeze([
          Object.freeze({ at: 0, freq: 659.25, dur: 0.4, type: 'sine', partials: [[2, 0.1]] }),
          Object.freeze({ at: 0.18, freq: 493.88, dur: 0.75, type: 'sine', partials: [[2, 0.12], [3, 0.04]] }),
        ]),
      }),
      arpeggio: Object.freeze({
        level: 0.46,
        notes: Object.freeze([
          Object.freeze({ at: 0, freq: 523.25, dur: 0.4, type: 'sine', partials: [[2, 0.12]] }),
          Object.freeze({ at: 0.11, freq: 659.25, dur: 0.4, type: 'sine', partials: [[2, 0.12]] }),
          Object.freeze({ at: 0.22, freq: 783.99, dur: 0.4, type: 'sine', partials: [[2, 0.12]] }),
          Object.freeze({ at: 0.33, freq: 1046.5, dur: 0.6, type: 'sine', partials: [[2, 0.18], [3, 0.05]] }),
        ]),
      }),
      drop: Object.freeze({
        level: 0.5,
        notes: Object.freeze([
          Object.freeze({ at: 0, freq: 1174.66, dur: 0.16, type: 'sine', partials: [[2, 0.08]] }),
          Object.freeze({ at: 0.1, freq: 783.99, dur: 0.34, type: 'sine', partials: [[2, 0.1]] }),
        ]),
      }),
      deep: Object.freeze({
        level: 0.6,
        notes: Object.freeze([
          Object.freeze({ at: 0, freq: 220, dur: 0.5, type: 'triangle', partials: [[2, 0.2], [3, 0.06]] }),
          Object.freeze({ at: 0.2, freq: 277.18, dur: 0.9, type: 'triangle', partials: [[2, 0.18], [3, 0.05]] }),
        ]),
      }),
      marimba: Object.freeze({
        level: 0.54,
        notes: Object.freeze([
          Object.freeze({ at: 0, freq: 523.25, dur: 0.14, type: 'triangle', partials: [[4, 0.5]] }),
          Object.freeze({ at: 0.12, freq: 659.25, dur: 0.14, type: 'triangle', partials: [[4, 0.5]] }),
          Object.freeze({ at: 0.24, freq: 783.99, dur: 0.28, type: 'triangle', partials: [[4, 0.45]] }),
        ]),
      }),
      pulse: Object.freeze({
        level: 0.44,
        notes: Object.freeze([
          Object.freeze({ at: 0, freq: 880, dur: 0.09, type: 'sine', partials: [[3, 0.22]] }),
          Object.freeze({ at: 0.12, freq: 880, dur: 0.09, type: 'sine', partials: [[3, 0.22]] }),
        ]),
      }),
    });

    const CHIME_IDS = Object.freeze(Object.keys(CHIMES));
    /** Display names are locale keys; missing ones fall back to the preset id. */
    const CHIME_LABELS = Object.freeze({
      knock: 'Knock',
      bell: 'Bell',
      soft: 'Soft descent',
      arpeggio: 'Arpeggio',
      drop: 'Drop',
      deep: 'Deep',
      marimba: 'Marimba',
      pulse: 'Pulse',
    });

    const ALERT_PRIORITY = Object.freeze({ approval: 0, question: 1, done: 2 });
    /** Only absorbs double fires from one snapshot wave; the diff dedupes repeats. */
    const REPEAT_GUARD_MS = 300;
const STATUS_RETRY_MS = 200;
const STATUS_RETRY_LIMIT = 25;

    let audioContext = null;
    let masterGain = null;
    const lastPlayed = new Map();
    const recentAlerts = [];

    function ensureAudioContext() {
      if (audioContext) return audioContext;
      const Ctor = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (typeof Ctor !== 'function') return null;
      try {
        audioContext = new Ctor();
        masterGain = audioContext.createGain();
        masterGain.gain.value = 0.26;
        masterGain.connect(audioContext.destination);
      } catch {
        audioContext = null;
        masterGain = null;
      }
      return audioContext;
    }

    function scheduleNote(context, at, freq, type, dur, peak) {
      const oscillator = context.createOscillator();
      const envelope = context.createGain();
      const safePeak = Math.max(0.0002, peak);
      envelope.gain.setValueAtTime(0.0001, at);
      envelope.gain.exponentialRampToValueAtTime(safePeak, at + 0.012);
      envelope.gain.exponentialRampToValueAtTime(0.0001, at + dur);
      oscillator.type = type;
      oscillator.frequency.setValueAtTime(freq, at);
      oscillator.connect(envelope);
      envelope.connect(masterGain ?? context.destination);
      oscillator.start(at);
      oscillator.stop(at + dur + 0.03);
    }

    function startChime(voice, volume = 1) {
      const context = ensureAudioContext();
      if (!context) return false;
      const peak = voice.level * BASE_GAIN * clampVolume(volume, 1);
      try {
        if (context.state === 'suspended') {
          Promise.resolve(context.resume?.()).catch(() => {});
        }
        const startAt = context.currentTime + 0.03;
        for (const note of voice.notes) {
          scheduleNote(context, startAt + note.at, note.freq, note.type, note.dur, peak);
          for (const [multiple, amplitude] of note.partials ?? []) {
            scheduleNote(context, startAt + note.at, note.freq * multiple, note.type, note.dur, peak * amplitude);
          }
        }
      } catch {
        return false;
      }
      return true;
    }

    /** The preset the user picked for this alert kind, with a default fallback. */
    function resolveChime(kind) {
      const preset = settings.chimes?.[kind];
      return CHIMES[preset] ?? CHIMES[DEFAULT_CHIMES[kind]] ?? null;
    }

    function playAlert(kind, sessionId) {
      if (settings.muted) return false;
      const voice = resolveChime(kind);
      if (!voice) return false;
      const now = Date.now();
      const guardKey = `${sessionId ?? ''}:${kind}`;
      if (now - (lastPlayed.get(guardKey) ?? 0) < REPEAT_GUARD_MS) return false;
      const volume = settings.volumes?.[kind] ?? 1;
      if (!startChime(voice, volume)) return false;
      lastPlayed.set(guardKey, now);
      recentAlerts.push({ kind, sessionId: sessionId ?? null, at: now });
      if (recentAlerts.length > 50) recentAlerts.shift();
      return true;
    }

    /** The Settings "Preview" button: an explicit request, so mute and the guard do not apply. */
    function previewChime(presetId, volume = 1) {
      const voice = CHIMES[presetId];
      if (!voice) return false;
      return startChime(voice, volume);
    }

    /** A soft single note, so unmuting proves the audio path works right away. */
    function playConfirm() {
      const context = ensureAudioContext();
      if (!context) return false;
      try {
        if (context.state === 'suspended') {
          Promise.resolve(context.resume?.()).catch(() => {});
        }
        const at = context.currentTime + 0.03;
        scheduleNote(context, at, 880, 'sine', 0.28, 0.42 * BASE_GAIN);
        scheduleNote(context, at, 1760, 'sine', 0.28, 0.08 * BASE_GAIN);
        return true;
      } catch {
        return false;
      }
    }

    function playAlerts(alerts) {
      if (alerts.length === 0) return;
      const ranked = [...alerts].sort((a, b) => ALERT_PRIORITY[a.kind] - ALERT_PRIORITY[b.kind]);
      playAlert(ranked[0].kind, ranked[0].sessionId);
    }

    /* --------------------------------- cards -------------------------------- */

    /**
     * The Session that occupies the main view, read from the Session list's
     * retain counters: the main view retains its Session with `mainView`, so
     * this needs no extra selection service.
     */
    function mainSessionIdOf(listState) {
      const byId = listState?.byId;
      if (!byId || typeof byId !== 'object') return undefined;
      for (const id of Object.keys(byId)) {
        const retained = byId[id]?.retainedBy;
        if (retained && typeof retained === 'object' && retained.mainView > 0) return id;
      }
      return undefined;
    }

    function firstLineOf(value, limit = 96) {
      if (typeof value !== 'string') return '';
      const line = value.trim().split('\n')[0].trim();
      return line.length > limit ? `${line.slice(0, limit - 1)}…` : line;
    }

    /**
     * The read-only lines a card can show for a pending interaction. Only
     * strings that the pending object actually carries are used, so an
     * unexposed field simply shows less instead of inventing content.
     */
    function pendingLines(status) {
      const pending = status?.pendingInteraction;
      const lines = [];
      if (!pending) return lines;
      const push = (value) => {
        const line = typeof value === 'string' ? value.trim() : '';
        if (line !== '' && !lines.includes(line)) lines.push(line);
      };
      push(pending.toolName);
      push(pending.displayReason ?? pending.reason);
      push(pending.question);
      push(pending.prompt);
      push(pending.detail);
      // Options are deliberately never rendered: they are the answer a human
      // has to give in the conversation, and a read-only echo of them invites
      // clicking text that does nothing.
      const questions = Array.isArray(pending.questions) ? pending.questions : [];
      for (const item of questions) {
        if (!item) continue;
        push(item.question);
      }
      return lines;
    }

    /**
     * The one-line hint under the card title. A reason reads better than a bare
     * tool name, so the reason wins and the tool is labelled when it is all we
     * were given; the detailed level expands the full request instead.
     */
    function cardHint(status, kind) {
      if (kind === 'done') return '';
      const pending = status?.pendingInteraction;
      // A question names itself in its batch; that title is the most useful
      // line the card can show, so it outranks the flat approval fields.
      const question = firstLineOf(pending?.questions?.[0]?.question);
      if (question !== '') return question;
      const reason = firstLineOf(pending?.displayReason ?? pending?.reason);
      if (reason !== '') return reason;
      const tool = firstLineOf(pending?.toolName);
      if (tool !== '') return `${tr('Tool')}: ${tool}`;
      return firstLineOf(pending?.question ?? pending?.prompt ?? '');
    }

    /**
     * Compare two status snapshots and name the cards that should appear: the
     * same transitions as the chimes, but only for Sessions the user is not
     * looking at. The cards are independent of mute and of the completion-chime
     * timing — turning either off never changes what the cards do.
     */
    /**
     * The framework owns the waiting clock: a timed question reports the
     * milliseconds left and whether the clock still runs (it freezes while the
     * user edits). Read it once per card and keep the first sighting as the
     * denominator, so the ring starts full.
     */
    function countdownOf(pending) {
      try {
        const snapshot = typeof pending?.snapshot === 'function' ? pending.snapshot() : null;
        const countdown = snapshot?.countdown;
        if (!countdown || typeof countdown.remainingMs !== 'number') return null;
        const remainingMs = Math.max(0, Math.round(countdown.remainingMs));
        return Object.freeze({
          totalMs: remainingMs,
          until: Date.now() + remainingMs,
          running: countdown.running !== false,
        });
      } catch {
        return null;
      }
    }

    /**
     * Re-render half a second at a time while any visible card carries a running
     * deadline. Frozen clocks (the user is typing) do not tick on purpose.
     */
    function useClockTick(store, cards) {
      const [, bump] = React.useState(0);
      const ticking = Array.isArray(cards)
        && cards.some((card) => card?.countdown || showsElapsed(card));
      React.useEffect(() => {
        if (!ticking) return undefined;
        const timer = setInterval(() => {
          try {
            store.refreshClocks?.();
          } catch {
            /* a broken clock must not break the cards */
          }
          // Elapsed time needs no store change, only a re-render.
          bump((value) => value + 1);
        }, 500);
        return () => clearInterval(timer);
      }, [ticking]);
      return ticking;
    }

    /** Milliseconds left right now, or null when the card carries no clock. */
    function remainingOf(countdown, now = Date.now()) {
      if (!countdown || typeof countdown.until !== 'number') return null;
      return Math.max(0, countdown.until - now);
    }

    /**
     * A request without a deadline still shows how long it has been waiting.
     * Completion cards do not, because they are about the moment they happened.
     */
    function elapsedSeconds(card, now = Date.now()) {
      const at = typeof card?.at === 'number' ? card.at : now;
      return Math.max(0, Math.floor((now - at) / 1000));
    }

    function showsElapsed(card) {
      return card !== undefined && card !== null && card.kind !== 'done' && !card.countdown;
    }

    function elapsedText(card, now = Date.now()) {
      return tr('Waiting {seconds}s', { seconds: elapsedSeconds(card, now) });
    }

    /** '12s left' while the clock runs, 'Paused' while the user is editing. */
    function countdownText(countdown, now = Date.now()) {
      if (!countdown) return '';
      if (countdown.running === false) return tr('Paused');
      const seconds = Math.max(0, Math.ceil((remainingOf(countdown, now) ?? 0) / 1000));
      return tr('{seconds}s left', { seconds });
    }

    function collectCards(previous, next, { summaryOf, mainId } = {}) {
      const cards = [];
      if (!(next instanceof Map)) return cards;
      for (const [sessionId, current] of next) {
        if (sessionId === mainId) continue;
        const summary = summaryOf?.(sessionId);
        if (summary?.origin === 'subagent') continue;
        const before = previous?.get?.(sessionId);
        const kind = interactionKind(current);
        if (kind !== null && interactionKey(current) !== interactionKey(before)) {
          const pending = current.pendingInteraction;
          cards.push({
            sessionId,
            kind,
            hint: cardHint(current, kind),
            lines: pendingLines(current),
            pendingKey: String(pending?.key ?? ''),
            answerable: pending?.answerable !== false && typeof pending?.answer === 'function',
            pending: kind === 'question' ? pending : null,
            countdown: kind === 'question' ? countdownOf(pending) : null,
          });
          continue;
        }
        if (before?.running === true && current.running === false) {
          cards.push({ sessionId, kind: 'done', hint: '', lines: [] });
        }
      }
      return cards;
    }

    /**
     * The card list. A tiny observable store with an injectable timer so the
     * four-second shrink is testable without waiting; the React half only reads
     * it through `useSyncExternalStore`.
     */
    function createCardStore(options = {}) {
      const schedule = options.setTimeout ?? ((fn, ms) => globalThis.setTimeout?.(fn, ms));
      const cancel = options.clearTimeout ?? ((handle) => globalThis.clearTimeout?.(handle));
      const timers = new Map();
      let sequence = 0;
      let cards = Object.freeze([]);
      const listeners = new Set();
      const emit = () => {
        for (const listener of [...listeners]) {
          try {
            listener();
          } catch {
            /* a broken card must not break the others */
          }
        }
      };
      const publish = (next) => {
        cards = Object.freeze(next);
        emit();
      };
      const clearTimer = (id) => {
        const handle = timers.get(id);
        if (handle === undefined) return;
        timers.delete(id);
        try {
          cancel?.(handle);
        } catch {
          /* timer already fired */
        }
      };
      const shrink = (id, seq) => {
        clearTimer(id);
        // A replacement keeps the same Session id, so the timer also checks the
        // card it was scheduled for; otherwise an old four-second timer would
        // shrink a card the user just got.
        if (!cards.some((card) => card.id === id && card.seq === seq && card.phase === 'full')) return;
        publish(cards.map((card) => (card.id === id ? { ...card, phase: 'compact' } : card)));
      };
      const dismiss = (sessionId) => {
        const keep = cards.filter((card) => card.sessionId !== sessionId);
        if (keep.length === cards.length) return;
        for (const card of cards) if (!keep.includes(card)) clearTimer(card.id);
        publish(keep);
      };
      const add = (entries) => {
        const next = [...cards];
        const before = next.length;
        let replaced = false;
        for (const entry of entries) {
          if (!entry?.sessionId) continue;
          // One card per Session: a fresh alert replaces whatever that Session
          // was already showing, because two cards for one Session would claim
          // two things are waiting when only the latest one still applies.
          const index = next.findIndex((card) => card.sessionId === entry.sessionId);
          const existing = index === -1 ? undefined : next[index];
          const same = existing !== undefined
            && existing.kind === entry.kind
            && existing.pendingKey === (entry.pendingKey ?? '')
            && existing.phase === 'full'
            && existing.title === (entry.title ?? '')
            && existing.hint === (entry.hint ?? '');
          if (same) continue;
          const id = entry.sessionId;
          const card = Object.freeze({
            id,
            seq: (sequence += 1),
            sessionId: entry.sessionId,
            kind: entry.kind,
            title: entry.title ?? '',
            hint: entry.hint ?? '',
            lines: Array.isArray(entry.lines) ? Object.freeze(entry.lines.filter((line) => typeof line === 'string')) : Object.freeze([]),
            pendingKey: typeof entry.pendingKey === 'string' ? entry.pendingKey : '',
            answerable: entry.answerable === true,
            pending: entry.pending ?? null,
            countdown: entry.countdown ?? null,
            phase: 'full',
            at: Date.now(),
          });
          if (index === -1) next.push(card);
          else {
            replaced = true;
            clearTimer(existing.id);
            next[index] = card;
          }
          if (entry.kind === 'done') {
            const seq = card.seq;
            timers.set(id, schedule?.(() => shrink(id, seq), CARD_DONE_SHRINK_MS));
          }
        }
        if (next.length !== before || replaced) publish(next);
      };
      /**
       * Re-read every live clock from its request. The framework owns the
       * deadline (it freezes while the user edits), so the cards only mirror it;
       * a frozen clock keeps its remaining time instead of draining.
       */
      const refreshClocks = (now = Date.now()) => {
        let changed = false;
        const next = cards.map((card) => {
          if (!card.pending || typeof card.pending.snapshot !== 'function') return card;
          let snapshot;
          try {
            snapshot = card.pending.snapshot();
          } catch {
            return card;
          }
          const countdown = snapshot?.countdown;
          if (!countdown || typeof countdown.remainingMs !== 'number') {
            if (card.countdown === null) return card;
            changed = true;
            return { ...card, countdown: null };
          }
          const remainingMs = Math.max(0, Math.round(countdown.remainingMs));
          const running = countdown.running !== false;
          const previous = card.countdown ? remainingOf(card.countdown, now) : null;
          if (running === card.countdown?.running && previous !== null && Math.abs(previous - remainingMs) < 700) return card;
          changed = true;
          const totalMs = card.countdown?.totalMs >= remainingMs ? card.countdown.totalMs : remainingMs;
          return { ...card, countdown: { totalMs, until: now + remainingMs, running } };
        });
        if (changed) publish(next);
      };

      const retitle = (summaryOf) => {
        let changed = false;
        const next = cards.map((card) => {
          const title = summaryOf?.(card.sessionId)?.displayTitle;
          if (typeof title !== 'string' || title === '' || title === card.title) return card;
          changed = true;
          return { ...card, title };
        });
        if (changed) publish(next);
      };
      return {
        getSnapshot: () => cards,
        subscribe(listener) {
          listeners.add(listener);
          return () => {
            listeners.delete(listener);
          };
        },
        add,
        shrink,
        dismiss,
        dismissSession: (sessionId) => dismiss(sessionId),
        retitle,
        refreshClocks,
        clear() {
          for (const card of cards) clearTimer(card.id);
          publish([]);
        },
        size: () => cards.length,
        dispose() {
          for (const card of cards) clearTimer(card.id);
          publish([]);
          listeners.clear();
        },
      };
    }

    /**
     * Feed the store from the Session list and the status table. Wrapped in its
     * own effect and its own try/catch so a card failure can never reach the
     * chime path.
     */
    function startCardEngine(ctx, store) {
      /*
       * The status table is its own service on the split runtime, and a bare
       * `uiSession.sessionStatus` read throws there. Resolving it once, at
       * apply time, left this engine with no table at all while the chime path
       * — which retries — kept working, so every card silently disappeared.
       * Same resolver and same retry as the chime engine, for the same reason.
       */
      let observable = statusService(ctx);
      let attempts = 0;
      let retry;
      const sessions = runtimeService(ctx, 'sessions');
      const list = sessions?.list;
      const summaryOf = (sessionId) => {
        try {
          return list?.getSnapshot?.()?.byId?.[sessionId];
        } catch {
          return undefined;
        }
      };
      const mainOf = () => {
        try {
          return mainSessionIdOf(list?.getSnapshot?.());
        } catch {
          return undefined;
        }
      };
      let previous = new Map();
      let main = mainOf();
      let stopped = false;
      let offStatus = () => {};
      const sync = () => {
        if (stopped) return;
        /*
         * One bad card must not escape into the observable, where it could stop
         * the chime listener that shares the same Session status table.
         */
        try {
          const nextMain = mainOf();
          if (nextMain !== main) {
            main = nextMain;
            // Opening that Session by any route (a card, the tree, a shortcut)
            // retires its cards.
            if (nextMain !== undefined) store.dismissSession(nextMain);
          }
          const next = snapshotOf(observable);
          if (next && next !== previous) {
            const raised = collectCards(previous, next, { summaryOf, mainId: main });
            previous = next;
            if (raised.length > 0) {
              store.add(raised.map((card) => ({ ...card, title: summaryOf(card.sessionId)?.displayTitle ?? '' })));
            }
          }
        } catch (error) {
          console.warn('[sound-alerts] skipped one card update', error);
        }
      };
      const attach = () => {
        if (stopped) return;
        const next = statusService(ctx);
        if (!next || typeof next.subscribe !== 'function') {
          if (attempts === 0) {
            try {
              globalThis.console?.warn?.('[sound-alerts] Session status not ready yet; cards retrying');
            } catch {
              /* console unavailable */
            }
          }
          attempts += 1;
          if (attempts <= STATUS_RETRY_LIMIT) retry = globalThis.setTimeout(attach, STATUS_RETRY_MS);
          return;
        }
        observable = next;
        previous = snapshotOf(next) ?? new Map();
        offStatus = next.subscribe(sync);
        sync();
      };
      const offList = typeof list?.subscribe === 'function' ? list.subscribe(sync) : () => {};
      attach();
      return () => {
        stopped = true;
        try {
          globalThis.clearTimeout?.(retry);
        } catch {
          /* no timer host */
        }
        try {
          offStatus?.();
        } catch {
          /* already torn down */
        }
        try {
          offList?.();
        } catch {
          /* same */
        }
        store.clear();
      };
    }

    /**
     * Settle an approval the way its own composer does: through the pending
     * object the framework published, never by re-implementing the protocol.
     * The card is retired right away; the Session status change confirms it.
     * Only the two decisions an inline card may take are offered — a persistent
     * "always allow" stays in the conversation, where its scope is chosen.
     */
    function answerApproval(ctx, store, card, decision) {
      if (decision !== 'allowed-once' && decision !== 'rejected') return;
      try {
        const status = statusService(ctx)?.getSnapshot?.()?.get?.(card.sessionId);
        const pending = status?.pendingInteraction;
        if (!pending || pending.kind !== 'approval') {
          store.dismiss(card.sessionId);
          return;
        }
        if (typeof pending.answer !== 'function' || pending.answerable === false) {
          store.dismiss(card.sessionId);
          return;
        }
        const settled = pending.answer(decision);
        if (settled && typeof settled.catch === 'function') {
          settled.catch((error) => console.warn('[sound-alerts] the approval could not be sent', error));
        }
      } catch (error) {
        console.warn('[sound-alerts] the approval could not be sent', error);
      }
      store.dismiss(card.sessionId);
    }

    /* --------------------------- session status diff ------------------------- */

    function interactionKind(status) {
      const pending = status?.pendingInteraction;
      if (!pending) return null;
      return pending.kind === 'approval' ? 'approval' : 'question';
    }

    function interactionKey(status) {
      const pending = status?.pendingInteraction;
      if (!pending) return '';
      return `${interactionKind(status)}:${String(pending.key ?? '')}`;
    }

    function snapshotOf(observable) {
      try {
        const value = observable?.getSnapshot?.();
        return value instanceof Map ? value : null;
      } catch {
        return null;
      }
    }

    /**
     * A completion is worth a chime when the user is not looking at that
     * Session: `completionUnread` is set when a stop happened outside the main
     * view, and a backgrounded window or tab counts as away for the Session
     * that is selected.
     */
    function isWatching(status) {
      if (status?.completionUnread === true) return false;
      try {
        const doc = globalThis.document;
        if (!doc) return false;        if (doc.hidden === true) return false;
        if (typeof doc.hasFocus === 'function' && doc.hasFocus() === false) return false;
      } catch {
        /* no DOM (tests / non-browser host): assume the user is away */
      }
      return true;
    }

    /**
     * Compare two status snapshots and name the alerts that fired in between.
     * Pure with respect to the audio graph, so the behaviour is unit-testable.
     */
    function collectAlerts(previous, next, summaryOf) {
      const alerts = [];
      for (const [sessionId, current] of next) {
        const summary = summaryOf(sessionId);
        if (summary?.origin === 'subagent') continue;
        const before = previous.get(sessionId);
        const kind = interactionKind(current);
        if (kind !== null && interactionKey(current) !== interactionKey(before)) {
          alerts.push({ kind, sessionId });
        }
        if (before?.running === true && current.running === false) {
          const wanted = settings.doneMode === 'always' || !isWatching(current);
          if (wanted) alerts.push({ kind: 'done', sessionId });
        }
      }
      return alerts;
    }

    /**
     * Read one Client service. Injected services resolve as context properties; the
     * `ctx.get(name)` lookup is the pre-0.2.3 fallback for the same names.
     */
    function runtimeService(ctx, name) {
      try {
        const direct = ctx[name];
        if (direct !== undefined) return direct;
      } catch {
        /* not injected on this context */
      }
      try {
        return ctx.get?.(name);
      } catch {
        return undefined;
      }
    }

    /**
     * Read the Session status table on both halves of the 0.2.3 split: it is its
     * own service there, and a property of `uiSession` before that. `ctx.get` is
     * the framework's way to read a service without declaring it, so this plugin
     * loads on 0.2.2 and 0.2.3 alike.
     */
    function statusService(ctx) {
      let service;
      try {
        service = ctx.get?.('uiSession.sessionStatus');
      } catch {
        service = undefined;
      }
      if (service && typeof service.getSnapshot === 'function') return service;
      try {
        const legacy = runtimeService(ctx, 'uiSession')?.sessionStatus;
        if (legacy && typeof legacy.getSnapshot === 'function') return legacy;
      } catch {
        /* the split runtime guards the property behind its own inject */
      }
      return undefined;
    }

    function startStatusEngine(ctx) {
      let stopped = false;
      let unsubscribe;
      let retry;
      let attempts = 0;
      const sessions = runtimeService(ctx, 'sessions');
      const summaryOf = (sessionId) => {
        try {
          return sessions?.list?.getSnapshot?.()?.byId?.[sessionId];
        } catch {
          return undefined;
        }
      };

      const attach = () => {
        if (stopped) return;
        const observable = statusService(ctx);
        if (!observable || typeof observable.subscribe !== 'function') {
          // On the split runtime the service may land a turn after this module, so
          // keep looking instead of disabling the plugin for the whole page load.
          if (attempts === 0) {
            try {
              globalThis.console?.warn?.('[sound-alerts] Session status not ready yet; retrying');
            } catch {
              /* console unavailable */
            }
          }
          attempts += 1;
          if (attempts <= STATUS_RETRY_LIMIT) retry = setTimeout(attach, STATUS_RETRY_MS);
          return;
        }
        let previous = snapshotOf(observable) ?? new Map();
        unsubscribe = observable.subscribe(() => {
          if (stopped) return;
          const next = snapshotOf(observable);
          if (!next) return;
          if (next === previous) return;
          const alerts = collectAlerts(previous, next, summaryOf);
          previous = next;
          if (alerts.length > 0) playAlerts(alerts);
        });
      };

      attach();
      return () => {
        stopped = true;
        clearTimeout(retry);
        try {
          unsubscribe?.();
        } catch {
          /* already torn down */
        }
      };
    }

    /** Browsers only let a page make noise after the first user gesture. */
    function primeAudioOnGesture() {
      if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return () => {};
      let done = false;
      const unlock = () => {
        if (done) return;
        done = true;
        cleanup();
        const context = ensureAudioContext();
        if (context?.state === 'suspended') {
          Promise.resolve(context.resume?.()).catch(() => {});
        }
      };
      const cleanup = () => {
        window.removeEventListener('pointerdown', unlock, true);
        window.removeEventListener('keydown', unlock, true);
      };
      window.addEventListener('pointerdown', unlock, true);
      window.addEventListener('keydown', unlock, true);
      return cleanup;
    }

    /* -------------------------------- toggle -------------------------------- */

    function SpeakerIcon({ muted }) {
      const common = {
        viewBox: '0 0 16 16',
        width: 16,
        height: 16,
        'aria-hidden': true,
        focusable: false,
        style: { display: 'block' },
      };
      const body = h('path', {
        d: 'M3.2 6.1h2.3L9 3.4v9.2L5.5 9.9H3.2z',
        fill: 'currentColor',
      });
      if (muted) {
        return h('svg', common, body, h('path', {
          d: 'M11.1 5.7l3.4 3.4M14.5 5.7l-3.4 3.4',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.3,
          strokeLinecap: 'round',
        }));
      }
      return h('svg', common, body,
        h('path', {
          d: 'M10.9 5.6a3.4 3.4 0 0 1 0 4.9',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.3,
          strokeLinecap: 'round',
        }),
        h('path', {
          d: 'M12.6 4a5.5 5.5 0 0 1 0 8',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.3,
          strokeLinecap: 'round',
        }));
    }

    function SoundToggle() {
      const [muted, setMuted] = React.useState(() => settings.muted);
      const [hover, setHover] = React.useState(false);
      React.useEffect(() => subscribeSettings(() => setMuted(settings.muted)), []);
      const enabled = !muted;
      const name = tr('Sound alerts');
      const action = tr(enabled ? 'Mute sound alerts for all sessions' : 'Unmute sound alerts for all sessions');
      return h('button', {
        type: 'button',
        className: 'dsa-sound-toggle',
        'data-sound-alerts-toggle': enabled ? 'on' : 'off',
        title: action,
        'aria-label': name,
        role: 'switch',
        'aria-checked': enabled ? 'true' : 'false',
        onClick: () => {
          const next = !settings.muted;
          updateSettings({ muted: next });
          if (!next) playConfirm();
        },
        onMouseEnter: () => setHover(true),
        onMouseLeave: () => setHover(false),
        onFocus: () => setHover(true),
        onBlur: () => setHover(false),
        style: {
          display: 'inline-flex',
          flex: 'none',
          alignItems: 'center',
          justifyContent: 'center',
          width: 28,
          height: 28,
          padding: 0,
          margin: 0,
          border: 'none',
          borderRadius: 8,
          outlineOffset: 2,
          background: hover ? 'var(--dsw-alias-bg-overlay)' : 'transparent',
          color: 'var(--dsw-alias-label-secondary)',
          cursor: 'pointer',
          transition: 'background-color 120ms ease, color 120ms ease',
          WebkitAppearance: 'none',
          appearance: 'none',
        },
      }, h(SpeakerIcon, { muted }));
    }

    /* ----------------------------- settings rows ----------------------------- */

    const rowStyle = {
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      flexWrap: 'wrap',
      gap: 16,
      padding: '12px 0',
    };
    const labelColumnStyle = {
      display: 'flex',
      flexDirection: 'column',
      gap: 4,
      flex: '1 1 240px',
      minWidth: 0,
    };
    const titleStyle = { fontSize: 13, lineHeight: '18px', color: 'var(--dsw-alias-label-primary)' };
    const descriptionStyle = { fontSize: 12, lineHeight: '16px', color: 'var(--dsw-alias-label-secondary)' };
    const selectStyle = {
      flex: '0 1 auto',
      minWidth: 88,
      maxWidth: '100%',
      height: 30,
      padding: '0 8px',
      borderRadius: 8,
      border: '1px solid var(--dsw-alias-border-l1)',
      background: 'var(--dsw-alias-bg-layer-1)',
      color: 'var(--dsw-alias-label-primary)',
      fontSize: 13,
      outlineOffset: 2,
      cursor: 'pointer',
    };

    function SoundSwitch({ enabled, label, onToggle }) {
      return h('button', {
        type: 'button',
        role: 'switch',
        'aria-checked': enabled ? 'true' : 'false',
        'aria-label': label,
        onClick: onToggle,
        style: {
          position: 'relative',
          flex: 'none',
          width: 36,
          height: 20,
          padding: 0,
          border: 'none',
          borderRadius: 10,
          background: enabled ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-border-l2)',
          cursor: 'pointer',
          outlineOffset: 2,
          transition: 'background-color 120ms ease',
          WebkitAppearance: 'none',
          appearance: 'none',
        },
      }, h('span', {
        style: {
          position: 'absolute',
          top: 2,
          left: enabled ? 18 : 2,
          width: 16,
          height: 16,
          borderRadius: 8,
          background: 'var(--dsw-alias-bg-base)',
          transition: 'left 120ms ease',
        },
      }));
    }

    function MuteRow() {
      const [muted, setMuted] = React.useState(() => settings.muted);
      React.useEffect(() => subscribeSettings(() => setMuted(settings.muted)), []);
      const label = tr('Sound alerts');
      return h('div', { style: rowStyle, 'data-sound-alerts-setting': 'mute' },
        h('div', { style: labelColumnStyle },
          h('span', { style: titleStyle }, label),
          h('span', { style: descriptionStyle }, tr('Choose which chime plays for a choice, an approval, or a finished turn.')),
          h('span', { style: descriptionStyle }, tr('Preview still plays while alerts are muted.')),
        ),
        h(SoundSwitch, {
          enabled: !muted,
          label,
          onToggle: () => {
            const next = !settings.muted;
            updateSettings({ muted: next });
            if (!next) playConfirm();
          },
        }));
    }

    function DoneRow() {
      const [doneMode, setDoneMode] = React.useState(() => settings.doneMode);
      React.useEffect(() => subscribeSettings(() => setDoneMode(settings.doneMode)), []);
      const label = tr('When completion chimes');
      return h('div', { style: rowStyle, 'data-sound-alerts-setting': 'done' },
        h('div', { style: labelColumnStyle }, h('span', { style: titleStyle }, label)),
        h('select', {
          value: doneMode,
          'aria-label': label,
          style: selectStyle,
          onChange: (event) => updateSettings({ doneMode: event.target.value === 'always' ? 'always' : 'away' }),
        },
        h('option', { value: 'away' }, tr('Only when I am elsewhere')),
        h('option', { value: 'always' }, tr('Every turn'))));
    }

    const controlGroupStyle = {
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'flex-end',
      flexWrap: 'nowrap',
      gap: 8,
      minWidth: 0,
      flex: '1 1 auto',
    };
    const previewButtonStyle = {
      flex: 'none',
      height: 30,
      padding: '0 10px',
      borderRadius: 8,
      border: '1px solid var(--dsw-alias-border-l1)',
      background: 'transparent',
      color: 'var(--dsw-alias-label-secondary)',
      fontSize: 12,
      outlineOffset: 2,
      cursor: 'pointer',
      transition: 'background-color 120ms ease',
      WebkitAppearance: 'none',
      appearance: 'none',
    };

    const volumeGroupStyle = {
      display: 'flex',
      alignItems: 'center',
      gap: 6,
      flex: '0 1 auto',
      minWidth: 0,
    };

    const volumeCaptionStyle = {
      flex: 'none',
      fontSize: 12,
      color: 'var(--dsw-alias-label-secondary)',
    };

    const volumeSliderStyle = {
      flex: '1 1 64px',
      minWidth: 48,
      maxWidth: 140,
      height: 30,
      margin: 0,
      accentColor: 'var(--dsw-alias-brand-primary)',
      outlineOffset: 2,
      cursor: 'pointer',
    };

    const volumeValueStyle = {
      flex: 'none',
      minWidth: 34,
      textAlign: 'right',
      fontSize: 12,
      fontVariantNumeric: 'tabular-nums',
      color: 'var(--dsw-alias-label-secondary)',
    };

    function ChimeRow({ alertKind, labelKey, descriptionKey, settingId }) {
      const [preset, setPreset] = React.useState(() => settings.chimes[alertKind] ?? DEFAULT_CHIMES[alertKind]);
      const [volume, setVolume] = React.useState(() => settings.volumes?.[alertKind] ?? 1);
      const [hover, setHover] = React.useState(false);
      React.useEffect(() => subscribeSettings(() => {
        setPreset(settings.chimes[alertKind]);
        setVolume(settings.volumes?.[alertKind] ?? 1);
      }), [alertKind]);
      const label = tr(labelKey);
      const previewLabel = `${tr('Preview')}: ${label}`;
      const volumeLabel = `${tr('Volume')}: ${label}`;
      const volumeHint = tr('Volume 100% is the default level; 200% doubles it.');
      const sliderId = `sound-alerts-volume-${alertKind}`;
      const percent = Math.round(volume * 100);
      const silent = percent === 0;
      return h('div', { style: rowStyle, 'data-sound-alerts-setting': settingId },
        h('div', { style: labelColumnStyle },
          h('span', { style: titleStyle }, label),
          h('span', { style: descriptionStyle }, tr(descriptionKey)),
        ),
        h('div', { style: controlGroupStyle },
          h('select', {
            value: preset,
            'aria-label': label,
            'data-sound-alerts-chime': alertKind,
            style: selectStyle,
            onChange: (event) => {
              const value = event.target.value;
              updateSettings({ chimes: { [alertKind]: CHIME_IDS.includes(value) ? value : DEFAULT_CHIMES[alertKind] } });
            },
          }, CHIME_IDS.map((id) => h('option', { key: id, value: id }, tr(CHIME_LABELS[id] ?? id)))),
          h('div', { style: volumeGroupStyle },
            h('label', { style: volumeCaptionStyle, htmlFor: sliderId }, tr('Volume')),
            h('input', {
              id: sliderId,
              type: 'range',
              min: 0,
              max: VOLUME_MAX * 100,
              step: 5,
              value: percent,
              'aria-label': volumeLabel,
              'aria-valuetext': `${percent}%`,
              title: volumeHint,
              'data-sound-alerts-volume': alertKind,
              style: volumeSliderStyle,
              onChange: (event) => {
                const next = Number(event.target.value) / 100;
                updateSettings({ volumes: { [alertKind]: clampVolume(next, DEFAULT_VOLUMES[alertKind]) } });
              },
            }),
            h('span', { style: volumeValueStyle, 'aria-hidden': 'true' }, `${percent}%`),
          ),
          h('button', {
            type: 'button',
            className: 'dsa-preview',
            'aria-label': previewLabel,
            title: silent ? tr('Silent at 0% volume.') : previewLabel,
            'data-sound-alerts-preview': alertKind,
            disabled: silent,
            onClick: () => previewChime(
              settings.chimes[alertKind] ?? DEFAULT_CHIMES[alertKind],
              settings.volumes?.[alertKind] ?? 1,
            ),
            onMouseEnter: () => setHover(true),
            onMouseLeave: () => setHover(false),
            onFocus: () => setHover(true),
            onBlur: () => setHover(false),
            style: {
              ...previewButtonStyle,
              background: hover && !silent ? 'var(--dsw-alias-bg-overlay)' : 'transparent',
              opacity: silent ? 0.5 : 1,
              cursor: silent ? 'default' : 'pointer',
            },
          }, tr('Preview'))));
    }

    /** One Settings row per alert kind, so each moment can pick its own chime. */
    const CHIME_ROWS = Object.freeze([
      Object.freeze({
        id: 'sound-alerts-choice-chime', order: 26, alertKind: 'question',
        labelKey: 'Choice chime', descriptionKey: 'When a Session asks you to pick an option.', settingId: 'choice',
      }),
      Object.freeze({
        id: 'sound-alerts-approval-chime', order: 27, alertKind: 'approval',
        labelKey: 'Approval chime', descriptionKey: 'When a Session asks for permission to run a tool.', settingId: 'approval',
      }),
      Object.freeze({
        id: 'sound-alerts-done-chime', order: 28, alertKind: 'done',
        labelKey: 'Completion chime', descriptionKey: 'When a turn finishes.', settingId: 'completion-chime',
      }),
    ]);

    /* -------------------------------- cards UI ------------------------------ */

    /*
     * The completion countdown: a ring that starts green and drains along the
     * card's own rounded border until the card shrinks to a pill. Animating a
     * registered custom property is the only way to move a conic gradient
     * smoothly, so the keyframes live in one injected stylesheet.
     */
    const COUNTDOWN_CSS = [
      '@property --sound-alerts-countdown { syntax: "<percentage>"; inherits: false; initial-value: 100%; }',
      '@keyframes sound-alerts-countdown { from { --sound-alerts-countdown: 100%; } to { --sound-alerts-countdown: 0%; } }',
    ].join('\n');

    const ringGeometryStyle = {
      position: 'absolute',
      inset: 0,
      borderRadius: 'inherit',
      padding: 2,
      pointerEvents: 'none',
      WebkitMask: 'linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0)',
      WebkitMaskComposite: 'xor',
      mask: 'linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0)',
      maskComposite: 'exclude',
    };

    const countdownRingStyle = {
      ...ringGeometryStyle,
      background: 'conic-gradient(from -90deg, var(--dsw-alias-state-success-primary) var(--sound-alerts-countdown), transparent 0)',
      animation: 'sound-alerts-countdown 4s linear forwards',
    };

    /**
     * A question that carries a deadline drains the same ring, but the width
     * comes from the framework's remaining time instead of a fixed four
     * seconds, and the last ten seconds turn amber.
     */
    function timedRingStyle(countdown) {
      const total = countdown?.totalMs > 0 ? countdown.totalMs : 1;
      const remaining = remainingOf(countdown) ?? 0;
      const percent = Math.max(0, Math.min(100, (remaining / total) * 100));
      const color = remaining <= 10000
        ? 'var(--dsw-alias-state-warn-primary)'
        : 'var(--dsw-alias-brand-primary)';
      return {
        ...ringGeometryStyle,
        background: `conic-gradient(from -90deg, ${color} var(--sound-alerts-countdown), transparent 0)`,
        '--sound-alerts-countdown': `${percent.toFixed(2)}%`,
      };
    }

    const cardLayerStyle = {
      position: 'fixed',
      top: 'calc(var(--dsh-frame-overlay-top, 48px) + 20px)',
      right: 16,
      zIndex: 30,
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'flex-end',
      gap: 8,
      maxWidth: 'min(320px, calc(100vw - 32px))',
      pointerEvents: 'none',
    };

    const alertCardStyle = {
      pointerEvents: 'auto',
      display: 'flex',
      flexDirection: 'column',
      gap: 4,
      width: 300,
      maxWidth: '100%',
      padding: '10px 12px',
      borderRadius: 10,
      border: '1px solid var(--dsw-alias-border-l1)',
      background: 'var(--dsw-alias-bg-layer-1)',
      boxShadow: '0 8px 24px rgba(0, 0, 0, 0.18)',
      textAlign: 'left',
    };

    const cardHeadStyle = {
      display: 'flex',
      alignItems: 'center',
      gap: 8,
      minWidth: 0,
    };

    const cardGlyphStyle = {
      flex: 'none',
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      width: 16,
      height: 16,
      borderRadius: 8,
      fontSize: 11,
      fontWeight: 700,
      lineHeight: '16px',
      color: 'var(--dsw-alias-bg-base)',
    };

    const cardTitleStyle = {
      flex: '1 1 auto',
      minWidth: 0,
      fontSize: 13,
      fontWeight: 600,
      lineHeight: '18px',
      color: 'var(--dsw-alias-label-primary)',
      overflow: 'hidden',
      textOverflow: 'ellipsis',
      whiteSpace: 'nowrap',
    };

    const cardDecisionStyle = {
      pointerEvents: 'auto',
      border: '1px solid transparent',
      borderRadius: 6,
      padding: '3px 10px',
      fontSize: 12,
      fontWeight: 600,
      cursor: 'pointer',
      color: 'var(--dsw-alias-bg-base)',
      background: 'var(--dsw-alias-brand-primary)',
    };

    const cardRejectStyle = {
      pointerEvents: 'auto',
      border: '1px solid var(--dsw-alias-border-l1)',
      borderRadius: 6,
      padding: '3px 10px',
      fontSize: 12,
      fontWeight: 500,
      cursor: 'pointer',
      color: 'var(--dsw-alias-label-secondary)',
      background: 'transparent',
    };

    const cardFooterStyle = {
      display: 'flex',
      alignItems: 'center',
      gap: 6,
      marginTop: 6,
    };

    const cardActionStyle = {
      padding: '0 10px',
      height: 26,
      borderRadius: 7,
      border: '1px solid var(--dsw-alias-border-l1)',
      background: 'var(--dsw-alias-bg-layer-2)',
      color: 'var(--dsw-alias-label-primary)',
      fontSize: 12,
      outlineOffset: 2,
      cursor: 'pointer',
    };

    const cardPillTitleStyle = {
      flex: '1 1 auto',
      minWidth: 0,
      fontSize: 12,
      color: 'var(--dsw-alias-label-primary)',
      overflow: 'hidden',
      textOverflow: 'ellipsis',
      whiteSpace: 'nowrap',
    };

    const cardPillActionStyle = {
      flex: 'none',
      width: 20,
      height: 20,
      padding: 0,
      border: 'none',
      borderRadius: 6,
      background: 'transparent',
      color: 'var(--dsw-alias-brand-primary)',
      fontSize: 13,
      lineHeight: '20px',
      outlineOffset: 2,
      cursor: 'pointer',
    };

    const cardCloseStyle = {
      flex: 'none',
      width: 20,
      height: 20,
      padding: 0,
      border: 'none',
      borderRadius: 6,
      background: 'transparent',
      color: 'var(--dsw-alias-label-secondary)',
      fontSize: 14,
      lineHeight: '20px',
      outlineOffset: 2,
      cursor: 'pointer',
    };

    const cardClockStyle = {
      marginLeft: 8,
      color: 'var(--dsw-alias-label-secondary)',
      fontVariantNumeric: 'tabular-nums',
      fontWeight: 400,
    };

    const cardKindStyle = {
      display: 'flex',
      alignItems: 'baseline',
      justifyContent: 'space-between',
      gap: 8,
      fontSize: 12,
      lineHeight: '16px',
      fontWeight: 600,
    };

    const cardHintStyle = {
      fontSize: 12,
      lineHeight: '16px',
      color: 'var(--dsw-alias-label-secondary)',
      whiteSpace: 'pre-wrap',
      wordBreak: 'break-word',
    };

    const cardExpandButtonStyle = {
      alignSelf: 'flex-start',
      marginTop: 2,
      padding: '0 6px',
      height: 22,
      borderRadius: 6,
      border: '1px solid var(--dsw-alias-border-l1)',
      background: 'transparent',
      color: 'var(--dsw-alias-label-secondary)',
      fontSize: 12,
      outlineOffset: 2,
      cursor: 'pointer',
    };

    const cardExpandedStyle = {
      marginTop: 4,
      maxHeight: 320,
      overflow: 'auto',
      padding: '8px 10px',
      borderRadius: 8,
      background: 'var(--dsw-alias-bg-layer-2)',
      color: 'var(--dsw-alias-label-primary)',
      fontSize: 12,
      lineHeight: '18px',
      whiteSpace: 'pre-wrap',
      wordBreak: 'break-word',
      userSelect: 'text',
      cursor: 'text',
    };

    const cardPillStyle = {
      pointerEvents: 'auto',
      display: 'flex',
      alignItems: 'center',
      gap: 6,
      maxWidth: 240,
      padding: '5px 8px',
      borderRadius: 999,
      border: '1px solid var(--dsw-alias-border-l1)',
      background: 'var(--dsw-alias-bg-layer-1)',
      boxShadow: '0 6px 18px rgba(0, 0, 0, 0.14)',
    };

    const CARD_KIND_COLORS = Object.freeze({
      approval: 'var(--dsw-alias-state-warn-primary)',
      question: 'var(--dsw-alias-brand-primary)',
      done: 'var(--dsw-alias-state-success-primary)',
    });
    const CARD_KIND_GLYPHS = Object.freeze({ approval: '!', question: '?', done: '✓' });
    const CARD_KIND_KEYS = Object.freeze({
      approval: 'Needs approval',
      question: 'Needs a choice',
      done: 'Finished',
    });

    function cardKindLabel(kind) {
      return tr(CARD_KIND_KEYS[kind] ?? 'Session alerts');
    }

    function cardExpandText(card) {
      const lines = Array.isArray(card.lines) ? card.lines.filter((line) => typeof line === 'string' && line !== '') : [];
      return lines.length > 0 ? lines.join('\n') : tr('Details are shown in the conversation.');
    }

    function AlertCard({ card, detail, expanded, onToggleExpand, onOpen, onDismiss, onAnswer }) {
      const clock = card.countdown ?? null;
      const title = card.title !== '' ? card.title : tr('Session alerts');
      const glyphStyle = { ...cardGlyphStyle, background: CARD_KIND_COLORS[card.kind] ?? 'var(--dsw-alias-label-secondary)' };
      const openLabel = `${tr('Open session')}: ${title}`;
      if (card.phase === 'compact') {
        return h('div', { style: cardPillStyle, 'data-sound-alerts-card': 'compact', 'data-session-id': card.sessionId },
          h('span', { style: { ...glyphStyle, width: 14, height: 14, fontSize: 10, lineHeight: '14px' } }, CARD_KIND_GLYPHS[card.kind] ?? '•'),
          h('span', { style: cardPillTitleStyle, title }, title),
          h('button', {
            type: 'button',
            style: cardPillActionStyle,
            'aria-label': openLabel,
            title: tr('Open session'),
            'data-sound-alerts-open': 'compact',
            onClick: onOpen,
          }, '↗'),
          h('button', {
            type: 'button',
            style: { ...cardCloseStyle, width: 16, height: 16, lineHeight: '16px' },
            'aria-label': tr('Dismiss'),
            title: tr('Dismiss'),
            onClick: onDismiss,
          }, '×'));
      }
      return h('div', {
        style: card.kind === 'done' || clock ? { ...alertCardStyle, position: 'relative' } : alertCardStyle,
        'data-sound-alerts-card': card.kind,
        'data-session-id': card.sessionId,
      },
        card.kind === 'done'
          ? h('span', { style: countdownRingStyle, 'aria-hidden': 'true', 'data-sound-alerts-ring': 'countdown' })
          : clock
            ? h('span', { style: timedRingStyle(clock), 'aria-hidden': 'true', 'data-sound-alerts-ring': 'deadline' })
            : null,
        h('div', { style: cardHeadStyle },
          h('span', { style: glyphStyle }, CARD_KIND_GLYPHS[card.kind] ?? '•'),
          h('span', { style: cardTitleStyle, title }, title),
          h('button', {
            type: 'button',
            style: cardCloseStyle,
            'aria-label': tr('Dismiss'),
            title: tr('Dismiss'),
            onClick: onDismiss,
          }, '×')),
        h('div', { style: { ...cardKindStyle, color: CARD_KIND_COLORS[card.kind] ?? 'var(--dsw-alias-label-secondary)' } },
          h('span', null, cardKindLabel(card.kind)),
          clock
            ? h('span', { style: cardClockStyle, 'data-sound-alerts-countdown': clock.running === false ? 'paused' : 'running' }, countdownText(clock))
            : showsElapsed(card)
              ? h('span', { style: cardClockStyle, 'data-sound-alerts-elapsed': 'running' }, elapsedText(card))
              : null),
        card.hint !== '' ? h('div', { style: cardHintStyle }, card.hint) : null,
        detail === 'detailed'
          ? h('button', {
            type: 'button',
            style: cardExpandButtonStyle,
            'aria-expanded': expanded === true ? 'true' : 'false',
            onClick: onToggleExpand,
          }, tr(expanded === true ? 'Collapse' : 'Expand'))
          : null,
        detail === 'detailed' && expanded === true
          ? h('div', { style: cardExpandedStyle, onClick: (event) => event.stopPropagation() }, cardExpandText(card))
          : null,
        h('div', { style: cardFooterStyle },
          card.kind === 'approval' && card.answerable !== false && typeof onAnswer === 'function'
            ? [
              h('button', {
                type: 'button',
                style: cardDecisionStyle,
                'data-sound-alerts-answer': 'allowed-once',
                onClick: () => onAnswer('allowed-once'),
              }, tr('Allow once')),
              h('button', {
                type: 'button',
                style: cardRejectStyle,
                'data-sound-alerts-answer': 'rejected',
                onClick: () => onAnswer('rejected'),
              }, tr('Reject')),
            ]
            : null,
          h('button', {
            type: 'button',
            style: cardActionStyle,
            'aria-label': openLabel,
            'data-sound-alerts-open': card.kind,
            onClick: onOpen,
          }, tr('Open session'))));
    }

    function MergedCard({ cards, detail, onOpen, onDismiss }) {
      const counts = {};
      for (const card of cards) counts[card.kind] = (counts[card.kind] ?? 0) + 1;
      const summary = Object.keys(counts)
        .map((kind) => `${cardKindLabel(kind)} · ${counts[kind]}`)
        .join('\n');
      return h('div', { style: alertCardStyle, 'data-sound-alerts-card': 'merged' },
        h('div', { style: cardHeadStyle },
          h('span', { style: { ...cardGlyphStyle, background: 'var(--dsw-alias-brand-primary)' } }, String(cards.length)),
          h('span', { style: cardTitleStyle }, tr('Waiting for you')),
          h('button', {
            type: 'button',
            style: cardCloseStyle,
            'aria-label': tr('Dismiss'),
            title: tr('Dismiss'),
            onClick: onDismiss,
          }, '×')),
        detail !== 'minimal' ? h('div', { style: cardHintStyle }, summary) : null,
        h('div', { style: cardFooterStyle },
          h('button', {
            type: 'button',
            style: cardActionStyle,
            'aria-label': tr('Open session'),
            'data-sound-alerts-open': 'merged',
            onClick: onOpen,
          }, tr('Open session'))));
    }

    /**
     * The frame-wide card stack. It only reads the store; every decision about
     * *when* a card exists lives in the card engine, so this component cannot
     * affect the chimes.
     */
    /** Put a card stack on `document.body` when the host ships react-dom. */
    function portalToBody(content) {
      try {
        if (content && typeof document !== 'undefined' && document.body
          && typeof ReactDOM?.createPortal === 'function') {
          return ReactDOM.createPortal(content, document.body);
        }
      } catch (error) {
        console.warn('[sound-alerts] cards stay in the frame overlay', error);
      }
      return content;
    }

    function CardHost({ store, openSession, onAnswer }) {
      const [revision, setRevision] = React.useState(0);
      const [expanded, setExpanded] = React.useState(null);
      React.useEffect(() => subscribeSettings(() => setRevision((value) => value + 1)), []);
      React.useEffect(() => subscribePanelShown(() => setRevision((value) => value + 1)), []);
      const cards = typeof React.useSyncExternalStore === 'function'
        ? React.useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
        : store.getSnapshot();
      // The framework owns the deadline; we only re-read it while a clock runs.
      useClockTick(store, cards);
      // The panel already lists every waiting Session, so no corner card while
      // it is on screen; closing it brings the cards straight back.
      if (!settings.cards || panelIsShown() || cards.length === 0) return null;
      const detail = settings.cardDetail;
      const stack = settings.cardStack;
      const open = (sessionId) => {
        store.dismissSession(sessionId);
        openSession?.(sessionId);
      };
      const dismiss = (sessionId) => store.dismiss(sessionId);
      if (stack === 'merged') {
        return portalToBody(h('div', { style: cardLayerStyle, role: 'region', 'aria-label': tr('Session alerts'), 'data-sound-alerts-cards': 'merged' },
          h(MergedCard, {
            cards,
            detail,
            onOpen: () => open(cards[cards.length - 1]?.sessionId),
            onDismiss: () => store.clear(),
          })));
      }
      const visible = stack === 'latest' ? cards.slice(-1) : cards.slice(-CARD_MAX_VISIBLE);
      const overflow = cards.length - visible.length;
      return portalToBody(h('div', { style: cardLayerStyle, role: 'region', 'aria-label': tr('Session alerts'), 'data-sound-alerts-cards': String(cards.length) },
        visible.map((card) => h(AlertCard, {
          key: card.id,
          card,
          detail,
          expanded: expanded === card.id,
          onToggleExpand: () => setExpanded(expanded === card.id ? null : card.id),
          onOpen: () => open(card.sessionId),
          onDismiss: () => dismiss(card.sessionId),
          onAnswer: onAnswer ? (decision) => onAnswer(card, decision) : undefined,
        })),
        overflow > 0
          ? h('div', { style: { ...cardPillStyle, color: 'var(--dsw-alias-label-secondary)', fontSize: 12 } }, `+${overflow}`)
          : null));
    }

    /* ---------------------- Session panel section -------------------------- */

    /*
     * The Session panel draws the title of every section a plugin registers, so
     * this section is the panel's own home for the same alerts the corner cards
     * show: one row per Session that needs the human, with the same answer and
     * jump actions. It renders nothing while no Session waits, and the panel
     * then hides the title with it.
     */

    const panelSectionStyle = {
      display: 'flex',
      flexDirection: 'column',
      gap: 2,
      width: '100%',
      minWidth: 0,
    };
    const panelRowStyle = {
      display: 'flex',
      alignItems: 'flex-start',
      gap: 8,
      width: '100%',
      padding: '4px 0',
      minWidth: 0,
    };
    const panelDotStyle = {
      flex: 'none',
      width: 8,
      height: 8,
      borderRadius: 999,
      marginTop: 5,
      background: 'var(--dsw-alias-state-warn-primary)',
    };
    const panelBodyStyle = {
      display: 'flex',
      flexDirection: 'column',
      gap: 1,
      minWidth: 0,
      flex: '1 1 auto',
    };
    const panelTitleStyle = {
      fontSize: 12,
      lineHeight: '17px',
      color: 'var(--dsw-alias-label-primary)',
      overflow: 'hidden',
      textOverflow: 'ellipsis',
      whiteSpace: 'nowrap',
    };
    const panelMetaStyle = {
      fontSize: 11,
      lineHeight: '16px',
      color: 'var(--dsw-alias-label-secondary)',
      overflow: 'hidden',
      textOverflow: 'ellipsis',
      whiteSpace: 'nowrap',
    };
    const panelActionsStyle = {
      flex: 'none',
      display: 'flex',
      alignItems: 'center',
      gap: 4,
    };
    const panelActionStyle = {
      flex: 'none',
      padding: '1px 6px',
      borderRadius: 6,
      border: '1px solid var(--dsw-alias-border-l1)',
      background: 'transparent',
      color: 'var(--dsw-alias-label-secondary)',
      fontSize: 11,
      lineHeight: '16px',
      cursor: 'pointer',
      outlineOffset: 2,
    };
    const panelAnswerStyle = {
      ...panelActionStyle,
      borderColor: 'var(--dsw-alias-brand-primary)',
      color: 'var(--dsw-alias-brand-primary)',
    };
    const panelMoreStyle = {
      padding: '4px 0 2px 16px',
      fontSize: 11,
      lineHeight: '16px',
      color: 'var(--dsw-alias-label-secondary)',
    };

    /*
     * Whether any Session panel is mounted right now. The panel unmounts its
     * sections when it hides, so a mounted section is the honest signal; the
     * corner cards then stay out of the way because the same list is already
     * on screen. Counting keeps overlapping Chat Views honest.
     */
    let panelSectionsMounted = 0;
    const panelShownListeners = new Set();

    /** Tell every corner card that the panel appeared or disappeared. */
    function notifyPanelShown() {
      for (const listener of panelShownListeners) {
        try {
          listener();
        } catch (error) {
          console.warn('[sound-alerts] a panel listener failed', error);
        }
      }
    }

    /** Record one mounted or unmounted panel section. */
    function countPanelSection(delta) {
      panelSectionsMounted = Math.max(0, panelSectionsMounted + delta);
      notifyPanelShown();
    }

    /** Whether a Session panel is on screen. */
    function panelIsShown() {
      return panelSectionsMounted > 0;
    }

    /** Subscribe to panel appearance and disappearance. */
    function subscribePanelShown(listener) {
      panelShownListeners.add(listener);
      return () => panelShownListeners.delete(listener);
    }

    /** Rows the section shows before it folds the rest into one line. */
    const PANEL_ROW_LIMIT = 5;

    function AlertsSection({ store, openSession, onAnswer, dismissOverlay }) {
      const [, setRevision] = React.useState(0);
      React.useEffect(() => subscribeSettings(() => setRevision((value) => value + 1)), []);
      // The panel renders its sections only while it shows, so this mount is
      // what tells the corner cards to stand down.
      React.useEffect(() => {
        countPanelSection(1);
        return () => countPanelSection(-1);
      }, []);
      const cards = typeof React.useSyncExternalStore === 'function'
        ? React.useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
        : store.getSnapshot();
      useClockTick(store, cards);
      if (!cards || cards.length === 0) return null;
      const newestFirst = cards.slice().reverse();
      const visible = newestFirst.slice(0, PANEL_ROW_LIMIT);
      const overflow = newestFirst.length - visible.length;
      const open = (sessionId) => {
        try {
          store.dismissSession(sessionId);
        } catch (error) {
          console.warn('[sound-alerts] could not dismiss the alert', error);
        }
        try {
          dismissOverlay?.();
        } catch (error) {
          console.warn('[sound-alerts] could not close the panel', error);
        }
        openSession?.(sessionId);
      };
      return h('div', { style: panelSectionStyle, 'data-sound-alerts-section': String(cards.length) },
        visible.map((card) => h('div', { key: card.id, style: panelRowStyle },
          h('span', {
            style: { ...panelDotStyle, background: CARD_KIND_COLORS[card.kind] ?? panelDotStyle.background },
            'aria-hidden': 'true',
          }),
          h('div', { style: panelBodyStyle },
            h('span', { style: panelTitleStyle, title: card.title }, card.title || tr('Waiting for you')),
            h('span', { style: panelMetaStyle, title: card.hint || undefined }, [
              card.hint
                ? `${tr(CARD_KIND_KEYS[card.kind] ?? 'Waiting for you')} · ${card.hint}`
                : tr(CARD_KIND_KEYS[card.kind] ?? 'Waiting for you'),
              card.countdown
                ? ` · ${countdownText(card.countdown)}`
                : showsElapsed(card)
                  ? ` · ${elapsedText(card)}`
                  : '',
            ].join('')),
          ),
          h('div', { style: panelActionsStyle },
            card.kind === 'approval' && card.answerable !== false && onAnswer
              ? [
                h('button', {
                  key: 'allow',
                  type: 'button',
                  style: panelAnswerStyle,
                  'data-sound-alerts-section-answer': 'allowed-once',
                  onClick: () => onAnswer(card, 'allowed-once'),
                }, tr('Allow once')),
                h('button', {
                  key: 'reject',
                  type: 'button',
                  style: panelActionStyle,
                  'data-sound-alerts-section-answer': 'rejected',
                  onClick: () => onAnswer(card, 'rejected'),
                }, tr('Reject')),
              ]
              : null,
            h('button', {
              type: 'button',
              style: panelActionStyle,
              'data-sound-alerts-section-open': '1',
              'aria-label': `${tr('Jump to session')}: ${card.title || tr('Waiting for you')}`,
              onClick: () => open(card.sessionId),
            }, tr('Jump')),
          ))),
        overflow > 0
          ? h('div', { style: panelMoreStyle }, tr('More waiting') + `: ${overflow}`)
          : null);
    }

    /* ------------------------- settings page and rows ----------------------- */

    const pageStyle = {
      display: 'flex',
      flexDirection: 'column',
      gap: 18,
      width: '100%',
      maxWidth: 640,
    };
    const pageTitleStyle = { margin: 0, fontSize: 16, lineHeight: '22px', fontWeight: 600, color: 'var(--dsw-alias-label-primary)' };
    const pageLeadStyle = { margin: 0, fontSize: 12, lineHeight: '18px', color: 'var(--dsw-alias-label-secondary)' };
    const groupStyle = {
      display: 'flex',
      flexDirection: 'column',
      gap: 2,
      borderTop: '1px solid var(--dsw-alias-border-l1)',
      paddingTop: 10,
    };
    const groupTitleStyle = {
      margin: '2px 0 0',
      fontSize: 12,
      lineHeight: '18px',
      fontWeight: 600,
      color: 'var(--dsw-alias-label-secondary)',
    };

    function CardToggleRow() {
      const [enabled, setEnabled] = React.useState(() => settings.cards !== false);
      React.useEffect(() => subscribeSettings(() => setEnabled(settings.cards !== false)), []);
      const label = tr('On-screen cards');
      return h('div', { style: rowStyle, 'data-sound-alerts-setting': 'cards' },
        h('div', { style: labelColumnStyle },
          h('span', { style: titleStyle }, label),
          h('span', { style: descriptionStyle }, tr('Show a card in the corner when another Session needs you. Completion cards shrink to a pill after four seconds.')),
        ),
        h(SoundSwitch, {
          enabled,
          label,
          onToggle: () => updateSettings({ cards: settings.cards === false }),
        }));
    }

    function CardDetailRow() {
      const [detail, setDetail] = React.useState(() => settings.cardDetail);
      React.useEffect(() => subscribeSettings(() => setDetail(settings.cardDetail)), []);
      const label = tr('Card detail');
      const options = Object.freeze([
        Object.freeze({ value: 'minimal', key: 'Minimal' }),
        Object.freeze({ value: 'medium', key: 'Medium' }),
        Object.freeze({ value: 'detailed', key: 'Detailed' }),
      ]);
      return h('div', { style: rowStyle, 'data-sound-alerts-setting': 'card-detail' },
        h('div', { style: labelColumnStyle }, h('span', { style: titleStyle }, label)),
        h('select', {
          value: detail,
          'aria-label': label,
          style: selectStyle,
          onChange: (event) => {
            const value = CARD_DETAILS.includes(event.target.value) ? event.target.value : 'medium';
            updateSettings({ cardDetail: value });
          },
        }, options.map((option) => h('option', { key: option.value, value: option.value }, tr(option.key)))));
    }

    function CardStackRow() {
      const [stack, setStack] = React.useState(() => settings.cardStack);
      React.useEffect(() => subscribeSettings(() => setStack(settings.cardStack)), []);
      const label = tr('Several waiting Sessions');
      const options = Object.freeze([
        Object.freeze({ value: 'each', key: 'One card per Session' }),
        Object.freeze({ value: 'merged', key: 'One combined card' }),
        Object.freeze({ value: 'latest', key: 'Only the newest' }),
      ]);
      return h('div', { style: rowStyle, 'data-sound-alerts-setting': 'card-stack' },
        h('div', { style: labelColumnStyle }, h('span', { style: titleStyle }, label)),
        h('select', {
          value: stack,
          'aria-label': label,
          style: selectStyle,
          onChange: (event) => {
            const value = CARD_STACKS.includes(event.target.value) ? event.target.value : 'each';
            updateSettings({ cardStack: value });
          },
        }, options.map((option) => h('option', { key: option.value, value: option.value }, tr(option.key)))));
    }

    /**
     * The whole feature on one settings page: sound on the first group, cards on
     * the second. The two groups only share the preference store, so the two
     * halves stay decoupled.
     */
    function SettingsPage() {
      return h('div', { style: pageStyle, 'data-sound-alerts-page': '1' },
        h('h2', { style: pageTitleStyle }, tr('Sound alerts')),
        h('p', { style: pageLeadStyle }, tr('Chimes and cards for Sessions that need you.')),
        h('div', { style: groupStyle },
          h('h3', { style: groupTitleStyle }, tr('Sound')),
          h(MuteRow),
          CHIME_ROWS.map((row) => h(ChimeRow, { key: row.id, ...row })),
          h(DoneRow)),
        h('div', { style: groupStyle },
          h('h3', { style: groupTitleStyle }, tr('Cards')),
          h(CardToggleRow),
          h(CardDetailRow),
          h(CardStackRow)));
    }

    /* --------------------------------- apply -------------------------------- */

    function apply(ctx) {
      const locale = runtimeService(ctx, 'locale');
      if (locale && typeof locale.register === 'function') {
        ctx.effect(() => {
          const disposers = [];
          try {
            disposers.push(locale.register(LOCALE_NS, 'en', EN));
          } catch {
            /* dictionary already owned: keep the key fallback */
          }
          try {
            disposers.push(locale.register(LOCALE_NS, 'zh', ZH));
          } catch {
            /* same as above */
          }
          return () => {
            for (const dispose of disposers) {
              try {
                dispose?.();
              } catch {
                /* already removed */
              }
            }
          };
        }, 'sound-alerts: locale dictionaries');
      }
      if (locale && typeof locale.bind === 'function') {
        try {
          boundTranslate = locale.bind(LOCALE_NS);
        } catch {
          boundTranslate = null;
        }
      }

      ctx.effect(() => {
        const styles = runtimeService(ctx, 'styles');
        if (typeof styles?.insert === 'function') {
          try {
            return styles.insert(COUNTDOWN_CSS);
          } catch {
            /* fall through to a plain style tag */
          }
        }
        if (typeof document === 'undefined' || !document.head) return () => {};
        const el = document.createElement('style');
        el.setAttribute('data-sound-alerts-styles', 'countdown');
        el.textContent = COUNTDOWN_CSS;
        document.head.appendChild(el);
        return () => el.remove();
      }, 'sound-alerts: countdown styles');

      settings = readSettings();
      ctx.effect(() => primeAudioOnGesture(), 'sound-alerts: audio unlock');
      ctx.effect(() => startStatusEngine(ctx), 'sound-alerts: session status listener');

      const workspace = runtimeService(ctx, 'uiWorkspace');
      const openSession = (sessionId) => {
        try {
          cardStore?.dismissSession(sessionId);
        } catch (error) {
          console.warn('[sound-alerts] could not dismiss the card', error);
        }
        try {
          workspace?.openSession?.(sessionId);
        } catch (error) {
          console.warn('[sound-alerts] could not open the session', error);
        }
      };

      /*
       * The card engine is a separate module from the chime engine: it owns its
       * store, its timer and its snapshot diff, reads the chime settings but
       * never writes them, and every failure is contained so that it cannot
       * break the sound.
       */
      ctx.effect(() => {
        const store = createCardStore({});
        cardStore = store;
        const dispose = startCardEngine(ctx, store);
        return () => {
          try {
            dispose?.();
          } catch {
            /* already disposed */
          }
          try {
            store.dispose();
          } catch {
            /* already disposed */
          }
          if (cardStore === store) cardStore = null;
        };
      }, 'sound-alerts: on-screen card engine');

      const slots = ctx.slots;
      if (slots && typeof slots.inject === 'function' && typeof slots.register === 'function') {
        ctx.effect(() => slots.inject('conversation.session.header.utilities', () => slots.register({
          name: 'conversation.session.header.utilities',
          id: TOGGLE_ID,
          order: 30,
          label: () => tr('Sound alerts'),
        }, SoundToggle)), 'sound-alerts: header toggle');
        ctx.effect(() => slots.inject('shell.overlay', () => slots.register({
          name: 'shell.overlay',
          id: 'sound-alerts-cards',
          order: 40,
        }, () => (cardStore
          ? h(CardHost, {
            store: cardStore,
            openSession,
            onAnswer: (card, decision) => answerApproval(ctx, cardStore, card, decision),
          })
          : null))), 'sound-alerts: card layer');
        ctx.effect(() => slots.inject('conversation.session.panel.section', () => slots.register({
          name: 'conversation.session.panel.section',
          id: 'session-alerts',
          order: 100,
          label: () => tr('Session alerts'),
        }, (ownerProps) => (cardStore
          ? h(AlertsSection, {
            store: cardStore,
            openSession,
            dismissOverlay: ownerProps?.dismissOverlay,
            onAnswer: (card, decision) => answerApproval(ctx, cardStore, card, decision),
          })
          : null))), 'sound-alerts: session panel section');
        ctx.effect(() => slots.inject('settings.section', () => slots.register({
          name: 'settings.section',
          id: 'sound-alerts',
          order: 22,
          label: () => tr('Sound alerts'),
        }, SettingsPage)), 'sound-alerts: settings page');
      }
    }

    if (globalThis.__DSH_SOUND_ALERTS_TEST__) {
      globalThis.__dshSoundAlertsTest = {
        alerts: recentAlerts,
        settings: () => ({ ...settings }),
        setMuted: (muted) => updateSettings({ muted: muted === true }),
        setDoneMode: (mode) => updateSettings({ doneMode: mode === 'always' ? 'always' : 'away' }),
        setChime: (kind, preset) => updateSettings({ chimes: { [kind]: preset } }),
        chimes: () => ({ ...settings.chimes }),
        setVolume: (kind, value) => updateSettings({ volumes: { [kind]: clampVolume(Number(value), DEFAULT_VOLUMES[kind]) } }),
        volumes: () => ({ ...settings.volumes }),
        previewAt: (preset, volume) => previewChime(preset, volume),
        clampVolume,
        chimeIds: () => [...CHIME_IDS],
        preview: (preset) => previewChime(preset),
        resetGuard: () => lastPlayed.clear(),
        play: (kind, sessionId) => playAlert(kind, sessionId),
        playConfirm: () => playConfirm(),
        collectAlerts,
        setPanelShown: (shown) => {
          panelSectionsMounted = shown ? 1 : 0;
          notifyPanelShown();
        },
        setCards: (cards) => updateSettings({ cards: cards !== false }),
        setCardDetail: (detail) => updateSettings({ cardDetail: detail }),
        setCardStack: (stack) => updateSettings({ cardStack: stack }),
        cards: () => (cardStore ? cardStore.getSnapshot() : []),
        clearCards: () => cardStore?.clear(),
        createCardStore,
        collectCards,
        mainSessionIdOf,
        pendingLines,
        cardHint,
        startCardEngine,
        renderCard: (card, detail = 'medium', expanded = false) => h(AlertCard, {
          card,
          detail,
          expanded,
          onToggleExpand: () => {},
          onOpen: () => {},
          onDismiss: () => {},
        }),
      };
    }

    return {
      inject: ['slots', 'locale', 'uiSession', 'sessions', 'uiWorkspace'],
      apply,
    };
  },
});
