/**
 * Behavioural tests for the sound-alerts client half, run under Node with a
 * fake React, a fake AudioContext and a fake Cordis context. The module's
 * browser entry (`window.__ModuleLoader__.load`) is captured instead of being
 * executed by the real loader.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

/* ---------------------------- browser substitutes --------------------------- */

class FakeParam {
  constructor(value = 0) {
    this.value = value;
    this.ramps = [];
  }
  setValueAtTime(value) {
    this.value = value;
    return this;
  }
  exponentialRampToValueAtTime(value) {
    this.value = value;
    this.ramps.push(value);
    return this;
  }
  linearRampToValueAtTime() {
    return this;
  }
}

class FakeNode {
  constructor() {
    this.gain = new FakeParam(1);
    this.connected = [];
  }
  connect(target) {
    this.connected.push(target);
    return target;
  }
  disconnect() {
    this.connected.length = 0;
  }
}

class FakeOscillator extends FakeNode {
  constructor(registry) {
    super();
    this.registry = registry;
    this.frequency = new FakeParam();
    this.type = 'sine';
    this.startedAt = null;
    this.stoppedAt = null;
  }
  start(at) {
    this.startedAt = at;
    this.registry.started.push({ freq: this.frequency.value, type: this.type, at });
  }
  stop(at) {
    this.stoppedAt = at;
  }
}

class FakeAudioContext {
  static instances = 0;
  static started = [];
  static gains = [];

  constructor() {
    FakeAudioContext.instances += 1;
    this.state = 'running';
    this.currentTime = 10;
    this.destination = new FakeNode();
    this.started = [];
    FakeAudioContext.lastStarted = this.started;
  }
  createGain() {
    const node = new FakeNode();
    FakeAudioContext.gains.push(node);
    return node;
  }
  createOscillator() {
    return new FakeOscillator(this);
  }
  resume() {
    this.state = 'running';
    return Promise.resolve();
  }
}

globalThis.window = { __ModuleLoader__: { load(definition) { globalThis.__capturedModule = definition; } } };
globalThis.__DSH_SOUND_ALERTS_TEST__ = true;
globalThis.AudioContext = FakeAudioContext;

await import('../client.js');

const definition = globalThis.__capturedModule;
assert.ok(definition, 'the client module registers itself through __ModuleLoader__');
assert.equal(definition.id, '@octagon-teams/dsh-octagon-alerts');

/* The fake React keeps element trees so the toggle can be asserted on. */
const fakeReact = {
  createElement(type, props, ...children) {
    return { type, props: props ?? {}, children };
  },
  useState(initial) {
    return [typeof initial === 'function' ? initial() : initial, () => {}];
  },
  useEffect() {},
};

const plugin = definition.factory((name) => (name === 'react' ? fakeReact : undefined));
const hook = globalThis.__dshSoundAlertsTest;
assert.ok(hook, 'the test hook is exposed only under the test flag');
assert.deepEqual(
  [...plugin.inject].sort(),
  ['locale', 'sessions', 'slots', 'uiSession', 'uiWorkspace'],
  'the client half declares only services every supported DSH release has; the status table is read through ctx.get',
);

/* -------------------------------- harness ---------------------------------- */

function makeHarness({ legacyGet = false, splitStatus = false, statusMisses = 0 } = {}) {
  const listeners = new Set();
  let snapshot = new Map();
  const byId = {};
  const registered = [];
  const opened = [];
  const statusObservable = {
    getSnapshot: () => snapshot,
    subscribe(fn) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
  };
  const uiSession = { sessionStatus: statusObservable };
  // The real locale service resolves registered dictionaries at call time, so
  // the harness does too; otherwise an assertion could compare a key with itself
  // and a missing translation would still pass.
  const dictionaries = new Map();
  let activeLocale = 'en';
  const services = {
    locale: {
      register: (namespace, locale, dictionary) => {
        if (typeof locale === 'object' && dictionary === undefined) {
          for (const [code, dict] of Object.entries(locale)) {
            dictionaries.set(code, { ...(dictionaries.get(code) ?? {}), ...dict });
          }
          return () => {};
        }
        dictionaries.set(locale, { ...(dictionaries.get(locale) ?? {}), ...dictionary });
        return () => {};
      },
      bind: () => (key, params) => {
        const template = dictionaries.get(activeLocale)?.[key] ?? key;
        if (!params) return template;
        return template.replace(/\{(\w+)\}/g, (match, name) => (name in params ? String(params[name]) : match));
      },
    },
    sessions: { list: { getSnapshot: () => ({ ids: Object.keys(byId), byId, phase: 'ready' }) } },
    uiWorkspace: { openSession: (sessionId) => opened.push(sessionId) },
    uiSession,
  };
  // The 0.2.3 runtime guards `uiSession.sessionStatus` behind its own inject, so a
  // split-status harness fails loudly if the plugin reaches for the property.
  if (splitStatus) {
    Object.defineProperty(uiSession, 'sessionStatus', {
      get() {
        throw new Error('cannot get property "uiSession.sessionStatus" without inject');
      },
    });
  }
  const split = splitStatus ? { 'uiSession.sessionStatus': statusObservable } : {};
  let misses = statusMisses;
  if (misses > 0) {
    Object.defineProperty(uiSession, 'sessionStatus', {
      get() {
        if (misses > 0) {
          misses -= 1;
          throw new Error('service not registered yet');
        }
        return statusObservable;
      },
    });
  }
  const effects = [];
  const ctx = {
    ...(legacyGet ? { get: (name) => ({ ...services, ...split })[name] } : services),
    ...(splitStatus ? { get: (name) => split[name] } : {}),
    effect(fn) {
      const dispose = fn();
      effects.push(dispose);
      return dispose;
    },
    on: () => () => {},
    slots: {
      inject: (_name, register) => register(),
      register(entry, component) {
        registered.push({ entry, component });
        return () => {};
      },
    },
  };
  return {
    ctx,
    registered,
    opened,
    setLocale(locale) {
      activeLocale = locale;
    },
    setById(id, summary) {
      byId[id] = summary;
    },
    publish(next) {
      snapshot = next;
      for (const fn of [...listeners]) fn();
    },
    get listening() {
      return listeners.size > 0;
    },
    dispose() {
      for (const dispose of effects.splice(0)) {
        try {
          dispose?.();
        } catch {
          /* ignore */
        }
      }
    },
  };
}

function status(patch = {}) {
  return { running: false, pendingInteraction: undefined, completionUnread: false, ...patch };
}

function startedCount() {
  return FakeAudioContext.lastStarted?.length ?? 0;
}

/** Every envelope ramp target scheduled by `schedule` (boundaries, peaks and all). */
function schedulePeaks(schedule) {
  FakeAudioContext.gains.length = 0;
  schedule();
  return FakeAudioContext.gains.flatMap((node) => node.gain.ramps ?? []);
}

/** Loudest envelope peak scheduled by `schedule`, i.e. the chime level times its volume. */
function loudestPeak(schedule) {
  const peaks = schedulePeaks(schedule).filter((value) => value > 0.0002);
  return peaks.length === 0 ? 0 : Math.max(...peaks);
}

function applyFresh() {
  const harness = makeHarness();
  hook.resetGuard();
  plugin.apply(harness.ctx);
  return harness;
}

/* ------------------------------ tree helpers ------------------------------- */

/** Render every function component in a fake element tree, once (arrays flattened). */
function expand(node) {
  if (Array.isArray(node)) return node.map(expand).flat();
  if (!node || typeof node !== 'object') return node;
  if (typeof node.type === 'function') return expand(node.type(node.props ?? {}));
  return { ...node, children: (node.children ?? []).flatMap(expand) };
}

/** Depth-first search for the first node whose props carry `attr` (optionally `= value`). */
function findNode(node, attr, value) {
  if (!node || typeof node !== 'object') return null;
  if (node.props && Object.prototype.hasOwnProperty.call(node.props, attr)) {
    if (value === undefined || node.props[attr] === value) return node;
  }
  for (const child of node.children ?? []) {
    const found = findNode(child, attr, value);
    if (found) return found;
  }
  return null;
}

