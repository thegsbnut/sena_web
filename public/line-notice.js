// Post a booking/withdrawal/payment notice into the LINE group the page was
// opened from, in the player's own name (liff.sendMessages: free, no OA quota).
// The LINE SDK is never loaded with the page: preload() starts fetching it when
// the player taps a button, and send() runs after the action already succeeded.
// A failed send is retried once; send() resolves to { state } (sent / failed /
// skipped / handed-off) so the page can tell the player whether the group saw
// it. It never rejects; the booking or payment is never affected.
(() => {
  if (window.SenaLineNotice) return;
  const inLine = /\bLine\//i.test(navigator.userAgent);
  const framed = window.parent !== window;
  const sdkUrl = 'https://static.line-scdn.net/liff/edge/2/sdk.js';
  let sdk = null,
    ready = null;
  function loadSdk() {
    sdk ||= window.liff
      ? Promise.resolve()
      : new Promise((resolve, reject) => {
          const script = document.createElement('script');
          script.src = sdkUrl;
          script.onload = resolve;
          script.onerror = () => {
            sdk = null;
            reject(Error('LINE SDK did not load'));
          };
          document.head.append(script);
        });
    return sdk;
  }
  function preload() {
    if (!inLine) return;
    if (framed) return window.parent.postMessage({ senaNoticePreload: true }, location.origin);
    loadSdk().catch(error => console.warn('line-notice', error));
  }
  const storage = () => {
    try {
      return window.sessionStorage;
    } catch {
      return null;
    }
  };
  // liff.init() without credentials sends the page to LINE Login with this URL as
  // the redirect, which LINE rejects (400) because /court is not the LIFF endpoint.
  // So init only with credentials: the SDK's own store, or the ones liff.js kept
  // from the LIFF launch (put back in the hash just for init). Otherwise skip.
  // Inside LINE the SDK keeps its token in sessionStorage under this exact key.
  const hasToken = liffId => Boolean(storage()?.getItem('LIFF_STORE:' + liffId + ':accessToken'));
  async function init(liffId) {
    if (hasToken(liffId)) return liff.init({ liffId });
    const launch = storage()?.getItem('sena-liff-launch');
    if (!launch) throw Error('No LIFF credentials on this page');
    const original = location.href;
    history.replaceState(history.state, '', location.pathname + location.search + launch);
    try {
      await liff.init({ liffId });
    } finally {
      history.replaceState(history.state, '', original);
    }
  }
  // Where each send ends up goes to the server log (stage + LINE's error text, no
  // names or message text), so a notice that never reached the group can be traced.
  function report(notice, stage, detail = {}, retry = 0) {
    try {
      fetch('/api/line/notice-report', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          stage,
          kind: String(notice?.text || '')
            .split(' ')[0]
            .slice(0, 4),
          page: location.pathname,
          ...(retry ? { retry } : {}),
          ...detail,
        }),
        keepalive: true,
      }).catch(() => {});
    } catch {}
  }
  // Resolves to the stage it ended at: 'sent' or why it was skipped; throws on failure.
  async function deliver(notice, retry) {
    let stage = 'credentials';
    const skip = (why, detail) => (report(notice, why, detail, retry), why);
    if (!hasToken(notice.liffId) && !storage()?.getItem('sena-liff-launch'))
      return skip('no-credentials');
    try {
      stage = 'sdk';
      await loadSdk();
      stage = 'init';
      ready ||= init(notice.liffId).catch(error => {
        ready = null;
        throw error;
      });
      await ready;
      stage = 'context';
      const context = liff.getContext()?.type || 'none';
      if (!['group', 'room'].includes(context)) return skip('not-group', { context });
      stage = 'permission';
      const permission = await liff.permission.query('chat_message.write');
      if (permission.state !== 'granted')
        return skip('no-permission', { permission: permission.state });
      stage = 'send';
      await liff.sendMessages([{ type: 'text', text: notice.text }]);
      report(notice, 'sent', {}, retry);
      return 'sent';
    } catch (error) {
      report(
        notice,
        'failed',
        {
          at: stage,
          error: String(error?.code || error?.name || '') + ' ' + String(error?.message || error),
        },
        retry,
      );
      throw error;
    }
  }
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  // Resolves to { state }: 'sent', 'failed' (after one retry), or 'skipped' (not in
  // the LINE app, not a group chat, no credentials or permission). Inside an iframe
  // (the bills tab), hands off to the parent window and waits for its result.
  let nextReplyId = 0;
  const pendingReplies = new Map();
  async function send(notice) {
    if (!inLine || !notice?.text || !notice.liffId) return { state: 'skipped' };
    // The bills tab is an iframe; LIFF only works in the top-level page.
    if (framed) {
      const id = ++nextReplyId;
      return new Promise(resolve => {
        const timer = setTimeout(() => {
          if (!pendingReplies.delete(id)) return;
          resolve({ state: 'failed' });
        }, 20000);
        pendingReplies.set(id, result => {
          clearTimeout(timer);
          resolve(result || { state: 'failed' });
        });
        window.parent.postMessage({ senaNotice: notice, senaNoticeId: id }, location.origin);
      });
    }
    for (let retry = 0; ; retry++)
      try {
        return { state: (await deliver(notice, retry)) === 'sent' ? 'sent' : 'skipped' };
      } catch (error) {
        console.warn('line-notice', error);
        if (retry >= 1) return { state: 'failed' };
        await pause(1500);
      }
  }
  window.addEventListener('message', event => {
    if (event.origin !== location.origin) return;
    if (framed) {
      const done = event.data?.senaNoticeId && pendingReplies.get(event.data.senaNoticeId);
      if (done && event.data?.senaNoticeResult) {
        pendingReplies.delete(event.data.senaNoticeId);
        done(event.data.senaNoticeResult);
      }
      return;
    }
    if (event.data?.senaNoticePreload) preload();
    if (event.data?.senaNotice) {
      const replyId = event.data.senaNoticeId;
      const source = event.source;
      send(event.data.senaNotice).then(result => {
        if (replyId && source && typeof source.postMessage === 'function')
          source.postMessage({ senaNoticeId: replyId, senaNoticeResult: result }, location.origin);
      });
    }
  });
  window.SenaLineNotice = { preload, send };
})();
