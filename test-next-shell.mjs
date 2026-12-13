// public/next-shell.js and public/next-nav.css: ensure the bills frame clears the bottom
// tab bar even when opened directly from a LINE LIFF menu before iOS settles safe-area-inset-bottom.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const shellSource = read('./public/next-shell.js');

function loadShell({
  href = 'https://sena.example/court#booking',
  activeTab = 'booking',
  navHeight = 70,
  navPaddingBottom = '8px',
  navPadBase = '8px',
  headerBottom = 65,
  withAuthBar = true,
  switchClub = null,
} = {}) {
  const url = new URL(href);
  const location = {
    href: url.href,
    origin: url.origin,
    pathname: url.pathname,
    search: url.search,
    hash: url.hash,
  };
  const props = new Map();
  const rootClasses = new Set();
  const events = [];
  const winListeners = new Map();
  const resizeObservers = [];
  const replaceHistory = [];
  const rafCallbacks = [];

  const navState = { height: navHeight, paddingBottom: navPaddingBottom, navPadBase };
  const headerState = { bottom: headerBottom };

  const navEl = {
    id: 'nextTabbar',
    get offsetHeight() {
      return navState.height;
    },
    getBoundingClientRect() {
      return { height: navState.height };
    },
  };
  const headerEl = {
    id: 'courtHeader',
    getBoundingClientRect() {
      return { bottom: headerState.bottom };
    },
  };
  const authBarEl = withAuthBar ? { id: 'senaAuthBar' } : null;

  const frameAttrs = new Map();
  const frameEl = {
    id: 'billsFrame',
    getAttribute(name) {
      return frameAttrs.get(name) ?? null;
    },
    set src(value) {
      frameAttrs.set('src', value);
    },
    get src() {
      return frameAttrs.get('src') ?? '';
    },
    contentWindow: { postMessage() {} },
  };

  const makeTab = id => {
    const classes = new Set(id === activeTab ? ['tab', 'active'] : ['tab']);
    const clickHandlers = [];
    const attrs = new Map();
    return {
      dataset: { tab: id },
      textContent: id,
      classList: {
        contains: cls => classes.has(cls),
      },
      querySelector: () => null,
      insertAdjacentHTML() {},
      append() {},
      addEventListener(type, fn) {
        if (type === 'click') clickHandlers.push(fn);
      },
      setAttribute(name, value) {
        attrs.set(name, String(value));
      },
      removeAttribute(name) {
        attrs.delete(name);
      },
      click() {
        for (const fn of clickHandlers) fn();
      },
    };
  };

  const tabs = ['booking', 'bills', 'roster', 'cup', 'leaderboard'].map(makeTab);
  const billsTab = tabs.find(t => t.dataset.tab === 'bills');

  const documentElement = {
    style: {
      setProperty(name, value) {
        props.set(name, String(value));
      },
      getPropertyValue(name) {
        return props.get(name) ?? '';
      },
    },
    classList: {
      toggle(name, force) {
        const next = force === undefined ? !rootClasses.has(name) : Boolean(force);
        if (next) {
          rootClasses.add(name);
          events.push({ type: 'class:add', name });
        } else {
          rootClasses.delete(name);
          events.push({ type: 'class:remove', name });
        }
        return next;
      },
      contains: name => rootClasses.has(name),
    },
  };

  const document = {
    documentElement,
    body: { dataset: {} },
    hidden: false,
    fonts: { ready: Promise.resolve() },
    createElement: () => ({ textContent: '' }),
    addEventListener() {},
    querySelectorAll(selector) {
      if (selector === '.next-tabbar .tab') return tabs;
      return [];
    },
    querySelector(selector) {
      if (selector === '#billsFrame') return frameEl;
      if (selector === '.next-tabbar') return navEl;
      if (selector === '.next-tabbar .tab.active')
        return tabs.find(t => t.classList.contains('active')) || null;
      if (selector === '.next-tabbar .tab[data-tab="bills"]') return billsTab;
      if (selector === 'body > header, main > header, header') return headerEl;
      if (selector === '#senaAuthBar') return authBarEl;
      return null;
    },
  };

  const windowObj = {
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
    scrollTo(opts) {
      events.push({ type: 'scrollTo', top: opts?.top });
    },
    visualViewport: {
      addEventListener(type, fn) {
        if (!winListeners.has('vv:' + type)) winListeners.set('vv:' + type, []);
        winListeners.get('vv:' + type).push(fn);
      },
    },
  };

  class ResizeObserver {
    constructor(cb) {
      this.cb = cb;
      this.observed = [];
      resizeObservers.push(this);
    }
    observe(target, options) {
      this.observed.push({ target, options });
    }
  }

  const sandbox = {
    window: windowObj,
    document,
    location,
    ...(switchClub ? { switchClub } : {}),
    history: {
      state: null,
      replaceState(_state, _title, nextUrl) {
        replaceHistory.push(nextUrl);
        const next = new URL(nextUrl, location.origin);
        location.href = next.href;
        location.pathname = next.pathname;
        location.search = next.search;
        location.hash = next.hash;
      },
    },
    getComputedStyle(el) {
      if (el === navEl) {
        return {
          paddingBottom: navState.paddingBottom,
          getPropertyValue: name => (name === '--nav-pad-b' ? navState.navPadBase : ''),
        };
      }
      return { paddingBottom: '0px', getPropertyValue: () => '' };
    },
    ResizeObserver,
    requestAnimationFrame(fn) {
      rafCallbacks.push(fn);
      return rafCallbacks.length;
    },
    fetch: async () => ({ ok: true, json: async () => ({ bills: [] }) }),
    URL,
    URLSearchParams,
    Number,
    Math,
    Array,
    Boolean,
    console,
    Promise,
  };
  sandbox.window.parent = sandbox.window;

  vm.runInNewContext(shellSource, sandbox);

  return {
    props,
    rootClasses,
    events,
    frameEl,
    navEl,
    headerEl,
    authBarEl,
    navState,
    headerState,
    tabs,
    billsTab,
    replaceHistory,
    resizeObservers,
    async fireWindowEvent(type, eventArg) {
      for (const fn of winListeners.get(type) || []) await fn(eventArg);
    },
    fireResizeObservers() {
      for (const obs of resizeObservers) obs.cb();
    },
    flushRaf() {
      while (rafCallbacks.length) rafCallbacks.shift()();
    },
  };
}