function findAll(node, attr, value) {
  const found = [];
  const visit = (current) => {
    if (!current || typeof current !== 'object') return;
    if (current.props && Object.prototype.hasOwnProperty.call(current.props, attr)) {
      if (value === undefined || current.props[attr] === value) found.push(current);
    }
    for (const child of current.children ?? []) visit(child);
  };
  visit(node);
  return found;
}

/** Apply the plugin and render its settings page. */
function renderPage() {
  const harness = applyFresh();
  const entry = harness.registered.find((item) => item.entry.id === 'sound-alerts');
  assert.ok(entry, 'the settings page is registered');
  assert.equal(entry.entry.name, 'settings.section');
  return { harness, entry, tree: expand(entry.component({ close() {} })) };
}

/** Apply the plugin and render its Session panel section. */
function renderSection(harness) {
  const entry = harness.registered.find((item) => item.entry.name === 'conversation.session.panel.section');
  assert.ok(entry, 'the panel section is registered');
  return entry.component({ presentation: 'docked', dismissOverlay: () => {} });
}

/** Apply the plugin and render its card layer. */
function renderCards(harness) {
  const entry = harness.registered.find((item) => item.entry.id === 'sound-alerts-cards');
  assert.ok(entry, 'the card layer is registered');
  assert.equal(entry.entry.name, 'shell.overlay');
  return entry.component({});
}

/* ---------------------------------- tests ---------------------------------- */

test('also resolves services on a client runtime that only offers ctx.get', () => {
  const harness = makeHarness({ legacyGet: true });
  hook.resetGuard();
  plugin.apply(harness.ctx);
  assert.equal(harness.listening, true, 'the older lookup path still reaches uiSession.sessionStatus');
  const before = startedCount();
  harness.publish(new Map([['s1', status({ pendingInteraction: { kind: 'approval', key: 'approval:1' } })]]));
  assert.ok(startedCount() > before, 'the approval chime scheduled its oscillators');
  harness.dispose();
});

test('reads the split status service through ctx.get on a 0.2.3 runtime', () => {
  const harness = makeHarness({ splitStatus: true });
  hook.resetGuard();
  // The guarded property throws if the plugin reaches for it without inject.
  assert.throws(() => harness.ctx.uiSession.sessionStatus);
  plugin.apply(harness.ctx);
  assert.equal(harness.listening, true, 'the engine subscribes through ctx.get');
  const before = startedCount();
  harness.publish(
    new Map([
      [
        's1',
        status({ pendingInteraction: { kind: 'question', key: 'question:1', questions: [{ id: 'q1', question: 'Pick one' }] } }),
      ],
    ]),
  );
  assert.ok(startedCount() > before, 'the question chime still plays on the split runtime');
  harness.dispose();
});

test('keeps looking when the status service lands after the plugin', async () => {
  const harness = makeHarness({ statusMisses: 2, legacyGet: true });
  // Collapse the retry delay so the test does not sleep; the engine schedules it
  // with plain setTimeout, so a one-shot shim is enough.
  const realSetTimeout = globalThis.setTimeout;
  globalThis.setTimeout = (fn) => {
    fn();
    return 0;
  };
  try {
    hook.resetGuard();
    plugin.apply(harness.ctx);
  } finally {
    globalThis.setTimeout = realSetTimeout;
  }
  assert.equal(harness.listening, true, 'the engine attached once the service appeared');
  harness.dispose();
});

test('subscribes to session status and rings nothing for the baseline', () => {
  const harness = applyFresh();
  assert.equal(harness.listening, true, 'the engine subscribed to uiSession.sessionStatus');
  const before = startedCount();
  harness.publish(new Map([['s1', status({ running: true })]]));
  assert.equal(startedCount(), before, 'the first snapshot after subscribing is a baseline');
  harness.dispose();
});

test('an unanswered question rings the question voice once', () => {
  const harness = applyFresh();
  harness.publish(new Map([['s1', status({ running: true })]]));
  const before = startedCount();
  harness.publish(new Map([['s1', status({ running: true, pendingInteraction: { kind: 'question', key: 'q1', sessionId: 's1' } })]]));
  assert.ok(startedCount() > before, 'the question chime scheduled oscillators');
  assert.deepEqual(hook.alerts.at(-1)?.kind, 'question');

  const afterFirst = startedCount();
  hook.resetGuard();
  harness.publish(new Map([
    ['s1', status({ running: true, pendingInteraction: { kind: 'question', key: 'q1', sessionId: 's1' } })],
    ['s2', status()],
  ]));
  assert.equal(startedCount(), afterFirst, 'the same pending request does not ring again');
  harness.dispose();
});

test('a new approval request rings the approval voice', () => {
  const harness = applyFresh();
  harness.publish(new Map([['s1', status({ running: true, pendingInteraction: { kind: 'question', key: 'q1', sessionId: 's1' } })]]));
  const before = startedCount();
  harness.publish(new Map([['s1', status({ running: true, pendingInteraction: { kind: 'approval', key: 'approval:7', sessionId: 's1' } })]]));
  assert.ok(startedCount() > before);
  assert.equal(hook.alerts.at(-1)?.kind, 'approval');
  harness.dispose();
});

test('a turn that stops running rings the completion voice', () => {
  const harness = applyFresh();
  harness.publish(new Map([['s1', status({ running: true })]]));
  const before = startedCount();
  harness.publish(new Map([['s1', status({ running: false })]]));
  assert.ok(startedCount() > before);
  assert.equal(hook.alerts.at(-1)?.kind, 'done');
  harness.dispose();
});

test('a completion the user is watching stays silent', () => {
  const harness = applyFresh();
  globalThis.document = { hidden: false, hasFocus: () => true };
  try {
    harness.publish(new Map([['s1', status({ running: true })]]));
    const before = startedCount();
    harness.publish(new Map([['s1', status({ running: false })]]));
    assert.equal(startedCount(), before, 'no chime while the Session is in front of the user');

    harness.publish(new Map([['s1', status({ running: true })]]));
    const beforeHidden = startedCount();
    globalThis.document.hidden = true;
    harness.publish(new Map([['s1', status({ running: false })]]));
    assert.ok(startedCount() > beforeHidden, 'a hidden page rings');
  } finally {
    delete globalThis.document;
  }
  harness.dispose();
});

test('a completion in another Session rings even when the window is focused', () => {
  const harness = applyFresh();
  globalThis.document = { hidden: false, hasFocus: () => true };
  try {
    harness.publish(new Map([['s1', status({ running: true })]]));
    const before = startedCount();
    harness.publish(new Map([['s1', status({ running: false, completionUnread: true })]]));
    assert.ok(startedCount() > before, 'completionUnread marks a stop outside the main view');
  } finally {
    delete globalThis.document;
  }
  harness.dispose();
});

test('the completion preference "every turn" rings even while the user watches', () => {
  const harness = applyFresh();
  hook.setDoneMode('always');
  globalThis.document = { hidden: false, hasFocus: () => true };
  try {
    harness.publish(new Map([['s1', status({ running: true })]]));
    const before = startedCount();
    harness.publish(new Map([['s1', status({ running: false })]]));
    assert.ok(startedCount() > before, 'the user asked for a chime on every finished turn');
  } finally {
    hook.setDoneMode('away');
    delete globalThis.document;
  }
  harness.dispose();
});

test('the same voice is not repeated inside the guard window', () => {
  const harness = applyFresh();
  harness.publish(new Map([['s1', status({ running: false })]]));
  harness.publish(new Map([['s1', status({ running: true })]]));
  harness.publish(new Map([['s1', status({ running: false })]]));
  const afterFirstDone = startedCount();
  harness.publish(new Map([['s1', status({ running: true })]]));
  harness.publish(new Map([['s1', status({ running: false })]]));
  assert.equal(startedCount(), afterFirstDone, 'a second completion within the guard window stays silent');
  harness.dispose();
});

