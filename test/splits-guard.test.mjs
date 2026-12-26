import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';
import { assembleClient } from '../scripts/client-source.mjs';

const root = new URL('../', import.meta.url);
const clientSource = await assembleClient(file => fs.readFile(new URL(file, root), 'utf8'));

function createHarness({
  splitsSlot = null,
  splitsDom = false,
  hasShellOverlay = true,
  hasSlotsSubscribe = true
} = {}) {
  const trackedListeners = {
    document: new Map(),
    body: new Map(),
    window: new Map()
  };
  const makeTarget = bucket => {
    const add = (type, fn, capture) => {
      const key = `${type}:${Boolean(capture)}`;
      let set = bucket.get(key);
      if (!set) { set = new Set(); bucket.set(key, set); }
      set.add(fn);
    };
    const remove = (type, fn, capture) => {
      const key = `${type}:${Boolean(capture)}`;
      const set = bucket.get(key);
      if (!set) return;
      set.delete(fn);
      if (!set.size) bucket.delete(key);
    };
    const dispatch = event => {
      for (const capture of [true, false]) {
        const set = bucket.get(`${event.type}:${capture}`);
        if (!set) continue;
        for (const fn of [...set]) fn(event);
      }
      return !event.defaultPrevented;
    };
    return { addEventListener: add, removeEventListener: remove, dispatchEvent: dispatch };
  };

  const observers = [];
  class FakeMutationObserver {
    constructor(cb) {
      this.cb = cb;
      this.targets = [];
      this.active = false;
      observers.push(this);
    }
    observe(target, options) {
      this.targets.push({ target, options });
      this.active = true;
    }
    disconnect() {
      this.targets = [];
      this.active = false;
    }
    emit(records) {
      if (this.active) this.cb(records);
    }
  }

  class FakeElement {
    constructor(tag = 'div', attrs = {}) {
      this.tagName = tag.toUpperCase();
      this.nodeType = 1;
      this.attrs = new Map(Object.entries(attrs));
      this.dataset = {};
      for (const [k, v] of Object.entries(attrs)) {
        if (k.startsWith('data-')) {
          const camel = k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
          this.dataset[camel] = v;
        }
      }
      this.children = [];
      this.parentElement = null;
      this.isConnected = false;
      this.textContent = '';
      Object.assign(this, makeTarget(new Map()));
    }
    append(...nodes) {
      for (const node of nodes) {
        node.parentElement = this;
        const setConnected = (el, val) => {
          el.isConnected = val;
          for (const child of el.children) setConnected(child, val);
        };
        setConnected(node, this.isConnected);
        this.children.push(node);
      }
    }
    remove() {
      if (!this.parentElement) return;
      const idx = this.parentElement.children.indexOf(this);
      if (idx !== -1) this.parentElement.children.splice(idx, 1);
      this.parentElement = null;
      const clearConnected = el => {
        el.isConnected = false;
        for (const child of el.children) clearConnected(child);
      };
      clearConnected(this);
    }
    hasAttribute(name) {
      if (name === 'data-dsh-splits') return this.attrs.has(name) || 'dshSplits' in this.dataset;
      return this.attrs.has(name);
    }
    getAttribute(name) { return this.attrs.get(name) ?? null; }
    setAttribute(name, value) { this.attrs.set(name, String(value)); }
    contains(node) {
      if (!node) return false;
      if (node === this) return true;
      return this.children.some(child => child.contains(node));
    }
    matches(selector) {
      if (selector.includes('data-dsh-splits') && this.hasAttribute('data-dsh-splits')) return true;
      if (selector.includes('data-shell-overlay') && this.hasAttribute('data-shell-overlay')) return true;
      return false;
    }
    closest(selector) {
      let cur = this;
      while (cur) {
        if (cur.matches(selector)) return cur;
        cur = cur.parentElement;
      }
      return null;
    }
    querySelectorAll(selector) {
      const results = [];
      const visit = el => {
        for (const child of el.children) {
          if (child.matches(selector)) results.push(child);
          visit(child);
        }
      };
      visit(this);
      return results;
    }
    querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }
    getClientRects() { return this.isConnected ? [{ width: 100, height: 40 }] : []; }
    focus() { document.activeElement = this; }
    blur() { if (document.activeElement === this) document.activeElement = document.body; }
  }

  const head = new FakeElement('head');
  head.isConnected = true;
  const body = new FakeElement('body');
  body.isConnected = true;
  Object.assign(body, makeTarget(trackedListeners.body));

  let overlayEl = null;
  if (hasShellOverlay) {
    overlayEl = new FakeElement('div', { 'data-shell-overlay': '' });
    body.append(overlayEl);
  }
  let initialSplitsEl = null;
  if (splitsDom) {
    initialSplitsEl = new FakeElement('div', { 'data-dsh-splits': '' });
    (overlayEl || body).append(initialSplitsEl);
  }

  const winTarget = makeTarget(trackedListeners.window);
  const docTarget = makeTarget(trackedListeners.document);

  const win = {
    ...winTarget,
    setTimeout,
    clearTimeout,
    MutationObserver: FakeMutationObserver,
    getComputedStyle: () => ({ visibility: 'visible' }),
    focus() {}
  };

  const document = {
    ...docTarget,
    head,
    body,
    documentElement: { lang: 'zh-CN' },
    defaultView: win,
    hidden: false,
    activeElement: body,
    hasFocus: () => true,
    createElement: tag => new FakeElement(tag),
    querySelector: sel => body.querySelector(sel),
    querySelectorAll: sel => body.querySelectorAll(sel)
  };

  const makeStore = initial => {
    let value = initial;
    const subs = new Set();
    return {
      getSnapshot: () => value,
      subscribe: fn => { subs.add(fn); return () => subs.delete(fn); },
      set: next => { value = next; for (const fn of [...subs]) fn(); },
      listenerCount: () => subs.size
    };
  };

  const locale = makeStore({ active: 'zh-CN' });
  const mounted = makeStore('s1');
  const openTabs = makeStore([{ sessionId: 's1', tabId: 'b1', kind: 'browser' }]);
  const panelInfo = makeStore({ activePanelId: null });
  const catalog = makeStore([]);
  const shortcutConfig = makeStore({ revision: 0 });
  const commands = new Map();
  const overlayEntries = [];
  const overlaySlotListeners = new Set();
  const bundleConfigEntries = [];
  let fixedInput = null;
  const cleanups = [];

  if (splitsSlot === 'stored') overlayEntries.push({ options: { id: 'dsh-splits' } });
  else if (splitsSlot === 'flat') overlayEntries.push({ id: 'dsh-splits' });

  const syncCatalog = () => {
    catalog.set([...commands.values()].map(command => ({
      id: command.id,
      binding: command.defaults?.['desktop:macos'] ?? null,
      keys: command.id === 'magic-shortcuts.navigate' ? ['⌥', 'Esc'] : ['⇧', '⌘', 'C'],
      modified: false,
      issue: null,
      conflicts: []
    })));
  };

  const ctx = {
    effect(fn) {
      const dispose = fn();
      if (typeof dispose === 'function') cleanups.push(dispose);
    },
    inject() {},
    get: name => name === 'locale' ? locale : undefined,
    slots: {
      inject: (_name, fn) => fn(),
      entriesOfSlot: name => name === 'shell.overlay' ? [...overlayEntries] : [],
      ...(hasSlotsSubscribe ? {
        subscribe(name, fn) {
          if (name !== 'shell.overlay') return () => {};
          overlaySlotListeners.add(fn);
          return () => overlaySlotListeners.delete(fn);
        }
      } : {}),
      register(spec, Component) {
        if (spec.name === 'shell.overlay') {
          const entry = { options: { ...spec }, component: Component };
          overlayEntries.push(entry);
          return () => {
            const idx = overlayEntries.indexOf(entry);
            if (idx !== -1) overlayEntries.splice(idx, 1);
          };
        }
        if (spec.name === 'plugins.bundle.config') {
          const entry = { spec, Component };
          bundleConfigEntries.push(entry);
          return () => {
            const idx = bundleConfigEntries.indexOf(entry);
            if (idx !== -1) bundleConfigEntries.splice(idx, 1);
          };
        }
        return () => {};
      }
    },
    shortcuts: {
      catalog,
      config: shortcutConfig,
      register(command) {
        commands.set(command.id, command);
        syncCatalog();
        return () => {
          if (commands.get(command.id) === command) commands.delete(command.id);
          syncCatalog();
        };
      },
      observeFixedInput(fn) {
        fixedInput = fn;
        return () => { if (fixedInput === fn) fixedInput = null; };
      },
      recording: () => Promise.resolve()
    },
    sidebarRight: {
      mounted,
      openTabs,
      active: () => ({ id: 'b1', kind: 'browser', contentId: 'b1' }),
      isExpanded: () => true,
      focusedTarget: () => undefined,
      commandTarget: () => undefined,
      isTargetCurrent: () => false
    },
    layout: { panelInfo, selectPanel() {}, toggleSidebar() {} },
    resources: { source: () => ({ getSnapshot: () => ({ value: undefined }) }) },
    sessions: { list: makeStore({ phase: 'ready', ids: [], byId: {} }), binding: () => undefined },
    workspaces: { list: makeStore({ phase: 'ready', items: [], archivedSessionIds: [] }) },
    conversation: { input: { for: () => ({ focus() {} }) } },
    uiWorkspace: { startSession() {}, openSession() {} },
    webTerminals: { view: () => ({ state: makeStore({}) }) }
  };

  let loadedPlugin = null;
  const sandbox = {
    window: win,
    document,
    Element: FakeElement,
    HTMLElement: FakeElement,
    HTMLFormElement: class HTMLFormElement extends FakeElement {},
    MutationObserver: FakeMutationObserver,
    CustomEvent: class CustomEvent {
      constructor(type, init = {}) {
        this.type = type;
        this.detail = init.detail;
        this.defaultPrevented = false;
      }
      preventDefault() { this.defaultPrevented = true; }
    },
    Event: class Event {
      constructor(type) { this.type = type; this.defaultPrevented = false; }
      preventDefault() { this.defaultPrevented = true; }
    },
    localStorage: { getItem: () => null, setItem() {} },
    performance,
    getComputedStyle: win.getComputedStyle,
    setTimeout,
    clearTimeout,
    queueMicrotask,
    URL,
    structuredClone
  };
  win.__ModuleLoader__ = {
    load({ factory }) {
      const React = {
        createElement: (type, props, ...children) => ({ type, props, children }),
        useSyncExternalStore: (_sub, get) => get(),
        useState: init => [typeof init === 'function' ? init() : init, () => {}],
        useEffect() {},
        useLayoutEffect() {},
        useMemo: fn => fn(),
        useCallback: fn => fn,
        useRef: value => ({ current: value })
      };
      loadedPlugin = factory(name => name === 'react' ? React : name === 'react-dom' ? { createPortal: x => x } : { closeTopModal() {} });
    }
  };
  vm.runInNewContext(clientSource, sandbox);
  loadedPlugin.apply(ctx);

  const countListeners = bucket => [...bucket.values()].reduce((sum, set) => sum + set.size, 0);
  const windowListenerTypes = () => [...trackedListeners.window.keys()].sort();
  const activeObservers = () => observers.filter(o => o.active);
  const notifyMutations = (target, records) => {
    for (const observer of activeObservers()) {
      const watches = observer.targets.some(({ target: t, options }) =>
        t === target || (options.subtree && t.contains(target)));
      if (watches) observer.emit(records);
    }
  };

  return {
    win,
    document,
    body,
    head,
    overlayEl,
    commands,
    catalog,
    overlayEntries,
    overlaySlotListeners,
    bundleConfigEntries,
    mounted,
    openTabs,
    panelInfo,
    locale,
    FakeElement,
    hasFixedInput: () => Boolean(fixedInput),
    counts: () => ({
      document: countListeners(trackedListeners.document),
      body: countListeners(trackedListeners.body),
      window: countListeners(trackedListeners.window),
      windowTypes: windowListenerTypes(),
      activeObservers: activeObservers().length
    }),
    notifyMutations,
    dispose() {
      for (const fn of cleanups.reverse()) fn();
    }
  };
}