test('next-nav.css keeps .next-tabbar above #bills and lets CSS add live safe-area-inset-bottom', () => {
  const css = read('./public/next-nav.css');
  const navRule = css.match(/body\.nxc nav\.next-tabbar\s*\{([^}]*)\}/);
  const billsRule = css.match(/body\.nxc #bills:not\(\[hidden\]\)\s*\{([^}]*)\}/);
  assert.ok(navRule, 'nav.next-tabbar rule exists');
  assert.ok(billsRule, '#bills:not([hidden]) rule exists');

  const navZ = Number(navRule[1].match(/z-index:\s*(\d+)/)?.[1]);
  const billsZ = Number(billsRule[1].match(/z-index:\s*(\d+)/)?.[1]);
  assert.ok(Number.isFinite(navZ) && Number.isFinite(billsZ));
  assert.ok(navZ > billsZ, `expected nav z-index (${navZ}) > bills z-index (${billsZ})`);

  assert.match(navRule[1], /--nav-pad-b:\s*8px;/);
  assert.match(
    navRule[1],
    /calc\(var\(--nav-pad-b\)\s*\+\s*env\(safe-area-inset-bottom,\s*0px\)\)/,
  );
  assert.match(
    billsRule[1],
    /inset:\s*var\(--head-h,\s*0px\)\s+0\s+calc\(var\(--nav-h,\s*66px\)\s*\+\s*env\(safe-area-inset-bottom,\s*0px\)\)\s+0;/,
  );

  const courtHtml = read('./public/court.html');
  const billingHtml = read('./public/billing.html');
  assert.match(courtHtml, /\/next-nav\.css\?v=16/);
  assert.match(courtHtml, /\/next-shell\.js\?v=13/);
  assert.match(courtHtml, /\/venue\.js\?v=20261204-clubsync/);
  assert.match(billingHtml, /\/next-nav\.css\?v=16/);
  assert.match(billingHtml, /\/billing\.js\?v=20261213-notice-status/);
});

test('direct LIFF collect entry keeps base --nav-h stable when safe-area settles and updates --head-h', () => {
  const env = loadShell({
    href: 'https://sena.example/court?bills=collect#bills',
    activeTab: 'bills',
    navHeight: 70,
    navPaddingBottom: '8px',
    navPadBase: '8px',
    headerBottom: 65,
  });

  assert.equal(env.props.get('--nav-h'), '70px');
  assert.equal(env.props.get('--head-h'), '65px');
  assert.equal(env.frameEl.src, '/billing.html?collect=1');
  assert.deepEqual(env.replaceHistory, ['/court#bills']);

  const observed = env.resizeObservers.flatMap(obs => obs.observed);
  assert.ok(
    observed.some(entry => entry.target === env.navEl && entry.options?.box === 'border-box'),
  );
  assert.ok(
    observed.some(entry => entry.target === env.headerEl && entry.options?.box === 'border-box'),
  );
  assert.ok(
    observed.some(entry => entry.target === env.authBarEl && entry.options?.box === 'border-box'),
  );

  // iOS LIFF resolves safe-area-inset-bottom = 34px after initial script execution.
  env.navState.height = 104;
  env.navState.paddingBottom = '42px';
  env.fireResizeObservers();
  assert.equal(env.props.get('--nav-h'), '70px');

  // Auth bar appearing pushes the header down; sena-auth-change updates --head-h.
  env.headerState.bottom = 113;
  env.fireWindowEvent('sena-auth-change');
  assert.equal(env.props.get('--head-h'), '113px');
});