test('the guard is per Session, so a second Session still rings', () => {
  const harness = applyFresh();
  harness.publish(new Map([['s1', status({ running: true })], ['s2', status({ running: true })]]));
  const before = startedCount();
  harness.publish(new Map([['s1', status({ running: false })], ['s2', status({ running: true })]]));
  assert.ok(startedCount() > before);
  const afterFirst = startedCount();
  harness.publish(new Map([['s1', status({ running: false })], ['s2', status({ running: false })]]));
  assert.ok(startedCount() > afterFirst, 'another Session finishing right after still rings');
  harness.dispose();
});

test('a muted plugin tracks state without scheduling audio', () => {
  const harness = applyFresh();
  hook.setMuted(true);
  harness.publish(new Map([['s1', status({ running: true })]]));
  const before = startedCount();
  harness.publish(new Map([['s1', status({ running: false })]]));
  assert.equal(startedCount(), before);
  hook.setMuted(false);
  hook.resetGuard();
  const afterUnmute = startedCount();
  harness.publish(new Map([['s1', status({ running: true })]]));
  harness.publish(new Map([['s1', status({ running: false })]]));
  assert.ok(startedCount() > afterUnmute, 'unmuting resumes the chimes');
  harness.dispose();
});

test('subagent sessions stay silent', () => {
  const harness = applyFresh();
  harness.setById('s1', { id: 's1', origin: 'subagent', running: true });
  harness.publish(new Map([['s1', status({ running: true })]]));
  const before = startedCount();
  harness.publish(new Map([['s1', status({ running: false })]]));
  assert.equal(startedCount(), before, 'a subagent turn ending is not a task completion');

  harness.publish(new Map([['s1', status({ running: true, pendingInteraction: { kind: 'question', key: 'sq1', sessionId: 's1' } })]]));
  assert.equal(startedCount(), before, 'a subagent question is not the user being asked');
  harness.dispose();
});

test('disposing the plugin detaches the listener', () => {
  const harness = applyFresh();
  harness.publish(new Map([['s1', status({ running: false })]]));
  harness.dispose();
  assert.equal(harness.listening, false);
  const before = startedCount();
  harness.publish(new Map([['s1', status({ running: true })]]));
  harness.publish(new Map([['s1', status({ running: false })]]));
  assert.equal(startedCount(), before, 'a torn-down engine is inert');
});

test('requiring approval, question and completion use three different note sets', () => {
  const frequencies = {};
  for (const kind of ['approval', 'question', 'done']) {
    const harness = applyFresh();
    hook.resetGuard();
    const before = startedCount();
    hook.play(kind, `voice-${kind}`);
    frequencies[kind] = (FakeAudioContext.lastStarted ?? []).slice(before).map((entry) => Math.round(entry.freq * 100) / 100);
    assert.ok(frequencies[kind].length > 0, `${kind} scheduled notes`);
    harness.dispose();
  }
  assert.notDeepEqual(frequencies.approval, frequencies.question);
  assert.notDeepEqual(frequencies.question, frequencies.done);
  assert.notDeepEqual(frequencies.approval, frequencies.done);
  assert.ok(
    frequencies.approval.every((freq) => Math.abs(freq / 659.25 - Math.round(freq / 659.25)) < 0.01),
    'approval is a flat knock (overtones stay at multiples of 659.25Hz), not a rising figure',
  );
});

test('the header toggle exposes switch semantics and unmutes with feedback', () => {
  const harness = applyFresh();
  const entry = harness.registered.find((item) => item.entry.id === 'sound-alerts-toggle');
  assert.ok(entry, 'the toggle registered into conversation.session.header.utilities');
  assert.equal(entry.entry.order, 30);
  hook.setMuted(false);
  const button = entry.component();
  assert.equal(button.type, 'button');
  assert.equal(button.props.role, 'switch');
  assert.equal(button.props['aria-checked'], 'true');
  assert.equal(button.props['aria-label'], 'Sound alerts');
  assert.equal(button.props.title, 'Mute sound alerts for all sessions');
  assert.equal(button.props['data-sound-alerts-toggle'], 'on');
  assert.equal(button.props.style.flex, 'none');
  assert.equal(button.props.style.color, 'var(--dsw-alias-label-secondary)');

  hook.setMuted(true);
  const mutedButton = entry.component();
  assert.equal(mutedButton.props['aria-checked'], 'false');
  assert.equal(mutedButton.props['data-sound-alerts-toggle'], 'off');
  assert.equal(mutedButton.props.title, 'Unmute sound alerts for all sessions');
  assert.equal(mutedButton.props.style.color, 'var(--dsw-alias-label-secondary)', 'the mute state is not dimmed');

  hook.resetGuard();
  const before = startedCount();
  mutedButton.props.onClick();
  assert.equal(hook.settings().muted, false, 'clicking the muted toggle unmutes');
  assert.ok(startedCount() > before, 'unmuting plays a confirmation note');
  harness.dispose();
});

test('the settings page groups the sound rows and the card rows', () => {
  const { harness, tree } = renderPage();
  assert.equal(tree.props['data-sound-alerts-page'], '1', 'the page owns its root element');
  const setting = (id) => findNode(tree, 'data-sound-alerts-setting', id);
  for (const id of ['mute', 'choice', 'approval', 'completion-chime', 'done', 'cards', 'card-detail', 'card-stack']) {
    assert.ok(setting(id), `the ${id} row is on the page`);
  }
  assert.equal(findNode(tree, 'settings.general.item'), null, 'the rows left the crowded General page');

  hook.setMuted(false);
  hook.setDoneMode('away');
  const mute = setting('mute');
  const [labelColumn, switchNode] = mute.children;
  assert.equal(labelColumn.children[0].children[0], 'Sound alerts');
  assert.equal(labelColumn.children[1].children[0], 'Choose which chime plays for a choice, an approval, or a finished turn.');
  assert.equal(labelColumn.children[2].children[0], 'Preview still plays while alerts are muted.');
  assert.equal(switchNode.props.role, 'switch');
  assert.equal(switchNode.props['aria-checked'], 'true');
  switchNode.props.onClick();
  assert.equal(hook.settings().muted, true, 'the settings switch mutes');

  const done = setting('done');
  assert.equal(
    done.children[0].children[0].children[0],
    'When completion chimes',
    'the timing row is not confused with the completion chime picker',
  );
  const select = done.children[1];
  assert.equal(select.type, 'select');
  assert.equal(select.props.value, 'away');
  assert.deepEqual(
    select.children.map((option) => [option.props.value, option.children[0]]),
    [
      ['away', 'Only when I am elsewhere'],
      ['always', 'Every turn'],
    ],
  );
  select.props.onChange({ target: { value: 'always' } });
  assert.equal(hook.settings().doneMode, 'always', 'the settings select writes the completion preference');

  const cards = setting('cards');
  const cardsSwitch = cards.children[1];
  assert.equal(cardsSwitch.props.role, 'switch');
  assert.equal(cardsSwitch.props['aria-checked'], 'true', 'cards start on');
  cardsSwitch.props.onClick();
  assert.equal(hook.settings().cards, false, 'the switch hides the cards');
  cardsSwitch.props.onClick();
  assert.equal(hook.settings().cards, true);
  hook.setMuted(false);
  hook.setDoneMode('away');
  harness.dispose();
});

/* ------------------------------ chime presets ------------------------------ */

test('every alert kind starts on its own default preset', () => {
  applyFresh().dispose();
  assert.deepEqual(hook.chimes(), { approval: 'knock', question: 'bell', done: 'soft' });
  assert.deepEqual(hook.chimeIds(), ['knock', 'bell', 'soft', 'arpeggio', 'drop', 'deep', 'marimba', 'pulse']);
});