test('starts completely dormant when dsh-splits is present in shell.overlay (StoredEntry or flat) or DOM', () => {
  for (const opts of [
    { splitsSlot: 'stored' },
    { splitsSlot: 'flat' },
    { splitsDom: true }
  ]) {
    const h = createHarness(opts);
    assert.deepEqual([...h.commands.keys()], []);
    assert.equal(h.hasFixedInput(), false);
    assert.equal(h.overlayEntries.some(e => e.options?.id === 'shortcutter'), false);
    assert.equal(h.mounted.listenerCount(), 0);
    assert.equal(h.openTabs.listenerCount(), 0);
    assert.equal(h.panelInfo.listenerCount(), 0);
    assert.equal(h.bundleConfigEntries.length, 1, 'Preferences slot remains mounted');
    assert.equal(h.head.children.some(el => el.dataset.shortcutter === ''), true, 'Style remains mounted');
    assert.deepEqual(h.counts(), {
      document: 0,
      body: 0,
      window: 1,
      windowTypes: ['dsh-splits:state:false'],
      activeObservers: 1
    });
    h.dispose();
    assert.deepEqual(h.counts(), {
      document: 0,
      body: 0,
      window: 0,
      windowTypes: [],
      activeObservers: 0
    });
    assert.equal(h.locale.listenerCount(), 0);
    assert.equal(h.overlaySlotListeners.size, 0);
  }
});

