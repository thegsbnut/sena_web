// public/line-notice.js in a sandbox: send() tells the page whether the group
// message went out, and retries once before giving up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('./public/line-notice.js', import.meta.url), 'utf8');
const LIFF_ID = '2000000000-abcdefgh';
const notice = { text: '🏸 เอ จอง Sena พ. 8 ธ.ค. · ตัวจริง 5/12 #abcde', liffId: LIFF_ID };

// sends: one entry per liff.sendMessages call — true succeeds, an Error rejects.
function load({ ua = 'Mozilla/5.0 Line/26.19.0 LIFF', context = 'group', sends = [true] } = {}) {
  const store = new Map([['LIFF_STORE:' + LIFF_ID + ':accessToken', 'token']]);
  const sent = [],
    reports = [];
  const liff = {
    init: async () => {},
    getContext: () => ({ type: context }),
    permission: { query: async () => ({ state: 'granted' }) },
    sendMessages: async messages => {
      const outcome = sends[sent.length] ?? true;
      sent.push(messages);
      if (outcome instanceof Error) throw outcome;
    },
  };
  const window = {
    liff,
    addEventListener() {},
    sessionStorage: {
      getItem: key => store.get(key) ?? null,
      setItem: (key, value) => store.set(key, value),
    },
  };
  window.parent = window;
  const sandbox = {
    window,
    liff,
    navigator: { userAgent: ua },
    location: { pathname: '/court', search: '', href: 'https://x/court', origin: 'https://x' },
    history: { state: null, replaceState() {} },
    document: { createElement: () => ({}), head: { append() {} } },
    fetch: async (_url, init) => {
      reports.push(JSON.parse(init.body));
      return { ok: true };
    },
    setTimeout: fn => (fn(), 0),
    console: { warn() {}, log() {} },
    Error,
    Promise,
    JSON,
    String,
    Boolean,
  };
  vm.runInNewContext(source, sandbox);
  return { api: window.SenaLineNotice, sent, reports };
}

test('send resolves sent once the message is in the group', async () => {
  const { api, sent, reports } = load();
  assert.deepEqual({ ...(await api.send(notice)) }, { state: 'sent' });
  assert.equal(sent.length, 1);
  assert.deepEqual(
    reports.map(r => r.stage),
    ['sent'],
  );
});

test('a failed send is retried once and reports sent', async () => {
  const { api, sent, reports } = load({ sends: [new TypeError('Failed to fetch'), true] });
  assert.deepEqual({ ...(await api.send(notice)) }, { state: 'sent' });
  assert.equal(sent.length, 2);
  assert.deepEqual(
    reports.map(r => r.stage),
    ['failed', 'sent'],
  );
  assert.equal(reports[1].retry, 1);
});

test('two failures resolve failed without throwing, and a later send can still go out', async () => {
  const { api, sent } = load({
    sends: [new TypeError('Failed to fetch'), new TypeError('Failed to fetch'), true],
  });
  assert.deepEqual({ ...(await api.send(notice)) }, { state: 'failed' });
  assert.equal(sent.length, 2);
  // The player's "send again" button.
  assert.deepEqual({ ...(await api.send(notice)) }, { state: 'sent' });
});

test('outside the LINE app or a group chat nothing is sent', async () => {
  const outside = load({ ua: 'Mozilla/5.0 Chrome/158.0' });
  assert.deepEqual({ ...(await outside.api.send(notice)) }, { state: 'skipped' });
  assert.equal(outside.sent.length, 0);
  const direct = load({ context: 'utou' });
  assert.deepEqual({ ...(await direct.api.send(notice)) }, { state: 'skipped' });
  assert.equal(direct.sent.length, 0);
});

test('the booking dialog shows the group message status with a send-again button', () => {
  const js = readFileSync(new URL('./public/booking.js', import.meta.url), 'utf8');
  assert.match(js, /id="bookingFeedbackNotice"/);
  assert.match(js, /id="bookingFeedbackResend"/);
  assert.match(js, /กำลังแจ้งในกลุ่ม LINE/);
  assert.match(js, /แจ้งในกลุ่ม LINE แล้ว/);
  assert.match(js, /ส่งแจ้งในกลุ่มอีกครั้ง/);
});