test('the preset picked for a kind is the one that rings', () => {
  const harness = applyFresh();
  hook.setChime('question', 'arpeggio');
  hook.resetGuard();
  const before = startedCount();
  hook.play('question', 'picked');
  const frequencies = (FakeAudioContext.lastStarted ?? []).slice(before).map((entry) => Math.round(entry.freq * 100) / 100);
  assert.ok(frequencies.includes(523.25), 'the arpeggio starts on C5 instead of the bell figure');
  assert.ok(frequencies.includes(1046.5), 'the arpeggio still climbs to C6');
  hook.setChime('question', 'bell');
  harness.dispose();
});

test('an unknown or missing preset falls back to the kind default', () => {
  const harness = applyFresh();
  hook.setChime('approval', 'nope');
  assert.equal(hook.chimes().approval, 'knock', 'an unknown preset id is stored as the default');
  hook.setChime('done', 'marimba');
  assert.equal(hook.chimes().done, 'marimba', 'a valid preset is kept');
  hook.setChime('done', 'soft');
  harness.dispose();
});

test('picking a preset for one kind leaves the other kinds alone', () => {
  const harness = applyFresh();
  hook.setChime('done', 'pulse');
  assert.deepEqual(hook.chimes(), { approval: 'knock', question: 'bell', done: 'pulse' });
  hook.setChime('done', 'soft');
  harness.dispose();
});

test('an older stored setting without chimes upgrades to the default presets', () => {
  globalThis.localStorage = {
    getItem: () => JSON.stringify({ muted: true, doneMode: 'always' }),
    setItem() {},
  };
  try {
    const legacy = makeHarness();
    plugin.apply(legacy.ctx);
    assert.deepEqual(hook.chimes(), { approval: 'knock', question: 'bell', done: 'soft' }, 'missing presets fall back to the defaults');
    assert.equal(hook.settings().muted, true, 'the existing mute preference survives');
    assert.equal(hook.settings().doneMode, 'always', 'the existing timing preference survives');
    assert.deepEqual(hook.volumes(), { approval: 1, question: 1, done: 1 }, 'missing volumes upgrade to full volume');
    legacy.dispose();

    globalThis.localStorage = {
      getItem: () => JSON.stringify({ muted: false, doneMode: 'away', chimes: { question: 'marimba', approval: 'bogus' } }),
      setItem() {},
    };
    const damaged = makeHarness();
    plugin.apply(damaged.ctx);
    assert.deepEqual(
      hook.chimes(),
      { approval: 'knock', question: 'marimba', done: 'soft' },
      'a valid stored preset is kept and an unknown one is replaced by the default',
    );
    damaged.dispose();
  } finally {
    delete globalThis.localStorage;
    hook.setMuted(false);
    hook.setDoneMode('away');
  }
});

test('three kinds can ring three different presets at the same time', () => {
  const harness = applyFresh();
  hook.setChime('question', 'arpeggio');
  hook.setChime('approval', 'deep');
  hook.setChime('done', 'bell');
  hook.resetGuard();
  const picked = {};
  for (const kind of ['question', 'approval', 'done']) {
    const before = startedCount();
    hook.play(kind, `multi-${kind}`);
    picked[kind] = (FakeAudioContext.lastStarted ?? []).slice(before).map((entry) => Math.round(entry.freq * 100) / 100);
  }
  assert.ok(picked.question.every((freq) => freq >= 523.25), 'the arpeggio never drops below its first note');
  assert.ok(picked.question.includes(523.25) && picked.question.includes(1046.5));
  assert.notDeepEqual(picked.question, picked.approval);
  assert.notDeepEqual(picked.approval, picked.done);
  assert.ok(picked.approval.includes(220) && picked.approval.includes(277.18), 'deep stays in the low register');
  assert.ok(picked.done.includes(783.99) && picked.done.includes(1046.5), 'the completion now rings the bell figure');
  hook.setChime('question', 'bell');
  hook.setChime('approval', 'knock');
  hook.setChime('done', 'soft');
  harness.dispose();
});

test('the preview button rings the chosen preset even while muted', () => {
  const harness = applyFresh();
  hook.setMuted(true);
  hook.setChime('question', 'drop');
  const before = startedCount();
  assert.equal(hook.preview('drop'), true);
  assert.ok(startedCount() > before, 'a preview is an explicit request and ignores mute');
  const afterDrop = startedCount();
  assert.equal(hook.preview('nope'), false, 'an unknown preset previews nothing');
  assert.equal(startedCount(), afterDrop);
  hook.setMuted(false);
  hook.setChime('question', 'bell');
  harness.dispose();
});

test('the chime rows list every preset, write the choice, and preview the current one', () => {
  const { harness, tree } = renderPage();
  const node = findNode(tree, 'data-sound-alerts-setting', 'approval');
  assert.ok(node, 'the approval chime row is on the page');
  const [labelColumn, controls] = node.children;
  assert.equal(labelColumn.children[0].children[0], 'Approval chime');
  assert.equal(labelColumn.children[1].children[0], 'When a Session asks for permission to run a tool.');
  const [select, volumeGroup, preview] = controls.children;
  assert.equal(select.type, 'select');
  assert.equal(select.props.value, 'knock');
  const [volumeCaption, volumeSlider, volumeValue] = volumeGroup.children;
  assert.equal(volumeCaption.type, 'label', 'the caption is a real label');
  assert.equal(volumeCaption.children[0], 'Volume');
  assert.equal(volumeCaption.props.htmlFor, 'sound-alerts-volume-approval', 'the label targets the slider');
  assert.equal(volumeSlider.type, 'input');
  assert.equal(volumeSlider.props.type, 'range');
  assert.equal(volumeSlider.props.min, 0);
  assert.equal(volumeSlider.props.max, 200, 'the slider keeps a 200% top for the loudest rooms');
  assert.equal(volumeSlider.props.step, 5);
  assert.equal(volumeSlider.props.value, 100);
  assert.equal(volumeSlider.props['aria-label'], 'Volume: Approval chime');
  assert.equal(volumeSlider.props['aria-valuetext'], '100%');
  assert.equal(volumeSlider.props.id, 'sound-alerts-volume-approval');
  assert.match(volumeSlider.props.title, /100% is the default level/, 'the slider explains the scale');
  assert.equal(volumeValue.children[0], '100%');
  const options = select.children.flat();
  assert.deepEqual(
    options.map((option) => option.props.value),
    hook.chimeIds(),
    'every preset is offered in the picker',
  );
  assert.equal(options[0].children[0], 'Knock', 'preset names are localized keys, not ids');
  select.props.onChange({ target: { value: 'marimba' } });
  assert.equal(hook.chimes().approval, 'marimba', 'the picker writes the per-kind choice');
  assert.equal(preview.props['aria-label'], 'Preview: Approval chime');
  hook.resetGuard();
  const before = startedCount();
  preview.props.onClick();
  assert.ok(startedCount() > before, 'the preview button plays the selected preset');
  select.props.onChange({ target: { value: 'knock' } });
  assert.equal(hook.chimes().approval, 'knock', 'the picker can go back to the default preset');
  volumeSlider.props.onChange({ target: { value: '50' } });
  assert.equal(hook.volumes().approval, 0.5, 'the slider writes the per-kind volume');
  hook.resetGuard();
  const halfPeak = loudestPeak(() => preview.props.onClick());
  assert.ok(Math.abs(halfPeak - 0.75) < 1e-9, `the preview honours the row volume (got ${halfPeak})`);
  hook.resetGuard();
  hook.setChime('approval', 'knock');
  hook.setVolume('approval', 1);
  harness.dispose();
});

test('every alert kind starts at full volume', () => {
  applyFresh().dispose();
  assert.deepEqual(hook.volumes(), { approval: 1, question: 1, done: 1 });
});