test('synchronous hot-suspend on dsh-splits:state tears down shortcuts, listeners and observers before dispatchEvent returns, and hot-resume restores them', () => {
  const h = createHarness();
  try {
    assert.deepEqual([...h.commands.keys()], ['magic-shortcuts.navigate', 'shortcutter.copyUrl']);
    assert.deepEqual([...h.commands.get('shortcutter.copyUrl').modals], [], 'Splits Peek modals:["other"] workaround removed');
    assert.equal(h.hasFixedInput(), true);
    assert.equal(h.overlayEntries.some(e => e.options?.id === 'shortcutter'), true);
    assert.ok(h.counts().document > 0);
    assert.ok(h.counts().body > 0);
    assert.ok(h.counts().activeObservers >= 3);

    // Hot-enable Splits: dispatch dsh-splits:state { active: true } synchronously.
    h.win.dispatchEvent({ type: 'dsh-splits:state', detail: { active: true } });

    // Immediately after dispatchEvent returns (before any microtask/timer), every runtime hook is gone!
    assert.deepEqual([...h.commands.keys()], []);
    assert.equal(h.hasFixedInput(), false);
    assert.equal(h.overlayEntries.some(e => e.options?.id === 'shortcutter'), false);
    assert.equal(h.mounted.listenerCount(), 0);
    assert.equal(h.openTabs.listenerCount(), 0);
    assert.equal(h.panelInfo.listenerCount(), 0);
    assert.deepEqual(h.counts(), {
      document: 0,
      body: 0,
      window: 1,
      windowTypes: ['dsh-splits:state:false'],
      activeObservers: 1
    });

    // Hot-disable Splits: dispatch dsh-splits:state { active: false } synchronously.
    h.win.dispatchEvent({ type: 'dsh-splits:state', detail: { active: false } });
    assert.deepEqual([...h.commands.keys()], ['magic-shortcuts.navigate', 'shortcutter.copyUrl']);
    assert.equal(h.hasFixedInput(), true);
    assert.equal(h.overlayEntries.some(e => e.options?.id === 'shortcutter'), true);
    assert.equal(h.mounted.listenerCount(), 1);
    assert.equal(h.openTabs.listenerCount(), 1);
    assert.equal(h.panelInfo.listenerCount(), 1);
  } finally {
    h.dispose();
  }
  assert.deepEqual(h.counts(), {
    document: 0,
    body: 0,
    window: 0,
    windowTypes: [],
    activeObservers: 0
  });
});