test('iframe handoff waits for the parent window delivery result (sent and failed)', async () => {
  const origin = 'https://x';
  function makeFramePair(sends) {
    const parentListeners = [];
    const childListeners = [];
    const parentStore = new Map([['LIFF_STORE:' + LIFF_ID + ':accessToken', 'token']]);
    const sent = [];
    const liff = {
      init: async () => {},
      getContext: () => ({ type: 'group' }),
      permission: { query: async () => ({ state: 'granted' }) },
      sendMessages: async messages => {
        const outcome = sends[sent.length] ?? true;
        sent.push(messages);
        if (outcome instanceof Error) throw outcome;
      },
    };
    const childWin = {
      addEventListener: (type, fn) => type === 'message' && childListeners.push(fn),
      postMessage: (data, targetOrigin) => {
        for (const fn of childListeners) fn({ origin: targetOrigin, data });
      },
    };
    const parentWin = {
      liff,
      addEventListener: (type, fn) => type === 'message' && parentListeners.push(fn),
      postMessage: (data, targetOrigin) => {
        for (const fn of parentListeners) fn({ origin: targetOrigin, data, source: childWin });
      },
      sessionStorage: {
        getItem: key => parentStore.get(key) ?? null,
        setItem: (key, value) => parentStore.set(key, value),
      },
    };
    parentWin.parent = parentWin;
    childWin.parent = parentWin;
    const base = {
      navigator: { userAgent: 'Mozilla/5.0 Line/26.19.0 LIFF' },
      location: { pathname: '/court', search: '', href: origin + '/court', origin },
      history: { state: null, replaceState() {} },
      document: { createElement: () => ({}), head: { append() {} } },
      fetch: async () => ({ ok: true }),
      setTimeout: (fn, ms) => (ms >= 10000 ? 0 : (fn(), 0)),
      clearTimeout() {},
      console: { warn() {}, log() {} },
      Error,
      Promise,
      Map,
      JSON,
      String,
      Boolean,
    };
    vm.runInNewContext(source, { ...base, window: parentWin, liff });
    vm.runInNewContext(source, {
      ...base,
      window: childWin,
      location: { pathname: '/billing.html', search: '', href: origin + '/billing.html', origin },
    });
    return { childApi: childWin.SenaLineNotice, sent };
  }
  const ok = makeFramePair([true]);
  assert.deepEqual({ ...(await ok.childApi.send(notice)) }, { state: 'sent' });
  assert.equal(ok.sent.length, 1);

  const err = makeFramePair([new Error('net'), new Error('net')]);
  assert.deepEqual({ ...(await err.childApi.send(notice)) }, { state: 'failed' });
  assert.equal(err.sent.length, 2);
});

test('the billing page preloads LINE SDK on slip preview and shows notice status with resend', () => {
  const html = readFileSync(new URL('./public/billing.html', import.meta.url), 'utf8');
  const js = readFileSync(new URL('./public/billing.js', import.meta.url), 'utf8');
  assert.match(html, /id="paymentFeedback"/);
  assert.match(html, /id="paymentFeedbackNotice"/);
  assert.match(html, /id="paymentFeedbackResend"/);
  assert.match(js, /function previewSlip[\s\S]*?SenaLineNotice\?\.preload\(\)/);
  assert.match(js, /กำลังแจ้งในกลุ่ม LINE/);
  assert.match(js, /แจ้งในกลุ่ม LINE แล้ว/);
  assert.match(js, /showPaymentFeedback\(/);
  assert.match(js, /บันทึกรับเงินสดแล้ว · จ่ายแล้ว/);
});

test('withdrawal preloads LINE SDK and shows the group message status dialog', () => {
  const js = readFileSync(new URL('./public/booking.js', import.meta.url), 'utf8');
  assert.match(js, /function showCancellation[\s\S]*?SenaLineNotice\?\.preload\(\)/);
  assert.match(js, /ถอนชื่อสำเร็จ ✓/);
  assert.match(js, /doneLabel:\s*'ถอนชื่อสำเร็จแล้ว'/);
});

test('PC / external browser shows top notice banner and manual LINE share/copy box when notice is skipped', () => {
  const js = readFileSync(new URL('./public/booking.js', import.meta.url), 'utf8');
  const css = readFileSync(new URL('./public/booking.css', import.meta.url), 'utf8');
  const html = readFileSync(new URL('./public/court.html', import.meta.url), 'utf8');
  assert.match(html, /\/booking\.css\?v=20261217-pc-share/);
  assert.match(html, /\/booking\.js\?v=20261217-pc-share/);
  assert.match(js, /id="bookingPcNotice"/);
  assert.match(js, /id="bookingFeedbackManual"/);
  assert.match(js, /id="bookingFeedbackShare"/);
  assert.match(js, /id="bookingFeedbackCopy"/);
  assert.match(js, /state === 'skipped' && delivery\.notice\?\.text/);
  assert.match(js, /https:\/\/line\.me\/R\/share\?text=/);
  assert.match(css, /\.booking-pc-banner\s*\{/);
  assert.match(css, /\.booking-feedback-manual\s*\{/);
  assert.match(css, /\.booking-share-line\s*\{/);
});