test('lowering one kind scales its envelope and leaves the others alone', () => {
  const harness = applyFresh();
  hook.setChime('question', 'bell');
  hook.resetGuard();
  const full = loudestPeak(() => hook.play('question', 'volume-full'));
  hook.setVolume('question', 0.5);
  hook.resetGuard();
  const half = loudestPeak(() => hook.play('question', 'volume-half'));
  assert.ok(Math.abs(full - 1.56) < 1e-9, `100% triples the raw preset envelope (got ${full})`);
  assert.ok(Math.abs(half - 0.78) < 1e-9, `half volume halves the envelope peak (got ${half})`);
  assert.equal(hook.volumes().approval, 1, 'the approval volume is untouched');
  hook.setVolume('question', 1);
  harness.dispose();
});

test('200% doubles the default level, which is already 1.5x the preset envelope', () => {
  const harness = applyFresh();
  hook.resetGuard();
  const full = loudestPeak(() => hook.play('done', 'volume-max-full'));
  assert.ok(Math.abs(full - 0.58 * 3) < 1e-9, `100% is three times the raw soft envelope (got ${full})`);
  hook.setVolume('done', 2);
  hook.resetGuard();
  const boosted = loudestPeak(() => hook.play('done', 'volume-max-200'));
  assert.ok(Math.abs(boosted - full * 2) < 1e-9, `200% doubles that again (got ${boosted} vs ${full})`);
  hook.setVolume('done', 1);
  harness.dispose();
});

test('volume zero still counts the alert but schedules silence', () => {
  const harness = applyFresh();
  hook.setVolume('approval', 0);
  hook.resetGuard();
  let played = null;
  const peaks = schedulePeaks(() => {
    played = hook.play('approval', 'volume-silent');
  });
  assert.equal(played, true, 'the alert is still delivered so the status diff stays observable');
  assert.ok(peaks.length > 0, 'notes are still scheduled');
  assert.ok(Math.max(...peaks) <= 0.0002, `every envelope stays inaudible (got ${Math.max(...peaks)})`);
  assert.equal(hook.alerts.at(-1)?.sessionId, 'volume-silent');
  hook.setVolume('approval', 1);
  harness.dispose();
});

test('volumes clamp to 0..200% and reject garbage', () => {
  const harness = applyFresh();
  hook.setVolume('done', 5);
  assert.equal(hook.volumes().done, 2, 'above the ceiling clamps to 200%');
  hook.setVolume('done', -3);
  assert.equal(hook.volumes().done, 0, 'below zero clamps to silence');
  hook.setVolume('done', 'loud');
  assert.equal(hook.volumes().done, 1, 'unreadable values fall back to full volume');
  hook.setVolume('done', '0.5');
  assert.equal(hook.volumes().done, 0.5, 'numeric strings are accepted');
  hook.setVolume('done', 1);
  harness.dispose();
});

test('a stored volume outside the range is clamped on load', () => {
  globalThis.localStorage = {
    getItem: () => JSON.stringify({ muted: false, doneMode: 'away', chimes: {}, volumes: { question: 5, approval: 0.4, done: 'x' } }),
    setItem() {},
  };
  try {
    const stored = makeHarness();
    plugin.apply(stored.ctx);
    assert.deepEqual(hook.volumes(), { approval: 0.4, question: 2, done: 1 }, 'valid values survive, out-of-range ones clamp');
    stored.dispose();
  } finally {
    delete globalThis.localStorage;
  }
});

test('a zero volume disables that row preview and explains why', () => {
  const { harness, entry } = renderPage();
  hook.setVolume('done', 0);
  const tree = expand(entry.component({ close() {} }));
  const node = findNode(tree, 'data-sound-alerts-setting', 'completion-chime');
  const [, , preview] = node.children[1].children;
  assert.equal(preview.props.disabled, true, 'a silent volume cannot be previewed');
  assert.equal(preview.props.title, 'Silent at 0% volume.');
  hook.setVolume('done', 1);
  harness.dispose();
});

/* ---------------------------------- cards ---------------------------------- */

function pendingApproval(patch = {}) {
  return status({
    running: true,
    pendingInteraction: {
      kind: 'approval',
      key: 'approval:1',
      toolName: 'bash',
      reason: 'Run the test suite',
      displayReason: 'Run the test suite',
      ...patch,
    },
  });
}

test('a card appears for a Session you are not looking at', () => {
  const harness = applyFresh();
  harness.setById('s1', { id: 's1', displayTitle: 'Fix the build', retainedBy: {} });
  harness.publish(new Map([['s1', pendingApproval()]]));
  const cards = hook.cards();
  assert.equal(cards.length, 1, 'one card for the one waiting Session');
  assert.equal(cards[0].kind, 'approval');
  assert.equal(cards[0].title, 'Fix the build', 'the card is titled with the Session title');
  assert.equal(cards[0].hint, 'Run the test suite', 'the reason is the hint');
  assert.equal(cards[0].phase, 'full');
  harness.dispose();
});

test('the cards follow the split status service', () => {
  /*
   * The 0.2.3 runtime keeps the status table in its own service and throws on
   * `uiSession.sessionStatus`. Reading the property once, at apply time, left
   * the card engine with no table at all: chimes kept ringing while not one
   * card ever appeared. This harness fails loudly if that read comes back.
   */
  const harness = makeHarness({ splitStatus: true });
  hook.resetGuard();
  plugin.apply(harness.ctx);
  harness.setById('s1', { id: 's1', displayTitle: 'Fix the build', retainedBy: {} });
  harness.publish(new Map([['s1', pendingApproval()]]));
  assert.equal(hook.cards().length, 1, 'the split service still feeds the cards');
  harness.dispose();
});

test('the Session in the main view never gets a card', () => {
  const harness = applyFresh();
  harness.setById('s1', { id: 's1', displayTitle: 'Here', retainedBy: { mainView: 1 } });
  harness.publish(new Map([['s1', pendingApproval()]]));
  assert.deepEqual(hook.cards(), [], 'the Session you are reading alerts by sound only');
  harness.dispose();
});

test('a question gets its own card and a subagent never does', () => {
  const harness = applyFresh();
  harness.setById('q1', { id: 'q1', displayTitle: 'Pick a plan', retainedBy: {} });
  harness.setById('sub1', { id: 'sub1', displayTitle: 'Helper', retainedBy: {}, origin: 'subagent' });
  harness.publish(new Map([
    ['q1', status({ running: true, pendingInteraction: { kind: 'question', key: 'question:1', questions: [{ id: 'a', question: 'Which plan?', options: [{ label: 'Keep it' }] }] } })],
    ['sub1', pendingApproval()],
  ]));
  const cards = hook.cards();
  assert.equal(cards.length, 1, 'the subagent stays silent');
  assert.equal(cards[0].kind, 'question');
  assert.equal(cards[0].hint, 'Which plan?', 'the question itself titles the card');
  assert.deepEqual(cards[0].lines, ['Which plan?'], 'the card names the question and never echoes its options');
  const card = findNode(expand(renderCards(harness)), 'data-sound-alerts-card', 'question');
  assert.equal(findAll(card, 'data-sound-alerts-card').length, 1);
  assert.deepEqual(card.children.filter(Boolean)[2].children, ['Which plan?'], 'the title shows even at the minimal level');
  harness.dispose();
});

test('a finished turn shows a full card that shrinks to a pill after four seconds', () => {
  const timers = [];
  const store = hook.createCardStore({
    setTimeout: (fn, ms) => {
      timers.push({ fn, ms });
      return timers.length;
    },
    clearTimeout: () => {},
  });
  store.add([{ sessionId: 's1', kind: 'done', title: 'Build' }]);
  assert.equal(store.getSnapshot()[0].phase, 'full', 'the completion card starts whole');
  assert.equal(timers.at(-1).ms, 4000, 'it shrinks after four seconds');
  timers.at(-1).fn();
  assert.equal(store.getSnapshot()[0].phase, 'compact', 'then it becomes a pill');
  store.dispose();
});