test('fallback MutationObserver handles [data-dsh-splits] mount/unmount with and without initial [data-shell-overlay]', () => {
  for (const hasShellOverlay of [true, false]) {
    const h = createHarness({ hasShellOverlay, hasSlotsSubscribe: false });
    assert.deepEqual([...h.commands.keys()], ['magic-shortcuts.navigate', 'shortcutter.copyUrl']);

    const container = h.overlayEl || h.body;
    const marker = new h.FakeElement('div', { 'data-dsh-splits': '' });
    container.append(marker);
    h.notifyMutations(container, [{ type: 'childList', target: container, addedNodes: [marker], removedNodes: [] }]);

    assert.deepEqual([...h.commands.keys()], [], `suspended via fallback observer (hasShellOverlay=${hasShellOverlay})`);
    assert.equal(h.hasFixedInput(), false);
    assert.deepEqual(h.counts(), {
      document: 0,
      body: 0,
      window: 1,
      windowTypes: ['dsh-splits:state:false'],
      activeObservers: 1
    });

    marker.remove();
    h.notifyMutations(container, [{ type: 'childList', target: container, addedNodes: [], removedNodes: [marker] }]);

    assert.deepEqual([...h.commands.keys()], ['magic-shortcuts.navigate', 'shortcutter.copyUrl'], `resumed via fallback observer (hasShellOverlay=${hasShellOverlay})`);
    assert.equal(h.hasFixedInput(), true);

    h.dispose();
    assert.deepEqual(h.counts(), {
      document: 0,
      body: 0,
      window: 0,
      windowTypes: [],
      activeObservers: 0
    });
  }
});

test('assembled client contains no obsolete Splits Peek special-case selectors', () => {
  assert.doesNotMatch(clientSource, /data-sp-peek|data-sp-stowed|data-sp-parked|data-sp-covered|data-sp-offscreen|addressTabAfterPeek|hiddenSplit/);
});