test('opening from #booking then tapping bills scrolls before locking body and syncs bounds', () => {
  const env = loadShell({
    href: 'https://sena.example/court#booking',
    activeTab: 'booking',
    navHeight: 104,
    navPaddingBottom: '42px',
    navPadBase: '8px',
    headerBottom: 65,
  });

  assert.equal(env.frameEl.src, '');
  assert.equal(env.rootClasses.has('bills-open'), false);

  env.fireWindowEvent('resize');
  assert.equal(env.props.get('--nav-h'), '70px');
  assert.equal(env.props.has('--head-h'), false);

  env.events.length = 0;
  env.billsTab.click();

  assert.equal(env.props.get('--nav-h'), '70px');
  assert.equal(env.props.get('--head-h'), '65px');
  assert.equal(env.frameEl.src, '/billing.html');
  assert.equal(env.rootClasses.has('bills-open'), true);

  const scrollIdx = env.events.findIndex(e => e.type === 'scrollTo' && e.top === 0);
  const lockIdx = env.events.findIndex(e => e.type === 'class:add' && e.name === 'bills-open');
  assert.ok(scrollIdx !== -1 && lockIdx !== -1 && scrollIdx < lockIdx);
});

test('switching club inside embedded bills syncs parent court header and honors unsaved-edit confirmation', async () => {
  const switchCalls = [];
  let switchResult = true;
  const env = loadShell({
    href: 'https://sena.example/court#bills',
    activeTab: 'bills',
    switchClub: async (next, hash) => {
      switchCalls.push({ next, hash });
      return switchResult;
    },
  });

  const cancelled = [];
  const source = { postMessage: (msg, target) => cancelled.push({ msg: { ...msg }, target }) };
  await env.fireWindowEvent('message', {
    origin: 'https://evil.example',
    data: { type: 'bills-club', club: '88' },
    source,
  });
  assert.equal(switchCalls.length, 0);

  await env.fireWindowEvent('message', {
    origin: 'https://sena.example',
    data: { type: 'bills-club', club: '88' },
    source,
  });
  assert.deepEqual(switchCalls, [{ next: '88', hash: 'bills' }]);
  assert.equal(cancelled.length, 0);

  switchResult = false;
  await env.fireWindowEvent('message', {
    origin: 'https://sena.example',
    data: { type: 'bills-club', club: '88' },
    source,
  });
  assert.deepEqual(cancelled, [
    { msg: { type: 'bills-club-cancel' }, target: 'https://sena.example' },
  ]);

  const venueSource = read('./public/venue.js');
  const runVenue = async (href, { dirty = false, confirmResult = true } = {}) => {
    const location = { href, origin: 'https://sena.example' };
    const confirms = [];
    const sandbox = {
      location,
      URL,
      fetch: async () => ({ ok: true, json: async () => ({ canEdit: false }) }),
      Date,
      Error,
      document: { addEventListener() {}, querySelector: () => null },
      SenaConfirm: async opts => {
        confirms.push(opts);
        return confirmResult;
      },
      ...(dirty ? { cloudDirty: true } : {}),
    };
    sandbox.window = sandbox;
    const ctx = vm.createContext(sandbox);
    vm.runInContext(venueSource, ctx);
    return { ctx, location, confirms };
  };

  const to88 = await runVenue('https://sena.example/court#bills');
  assert.equal(await to88.ctx.switchClub('88', 'bills'), true);
  assert.equal(vm.runInContext('leavingClub', to88.ctx), true);
  assert.equal(to88.location.href, '/court?club=88#bills');

  const toSena = await runVenue('https://sena.example/court?club=88#bills');
  assert.equal(await toSena.ctx.switchClub('sena', 'bills'), true);
  assert.equal(toSena.location.href, '/court#bills');

  const aborted = await runVenue('https://sena.example/court#bills', {
    dirty: true,
    confirmResult: false,
  });
  assert.equal(await aborted.ctx.switchClub('88', 'bills'), false);
  assert.equal(aborted.confirms.length, 1);
  assert.equal(vm.runInContext('leavingClub', aborted.ctx), false);
  assert.equal(aborted.location.href, 'https://sena.example/court#bills');

  const billingJs = read('./public/billing.js');
  assert.match(billingJs, /parent\.postMessage\(\{\s*type:\s*'bills-club',\s*club:\s*next\s*\}/);
  assert.match(billingJs, /event\.data\?\.type === 'bills-club-cancel'/);
  assert.match(billingJs, /clubSelect\.value = club;/);
});