test('one Session shows one card, and a newer alert replaces it', () => {
  const store = hook.createCardStore({ setTimeout: () => 1, clearTimeout: () => {} });
  store.add([{ sessionId: 's1', kind: 'approval', title: 'A', hint: 'write', pendingKey: 'approval:1' }]);
  store.add([{ sessionId: 's1', kind: 'question', title: 'A', hint: 'Pick', pendingKey: 'question:1' }]);
  const cards = store.getSnapshot();
  assert.equal(cards.length, 1, 'the second alert reuses the first card');
  assert.equal(cards[0].kind, 'question');
  assert.equal(cards[0].hint, 'Pick');

  store.add([{ sessionId: 's2', kind: 'approval', title: 'B', pendingKey: 'approval:2' }]);
  assert.equal(store.getSnapshot().length, 2, 'another Session still gets its own card');
  store.dispose();
});

test('a replacing card cancels the shrink waiting for the old one', () => {
  const timers = [];
  const store = hook.createCardStore({
    setTimeout: (fn, ms) => {
      timers.push({ fn, ms, cancelled: false });
      return timers.length;
    },
    clearTimeout: (handle) => {
      const timer = timers[handle - 1];
      if (timer) timer.cancelled = true;
    },
  });
  store.add([{ sessionId: 's1', kind: 'done', title: 'A' }]);
  store.add([{ sessionId: 's1', kind: 'approval', title: 'A', hint: 'write', pendingKey: 'approval:9' }]);
  timers[0].fn();
  assert.equal(store.getSnapshot()[0].phase, 'full', 'the replaced completion card never shrinks');
  assert.equal(timers[0].cancelled, true, 'its timer is cancelled');
  store.dispose();
});

test('opening that Session by any route retires its cards', () => {
  const harness = applyFresh();
  harness.setById('s2', { id: 's2', displayTitle: 'Other', retainedBy: {} });
  harness.publish(new Map([['s2', pendingApproval()]]));
  assert.equal(hook.cards().length, 1);
  harness.setById('s2', { id: 's2', displayTitle: 'Other', retainedBy: { mainView: 1 } });
  harness.publish(new Map([['s2', pendingApproval()]]));
  assert.deepEqual(hook.cards(), [], 'selecting the Session in the tree clears its card too');
  harness.dispose();
});

test('an explicit Jump to session button navigates and dismisses the card', () => {
  const harness = applyFresh();
  harness.setById('s1', { id: 's1', displayTitle: 'Fix the build', retainedBy: {} });
  harness.publish(new Map([['s1', pendingApproval()]]));
  const tree = expand(renderCards(harness));
  const card = findNode(tree, 'data-sound-alerts-card', 'approval');
  const head = card.children.filter(Boolean)[0];
  assert.equal(head.children.filter(Boolean)[1].type, 'span', 'the title itself is plain text');
  assert.equal(head.children.filter(Boolean)[1].children[0], 'Fix the build');
  const open = findNode(card, 'data-sound-alerts-open', 'approval');
  assert.ok(open, 'the card carries a dedicated Jump to session button');
  assert.equal(open.children[0], 'Jump to session');
  assert.equal(open.props['aria-label'], 'Jump to session: Fix the build');
  open.props.onClick();
  assert.deepEqual(harness.opened, ['s1'], 'the button navigates');
  assert.deepEqual(hook.cards(), [], 'and retires the card');
  harness.dispose();
});

test('the shrunken pill keeps a way to open its Session', () => {
  const pill = expand(hook.renderCard({
    id: 's1:done',
    sessionId: 's1',
    kind: 'done',
    title: 'Fix the build',
    hint: '',
    lines: [],
    phase: 'compact',
    at: 0,
  }));
  assert.equal(pill.props['data-sound-alerts-card'], 'compact');
  const open = findNode(pill, 'data-sound-alerts-open', 'compact');
  assert.ok(open, 'the pill still navigates');
  assert.equal(open.children[0], '↗');
  assert.equal(open.props['aria-label'], 'Jump to session: Fix the build');
});

test('an approval card can be answered without leaving the conversation', () => {
  const harness = applyFresh();
  harness.setById('s1', { id: 's1', displayTitle: 'Risky', retainedBy: {} });
  const answered = [];
  const pending = {
    kind: 'approval',
    key: 'approval:9',
    toolName: 'bash',
    reason: 'Run the test suite',
    answerable: true,
    answer(decision) {
      answered.push(decision);
      return Promise.resolve();
    },
  };
  harness.publish(new Map([['s1', status({ running: true, pendingInteraction: pending })]]));
  const card = findNode(expand(renderCards(harness)), 'data-sound-alerts-card', 'approval');
  const allow = findNode(card, 'data-sound-alerts-answer', 'allowed-once');
  const reject = findNode(card, 'data-sound-alerts-answer', 'rejected');
  assert.equal(allow.children[0], 'Allow once');
  assert.equal(reject.children[0], 'Reject');
  allow.props.onClick();
  assert.deepEqual(answered, ['allowed-once'], 'the decision goes through the framework pending object');
  assert.deepEqual(hook.cards(), [], 'and the card retires');
  harness.dispose();
});

test('reject works too, and an unanswerable request shows no decisions', () => {
  const harness = applyFresh();
  harness.setById('s1', { id: 's1', displayTitle: 'Risky', retainedBy: {} });
  const answered = [];
  const answer = (decision) => {
    answered.push(decision);
    return Promise.resolve();
  };
  harness.publish(new Map([['s1', status({ running: true, pendingInteraction: { kind: 'approval', key: 'approval:1', toolName: 'bash', answerable: true, answer } })]]));
  let card = findNode(expand(renderCards(harness)), 'data-sound-alerts-card', 'approval');
  findNode(card, 'data-sound-alerts-answer', 'rejected').props.onClick();
  assert.deepEqual(answered, ['rejected']);

  harness.publish(new Map([['s1', status({ running: true, pendingInteraction: { kind: 'approval', key: 'approval:2', toolName: 'bash', answerable: false, answer } })]]));
  card = findNode(expand(renderCards(harness)), 'data-sound-alerts-card', 'approval');
  assert.equal(findAll(card, 'data-sound-alerts-answer').length, 0, 'a settled request offers no buttons');
  harness.dispose();
});

test('a question card never offers an allow or reject button', () => {
  const harness = applyFresh();
  harness.setById('q1', { id: 'q1', displayTitle: 'Pick', retainedBy: {} });
  harness.publish(new Map([['q1', status({ running: true, pendingInteraction: { kind: 'question', key: 'question:1', questions: [{ id: 'a', question: 'Which plan?' }] } })]]));
  const card = findNode(expand(renderCards(harness)), 'data-sound-alerts-card', 'question');
  assert.equal(findAll(card, 'data-sound-alerts-answer').length, 0, 'the answer form stays in the conversation');
  harness.dispose();
});

test('a completion card drains a green ring along its border', () => {
  const harness = applyFresh();
  harness.setById('d1', { id: 'd1', displayTitle: 'Build', retainedBy: {} });
  harness.publish(new Map([['d1', status({ running: true })]]));
  harness.publish(new Map([['d1', status({ running: false })]]));
  const card = findNode(expand(renderCards(harness)), 'data-sound-alerts-card', 'done');
  const ring = findNode(card, 'data-sound-alerts-ring', 'countdown');
  assert.ok(ring, 'the countdown ring is drawn');
  assert.equal(card.props.style.position, 'relative', 'the ring has a positioning context');
  assert.match(ring.props.style.animation, /sound-alerts-countdown 4s linear forwards/);
  assert.match(ring.props.style.background, /--dsw-alias-state-success-primary/, 'it starts green');
  harness.dispose();
});

test('only the completion card counts down', () => {
  const harness = applyFresh();
  harness.setById('s1', { id: 's1', displayTitle: 'Risky', retainedBy: {} });
  harness.publish(new Map([['s1', status({ running: true, pendingInteraction: { kind: 'approval', key: 'approval:9', toolName: 'write', answerable: true, answer() {} } })]]));
  const card = findNode(expand(renderCards(harness)), 'data-sound-alerts-card', 'approval');
  assert.equal(findAll(card, 'data-sound-alerts-ring').length, 0, 'waiting cards do not auto-shrink');
  harness.dispose();
});

test('a timed question keeps the framework countdown on its card', () => {
  const pending = {
    kind: 'question',
    key: 'question:21',
    questions: [],
    snapshot: () => ({ channel: 'waterfall', closed: false, countdown: { remainingMs: 45000, running: true } }),
  };
  const cards = hook.collectCards(new Map(), new Map([['s1', status({ running: true, pendingInteraction: pending })]]));
  assert.equal(cards[0].countdown.totalMs, 45000, 'the first sighting is the full width');
  assert.equal(cards[0].countdown.running, true);
  assert.ok(cards[0].countdown.until > Date.now());

  const blocking = {
    kind: 'question',
    key: 'question:22',
    questions: [],
    snapshot: () => ({ channel: 'waterfall', closed: false }),
  };
  const plain = hook.collectCards(new Map(), new Map([['s1', status({ running: true, pendingInteraction: blocking })]]));
  assert.equal(plain[0].countdown, null, 'a blocking question has no clock');

  const approval = {
    kind: 'approval',
    key: 'approval:22',
    toolName: 'write',
    answerable: true,
    answer() {},
    snapshot: () => ({ countdown: { remainingMs: 1000, running: true } }),
  };
  const approved = hook.collectCards(new Map(), new Map([['s1', status({ running: true, pendingInteraction: approval })]]));
  assert.equal(approved[0].countdown, null, 'approvals never carry a deadline');
});

test('a deadline card drains its ring and prints the seconds', () => {
  const harness = applyFresh();
  const now = Date.now();
  const card = expand(hook.renderCard({
    id: 's1:question', sessionId: 's1', kind: 'question', title: 'Pick', hint: '', lines: [], phase: 'full', at: 0,
    countdown: { totalMs: 60000, until: now + 30000, running: true },
  }, 'medium'));
  const ring = findNode(card, 'data-sound-alerts-ring', 'deadline');
  assert.ok(ring, 'the deadline ring is drawn');
  const percent = Number.parseFloat(ring.props.style['--sound-alerts-countdown']);
  assert.ok(percent > 48 && percent < 52, `the ring is half full, got ${percent}`);
  assert.deepEqual([].concat(findNode(card, 'data-sound-alerts-countdown', 'running').children), ['30s left']);
  harness.dispose();
});

test('the last ten seconds of a deadline turn amber', () => {
  const harness = applyFresh();
  const now = Date.now();
  const card = expand(hook.renderCard({
    id: 's1:question', sessionId: 's1', kind: 'question', title: 'Pick', hint: '', lines: [], phase: 'full', at: 0,
    countdown: { totalMs: 60000, until: now + 5000, running: true },
  }, 'medium'));
  const ring = findNode(card, 'data-sound-alerts-ring', 'deadline');
  assert.match(ring.props.style.background, /--dsw-alias-state-warn-primary/);
  assert.deepEqual([].concat(findNode(card, 'data-sound-alerts-countdown', 'running').children), ['5s left']);
  harness.dispose();
});

test('a frozen deadline says paused instead of counting', () => {
  const harness = applyFresh();
  const now = Date.now();
  const card = expand(hook.renderCard({
    id: 's1:question', sessionId: 's1', kind: 'question', title: 'Pick', hint: '', lines: [], phase: 'full', at: 0,
    countdown: { totalMs: 60000, until: now + 20000, running: false },
  }, 'medium'));
  assert.deepEqual([].concat(findNode(card, 'data-sound-alerts-countdown', 'paused').children), ['Paused']);
  const ring = findNode(card, 'data-sound-alerts-ring', 'deadline');
  assert.ok(ring, 'the ring stays visible while frozen');
  harness.dispose();
});

test('the panel row prints the deadline too', () => {
  const harness = applyFresh();
  harness.setById('q1', { id: 'q1', displayTitle: 'Pick', retainedBy: {} });
  harness.publish(new Map([['q1', status({
    running: true,
    pendingInteraction: {
      kind: 'question',
      key: 'question:31',
      questions: [],
      snapshot: () => ({ channel: 'waterfall', closed: false, countdown: { remainingMs: 42000, running: true } }),
    },
  })]]));
  const tree = expand(renderSection(harness));
  const text = JSON.stringify(tree);
  assert.match(text, /42s left/);
  harness.dispose();
});

test('the clock mirrors the framework and freezes with it', () => {
  let clock = { remainingMs: 45000, running: true };
  const pending = { kind: 'question', key: 'question:41', questions: [], snapshot: () => ({ channel: 'waterfall', closed: false, countdown: clock }) };
  const store = hook.createCardStore({ setTimeout: () => 1, clearTimeout: () => {} });
  store.add([{ sessionId: 's1', kind: 'question', title: 'Pick', pending, countdown: { totalMs: 45000, until: Date.now() + 45000, running: true } }]);

  const first = store.getSnapshot()[0].countdown;
  assert.equal(first.totalMs, 45000, 'the first sighting stays the denominator');

  clock = { remainingMs: 20000, running: true };
  store.refreshClocks();
  const second = store.getSnapshot()[0].countdown;
  assert.equal(Math.round((second.until - Date.now()) / 1000), 20, 'the mirror follows the framework, not its own drift');

  clock = { remainingMs: 20000, running: false };
  store.refreshClocks();
  const paused = store.getSnapshot()[0].countdown;
  assert.equal(paused.running, false, 'a frozen clock reports paused');

  clock = undefined;
  store.refreshClocks();
  assert.equal(store.getSnapshot()[0].countdown, null, 'a settled deadline drops the clock');
  store.dispose();
});

test('a request without a deadline says how long it has waited', () => {
  const harness = applyFresh();
  const card = expand(hook.renderCard({
    id: 's1', sessionId: 's1', kind: 'approval', title: 'A', hint: 'write', lines: [], phase: 'full', at: Date.now() - 12000,
  }, 'medium'));
  assert.equal(findNode(card, 'data-sound-alerts-ring', 'deadline'), null, 'no deadline, no ring');
  assert.deepEqual([].concat(findNode(card, 'data-sound-alerts-elapsed', 'running').children), ['Waiting 12s']);
  harness.dispose();
});

test('a completion card shows neither a countdown nor elapsed time', () => {
  const harness = applyFresh();
  const card = expand(hook.renderCard({
    id: 's1', sessionId: 's1', kind: 'done', title: 'A', hint: '', lines: [], phase: 'full', at: Date.now() - 12000,
  }, 'medium'));
  assert.equal(findNode(card, 'data-sound-alerts-elapsed', 'running'), null);
  assert.equal(findNode(card, 'data-sound-alerts-ring', 'countdown') !== null, true, 'the green drain ring stays');
  harness.dispose();
});

test('a deadline keeps the countdown instead of elapsed time', () => {
  const harness = applyFresh();
  const now = Date.now();
  const card = expand(hook.renderCard({
    id: 's1', sessionId: 's1', kind: 'question', title: 'Pick', hint: '', lines: [], phase: 'full', at: now - 12000,
    countdown: { totalMs: 60000, until: now + 30000, running: true },
  }, 'medium'));
  assert.equal(findNode(card, 'data-sound-alerts-elapsed', 'running'), null, 'one clock at a time');
  assert.deepEqual([].concat(findNode(card, 'data-sound-alerts-countdown', 'running').children), ['30s left']);
  harness.dispose();
});

test('the panel row counts the wait when there is no deadline', () => {
  const harness = applyFresh();
  harness.setById('a1', { id: 'a1', displayTitle: 'Build', retainedBy: {} });
  harness.publish(new Map([['a1', pendingApproval()]]));
  const tree = expand(renderSection(harness));
  const text = JSON.stringify(tree);
  assert.match(text, /Waiting 0s/);
  harness.dispose();
});

test('the card labels follow the active locale', () => {
  const harness = applyFresh();
  harness.setLocale('zh');
  const card = expand(hook.renderCard({ id: 'z1', sessionId: 's1', kind: 'approval', title: '检查进程', hint: '写入文件', lines: ['write'], phase: 'full', at: 0 }));
  const kindLine = card.children.filter(Boolean)[1];
  const kindLabel = kindLine.children.find((child) => child && typeof child === 'object' && child.type === 'span');
  assert.deepEqual([].concat(kindLabel.children), ['等待授权'], 'the kind line is translated');
  assert.equal(findNode(card, 'data-sound-alerts-open', 'approval').children[0], '跳转会话');
  assert.equal(findNode(card, 'data-sound-alerts-open', 'approval').props['aria-label'], '跳转会话: 检查进程');
  harness.dispose();
});

test('the detail level decides how much a card shows', () => {
  const harness = applyFresh();
  harness.setById('s1', { id: 's1', displayTitle: 'Fix the build', retainedBy: {} });
  harness.publish(new Map([['s1', pendingApproval()]]));

  hook.setCardDetail('minimal');
  let card = findNode(expand(renderCards(harness)), 'data-sound-alerts-card', 'approval');
  assert.deepEqual(card.children.filter(Boolean).length, 4, 'the minimal card is the head, the kind line, the hint and the open button');
  assert.equal(findNode(card, 'aria-expanded'), null, 'nothing to expand');

  hook.setCardDetail('detailed');
  card = findNode(expand(renderCards(harness)), 'data-sound-alerts-card', 'approval');
  assert.deepEqual(card.children.filter(Boolean).length, 5, 'the detailed card adds the expander before the open button');
  const expander = findNode(card, 'aria-expanded');
  assert.equal(expander.children[0], 'Expand');
  assert.equal(expander.props['aria-expanded'], 'false');
  const opened = expand(hook.renderCard(hook.cards()[0], 'detailed', true));
  assert.deepEqual(opened.children.filter(Boolean).length, 6, 'expanding adds the read-only panel');
  assert.equal(findNode(opened, 'aria-expanded').children[0], 'Collapse');
  assert.equal(opened.children.filter(Boolean)[4].children[0], 'bash\nRun the test suite', 'the panel lists the request as plain text');
  hook.setCardDetail('medium');
  harness.dispose();
});

test('turning the cards off leaves the chimes untouched', () => {
  const harness = applyFresh();
  hook.resetGuard();
  hook.setCards(false);
  assert.equal(expand(renderCards(harness)), null, 'the layer renders nothing while cards are off');
  const before = startedCount();
  hook.play('question', 'decoupled');
  assert.ok(startedCount() > before, 'the chime still plays with the cards off');

  hook.setCards(true);
  hook.setMuted(true);
  harness.setById('s1', { id: 's1', displayTitle: 'Muted but visible', retainedBy: {} });
  harness.publish(new Map([['s1', pendingApproval()]]));
  assert.equal(hook.cards().length, 1, 'muting the sound does not mute the cards');

  hook.setMuted(false);
  harness.dispose();
});

test('a broken card store cannot stop the chimes', () => {
  const harness = applyFresh();
  hook.resetGuard();
  const broken = {
    getSnapshot: () => [],
    subscribe: () => () => {},
    add() {
      throw new Error('boom');
    },
    dismissSession() {},
    clear() {},
    dispose() {},
  };
  const detach = hook.startCardEngine(harness.ctx, broken);
  harness.setById('s1', { id: 's1', displayTitle: 'Boom', retainedBy: {} });
  const before = startedCount();
  assert.doesNotThrow(() => harness.publish(new Map([['s1', pendingApproval()]])));
  assert.ok(startedCount() > before, 'the approval chime still plays when the cards explode');
  detach();
  harness.dispose();
});

test('the Session panel section lists every waiting Session and jumps to it', () => {
  const harness = applyFresh();
  harness.setById('s1', { id: 's1', displayTitle: 'Fix the build', retainedBy: {} });
  harness.setById('q1', { id: 'q1', displayTitle: 'Pick a plan', retainedBy: {} });
  harness.publish(new Map([
    ['s1', pendingApproval()],
    ['q1', status({ running: true, pendingInteraction: { kind: 'question', key: 'question:2', questions: [{ id: 'a', question: 'Which plan?' }] } })],
  ]));
  const tree = expand(renderSection(harness));
  const rows = findAll(tree, 'data-sound-alerts-section-open', '1');
  assert.equal(rows.length, 2, 'one row per waiting Session');
  assert.equal(rows[0].props['aria-label'], 'Jump to session: Pick a plan', 'the newest row comes first');
  assert.equal(rows[1].props['aria-label'], 'Jump to session: Fix the build');
  rows[1].props.onClick();
  assert.deepEqual(harness.opened, ['s1'], 'the row navigates');
  assert.deepEqual(hook.cards().map((card) => card.sessionId), ['q1'], 'and only that Session retires');
  harness.dispose();
});

test('the panel section disappears while nothing waits', () => {
  const harness = applyFresh();
  const entry = harness.registered.find((item) => item.entry.name === 'conversation.session.panel.section');
  assert.equal(expand(entry.component({ presentation: 'docked', dismissOverlay: () => {} })), null);
  harness.dispose();
});

test('a panel row answers an approval in place', () => {
  const harness = applyFresh();
  harness.setById('s1', { id: 's1', displayTitle: 'Risky', retainedBy: {} });
  const answered = [];
  harness.publish(new Map([['s1', status({
    running: true,
    pendingInteraction: {
      kind: 'approval',
      key: 'approval:7',
      toolName: 'write',
      reason: 'Write the file',
      answerable: true,
      answer(decision) {
        answered.push(decision);
        return Promise.resolve();
      },
    },
  })]]));
  const tree = expand(renderSection(harness));
  const allow = findNode(tree, 'data-sound-alerts-section-answer', 'allowed-once');
  const reject = findNode(tree, 'data-sound-alerts-section-answer', 'rejected');
  assert.equal(allow.children[0], 'Allow once');
  assert.equal(reject.children[0], 'Reject');
  allow.props.onClick();
  assert.deepEqual(answered, ['allowed-once'], 'the decision travels through the pending request');
  assert.deepEqual(hook.cards(), [], 'the row retires with the card');
  harness.dispose();
});

test('the panel section title follows the dictionary', () => {
  const harness = applyFresh();
  const entry = harness.registered.find((item) => item.entry.name === 'conversation.session.panel.section');
  assert.equal(entry.entry.id, 'session-alerts');
  assert.equal(entry.entry.label(), 'Session alerts');
  harness.setLocale('zh');
  assert.equal(entry.entry.label(), '会话提醒');
  harness.dispose();
});

test('the corner cards stand down while the Session panel shows the same list', () => {
  const harness = applyFresh();
  harness.setById('s1', { id: 's1', displayTitle: 'Fix the build', retainedBy: {} });
  harness.publish(new Map([['s1', pendingApproval()]]));
  assert.ok(findNode(expand(renderCards(harness)), 'data-sound-alerts-card', 'approval'), 'the card shows while the panel is closed');
  const before = hook.cards().length;
  hook.setPanelShown(true);
  assert.equal(expand(renderCards(harness)), null, 'no corner card while the panel is on screen');
  assert.equal(hook.cards().length, before, 'the alert itself stays, so the panel keeps listing it');
  hook.setPanelShown(false);
  assert.ok(findNode(expand(renderCards(harness)), 'data-sound-alerts-card', 'approval'), 'closing the panel brings the card back');
  harness.dispose();
});

test('the panel switch never silences a chime', () => {
  const harness = applyFresh();
  harness.setById('s1', { id: 's1', displayTitle: 'Fix the build', retainedBy: {} });
  hook.setPanelShown(true);
  const before = startedCount();
  harness.publish(new Map([['s1', pendingApproval()]]));
  assert.ok(startedCount() > before, 'the chime still plays while the panel covers the alert');
  hook.setPanelShown(false);
  harness.dispose();
});
