import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from './worker.js';
import { billingLineText, promptPayPayload, prunePaidSlips } from './billing.js';
import { noticeDay, claimNotice } from './line-notices.js';

const origin = 'https://sena.example';
function fixture(t) {
  const db = new DatabaseSync(':memory:');
  const slips = new DatabaseSync(':memory:');
  t.after(() => {
    db.close();
    slips.close();
  });
  db.exec('CREATE TABLE login_attempts(ip TEXT PRIMARY KEY,window INTEGER,attempts INTEGER)');
  const binding = database => ({
    prepare(sql) {
      const stmt = database.prepare(sql);
      let args = [];
      return {
        bind(...values) {
          args = values.map(value =>
            value instanceof ArrayBuffer ? new Uint8Array(value) : value,
          );
          return this;
        },
        first() {
          return stmt.get(...args);
        },
        all() {
          return { results: stmt.all(...args) };
        },
        async run() {
          return { meta: { changes: stmt.run(...args).changes } };
        },
      };
    },
  });
  const env = { ADMIN_KEY: 'test-key', DB: binding(db), SLIPS_DB: binding(slips) };
  const request = (
    path,
    { cookie = '', token, method = 'GET', payload, body, originHeader = origin } = {},
  ) =>
    worker.fetch(
      new Request(origin + path, {
        method,
        headers: {
          Origin: originHeader,
          Cookie: cookie,
          ...(token ? { 'X-Bill-Token': token } : {}),
        },
        body: body ?? (payload ? JSON.stringify(payload) : undefined),
      }),
      env,
    );
  async function login() {
    const response = await request('/api/login', {
      method: 'POST',
      payload: { key: env.ADMIN_KEY },
    });
    assert.equal(response.status, 200);
    return response.headers.get('Set-Cookie').split(';')[0];
  }
  return { db, env, slips, request, login };
}
const draft = {
  date: '2026-10-01',
  court: 80000,
  shuttle: 40001,
  transfer: '0000000000',
  attendees: [
    { name: 'Nut', payer: 'Nut', payerKey: 'member:1' },
    { name: 'Guest', payer: 'Nut', payerKey: 'member:1' },
    { name: 'Bua', payer: 'Bua', payerKey: 'member:2' },
  ],
};
const slip = Uint8Array.of(255, 216, 255, 224, 0, 0, 0, 0, 0, 0, 255, 217);

test('slip submission with a payer token must match the viewed amount and payment revision', async t => {
  const f = fixture(t);
  const cookie = await f.login();
  const { id } = await (
    await f.request('/api/billing', { method: 'POST', payload: draft, cookie })
  ).json();
  const path = '/api/billing?bill=' + id;
  const before = await (await f.request(path, { cookie })).json();
  const token = before.payers[0].token;
  const afterEdit = await f.request(path + '&action=edit', {
    method: 'POST',
    cookie,
    payload: { ...draft, transfer: '0812345678', revision: before.revision },
  });
  assert.equal(afterEdit.status, 200);
  const detail = await (await f.request(path, { token })).json();
  const [payer] = detail.payers;
  assert.equal(payer.amount, before.payers[0].amount);
  const upload = (amount, paymentRevision) =>
    f.request(path + '&action=upload&' + new URLSearchParams({ amount, paymentRevision }), {
      method: 'POST',
      token,
      body: slip,
    });
  assert.equal((await upload(payer.amount, before.paymentRevision)).status, 409);
  assert.equal((await upload(payer.amount - 100, detail.paymentRevision)).status, 409);
  assert.equal(
    (
      await f.request(path + '&action=upload&amount=' + payer.amount, {
        method: 'POST',
        token,
        body: slip,
      })
    ).status,
    409,
  );
  assert.equal((await (await f.request(path, { token })).json()).payers[0].status, 'unpaid');
  assert.equal((await upload(payer.amount, detail.paymentRevision)).status, 200);
});

test('Badbot bill links open the exact original or supplemental bill across both clubs', async t => {
  const f = fixture(t),
    cookie = await f.login();
  const created = [];
  for (const [club, additional] of [
    ['sena', undefined],
    ['sena', 'a'.repeat(32)],
    ['88', undefined],
  ]) {
    const response = await f.request('/api/billing?club=' + club, {
      method: 'POST',
      cookie,
      payload: { ...draft, ...(additional ? { additional } : {}) },
    });
    assert.equal(response.status, 200);
    created.push((await response.json()).id);
  }
  const text = await billingLineText(f.env, 'all', origin);
  const links = [...text.matchAll(/ชำระเงินผ่านลิงก์ด้านล่าง 👇\n(https:\/\/[^\s]+)/g)].map(
    match => match[1],
  );
  assert.equal(links.length, 3);
  assert.equal(new Set(links).size, 3);
  const opened = [];
  for (const link of links) {
    const url = new URL(link);
    assert.match(url.pathname, /^\/b\/[A-Za-z0-9_-]{22}$/);
    const response = await worker.fetch(new Request(link), {});
    assert.equal(response.status, 302);
    const destination = new URL(response.headers.get('Location'));
    assert.equal(destination.origin, origin);
    assert.equal(destination.pathname, '/billing.html');
    const id = destination.searchParams.get('bill');
    opened.push(id);
    const bill = await (await f.request('/api/billing?bill=' + id)).json();
    assert.equal(bill.id, id);
    assert.equal(bill.date, draft.date);
  }
  assert.deepEqual(opened.sort(), created.sort());
  assert.doesNotMatch(text, /billing\.html|#pay=/);
});

test('short bill routes preserve old IDs and reject malformed links', async () => {
  const path = '/b/rfFI1eWeRyKCdK87TA4icw';
  for (const method of ['GET', 'HEAD']) {
    const response = await worker.fetch(new Request(origin + path, { method }), {});
    assert.equal(response.status, 302);
    assert.equal(
      response.headers.get('Location'),
      origin + '/billing.html?bill=adf148d5e59e47228274af3b4c0e2273',
    );
  }
  for (const code of [
    '',
    'abc',
    'a'.repeat(23),
    'a'.repeat(21) + '!',
    'a'.repeat(22),
    '../billing.html',
  ]) {
    const response = await worker.fetch(new Request(origin + '/b/' + code), {
      ASSETS: { fetch: () => new Response('', { status: 404 }) },
    });
    assert.equal(response.status, 404);
  }
  const response = await worker.fetch(new Request(origin + path, { method: 'POST' }), {});
  assert.equal(response.status, 405);
});

test('PromptPay encodes the receiver and amount with the expected checksum', () => {
  assert.equal(
    promptPayPayload('0123456789', 12700),
    '00020101021229370016A0000006770101110113006612345678953037645406127.005802TH6304E848',
  );
  assert.equal(
    promptPayPayload('1111111111111', 1250),
    '00020101021229370016A000000677010111021311111111111115303764540512.505802TH6304E70D',
  );
  assert.equal(promptPayPayload('0123456789', 0), null);
});

test('bill QR serves only the selected outstanding share and refuses a stale amount', async t => {
  const f = fixture(t),
    cookie = await f.login();
  const { id } = await (
    await f.request('/api/billing', { method: 'POST', payload: draft, cookie })
  ).json();
  const path = '/api/billing?bill=' + id;
  const {
    payers: [nut, bua],
  } = await (await f.request(path, { cookie })).json();
  const qr = path + '&action=qr&payer=' + nut.id;
  const result = await f.request(qr + '&amount=' + nut.amount);
  assert.equal(result.headers.get('Content-Type'), 'image/svg+xml');
  assert.match(await result.text(), /<svg/);
  assert.equal((await f.request(qr + '&amount=' + bua.amount)).status, 409);
  assert.equal((await f.request(qr + '&amount=' + nut.amount, { token: bua.token })).status, 404);
  await f.request(path + '&action=cash', {
    method: 'POST',
    cookie,
    payload: { payer: nut.id, revision: 0, received: true },
  });
  assert.equal((await f.request(qr + '&amount=' + nut.amount)).status, 409);
});

test('billing rounds each payer total up to baht, groups guests, and follows older dates in Badbot', async t => {
  const f = fixture(t),
    cookie = await f.login();
  const post = (club, payload = draft) =>
    f.request('/api/billing?club=' + club, { method: 'POST', payload, cookie });
  assert.equal((await f.request('/api/billing', { method: 'POST', payload: draft })).status, 401);
  const { id } = await (await post('sena')).json();
  assert.equal((await (await post('sena')).json()).id, id);
  await post('88', {
    ...draft,
    attendees: [{ name: 'Player 88', payer: 'Player 88', payerKey: 'member:88' }],
  });
  const path = '/api/billing?bill=' + id;
  const publicBill = await (await f.request(path)).json();
  assert.equal(publicBill.people, 3);
  assert.equal(publicBill.total, draft.court + draft.shuttle);
  assert.equal(publicBill.collection, 120200);
  assert.deepEqual(
    publicBill.payers.map(p => p.amount),
    [80100, 40100],
  );
  assert.equal(publicBill.payers[0].shares, 2);
  assert.equal(publicBill.transfer, draft.transfer);
  assert(publicBill.payers.every(p => !p.token && !p.hasSlip));
  assert.match(await billingLineText(f.env, 'all', origin), /OneShot[\s\S]*Nut[\s\S]*Player 88/);
  assert.doesNotMatch(await billingLineText(f.env, 'sena', origin), /Player 88/);
  assert.doesNotMatch(await billingLineText(f.env, '88', origin), /Nut|Bua/);
});

test('only organizers can record and undo cash, without requiring a slip', async t => {
  const f = fixture(t),
    cookie = await f.login();
  const { id } = await (
    await f.request('/api/billing', { method: 'POST', payload: draft, cookie })
  ).json();
  const path = '/api/billing?bill=' + id;
  const {
    payers: [nut, bua],
  } = await (await f.request(path)).json();
  const cash = (payer, received, revision, auth = cookie) =>
    f.request(path + '&action=cash', {
      method: 'POST',
      cookie: auth,
      payload: { payer, received, revision },
    });
  assert.equal((await cash(nut.id, true, 0, '')).status, 401);
  assert.equal((await cash(nut.id, true, 0)).status, 200);
  assert.equal((await cash(bua.id, true, 0)).status, 409);
  assert.equal((await cash(bua.id, true, 1)).status, 200);
  assert.match(await billingLineText(f.env, 'all', origin), /ไม่มีบิลค้าง/);
  const paid = await (await f.request(path, { cookie })).json();
  assert.equal(paid.editable, false);
  assert(paid.payers.every(p => p.status === 'paid' && p.method === 'cash' && !p.hasSlip));
  assert.equal((await cash(nut.id, false, 2)).status, 200);
  assert.match(await billingLineText(f.env, 'all', origin), /Nut/);
});

test('a payer can declare cash; it waits for the organizer and is never paid on its own', async t => {
  const f = fixture(t),
    cookie = await f.login();
  const { id } = await (
    await f.request('/api/billing', { method: 'POST', payload: draft, cookie })
  ).json();
  const path = '/api/billing?bill=' + id;
  const admin = await (await f.request(path, { cookie })).json();
  const [nut, bua] = admin.payers;
  const act = (action, token, auth = '') =>
    f.request(path + '&action=' + action, { method: 'POST', token, cookie: auth, payload: {} });
  // Needs a payer link: anonymous callers and unknown tokens are refused.
  assert.equal((await act('cash-request', undefined)).status, 403);
  assert.equal((await act('cash-request', 'f'.repeat(64))).status, 403);
  // Nut declares cash: status waits for review, nothing is paid, still outstanding.
  assert.equal((await act('cash-request', nut.token)).status, 200);
  let view = await (await f.request(path, { cookie })).json();
  let row = view.payers.find(p => p.id === nut.id);
  assert.deepEqual([row.status, row.method, row.hasSlip], ['review', 'cash', false]);
  assert.equal(view.outstanding, admin.outstanding);
  assert.equal((await f.request(path + '&token=' + nut.token, { token: nut.token })).status, 200);
  // Declaring twice, or paying by slip on top of a pending declaration, is refused.
  assert.equal((await act('cash-request', nut.token)).status, 409);
  assert.equal((await act('upload', nut.token)).status, 409);
  // Nut can take it back; Bua's link never touches Nut's row.
  assert.equal((await act('cash-cancel', nut.token)).status, 200);
  view = await (await f.request(path, { cookie })).json();
  assert.equal(view.payers.find(p => p.id === nut.id).status, 'unpaid');
  assert.equal((await act('cash-cancel', nut.token)).status, 409);
  assert.equal((await act('cash-request', bua.token)).status, 200);
  view = await (await f.request(path, { cookie })).json();
  assert.deepEqual(
    view.payers.map(p => [p.name, p.status]),
    [
      ['Nut', 'unpaid'],
      ['Bua', 'review'],
    ],
  );
  // The organizer confirms receipt (existing control) -> paid by cash; or resets it.
  const confirm = (payer, received, revision) =>
    f.request(path + '&action=cash', {
      method: 'POST',
      cookie,
      payload: { payer, received, revision },
    });
  let revision = view.revision;
  assert.equal((await confirm(bua.id, true, revision)).status, 200);
  view = await (await f.request(path, { cookie })).json();
  row = view.payers.find(p => p.id === bua.id);
  assert.deepEqual([row.status, row.method], ['paid', 'cash']);
  assert.equal((await confirm(bua.id, false, view.revision)).status, 200);
  assert.equal((await act('cash-request', bua.token)).status, 200);
  view = await (await f.request(path, { cookie })).json();
  assert.equal((await confirm(bua.id, false, view.revision)).status, 200);
  view = await (await f.request(path, { cookie })).json();
  assert.equal(view.payers.find(p => p.id === bua.id).status, 'unpaid');
  // A cancelled bill accepts no declarations.
  await f.request(path + '&action=cancel', {
    method: 'POST',
    cookie,
    payload: { revision: view.revision },
  });
  assert.equal((await act('cash-request', nut.token)).status, 409);
});

test('public uploads auto-pay the selected row, slips stay private, and only closed bills are pruned', async t => {
  const f = fixture(t),
    cookie = await f.login();
  const { id } = await (
    await f.request('/api/billing', { method: 'POST', payload: draft, cookie })
  ).json();
  const path = '/api/billing?bill=' + id;
  const read = async () => (await (await f.request(path, { cookie })).json()).payers;
  let [nut, bua] = await read();
  const review = (p, status, note) =>
    f.request(path + '&action=review', {
      method: 'POST',
      cookie,
      payload: { payer: p.id, status, note, receiptId: p.receiptId },
    });
  const upload = (p, body = slip) =>
    f.request(
      path + '&action=upload&payer=' + p.id + '&amount=' + p.amount + '&paymentRevision=0',
      {
        method: 'POST',
        body,
      },
    );
  assert.equal((await review(nut, 'paid')).status, 409);
  assert.equal((await upload({})).status, 403);
  assert.equal((await upload(nut, new Uint8Array(1024 * 1024 + 1))).status, 400);
  assert.equal((await upload({ ...nut, amount: nut.amount - 1 })).status, 409);
  assert.equal((await upload(nut)).status, 200);
  [nut, bua] = await read();
  assert.equal(nut.status, 'paid');
  const privatePath = path + '&action=slip&payer=' + nut.id;
  assert.equal((await f.request(privatePath)).status, 403);
  assert.equal((await f.request(privatePath, { token: bua.token })).status, 404);
  const privateSlip = await f.request(privatePath, { token: nut.token });
  assert.equal(privateSlip.headers.get('Content-Type'), 'image/jpeg');
  assert.deepEqual(new Uint8Array(await privateSlip.arrayBuffer()), slip);
  assert.equal((await f.request(privatePath, { cookie })).status, 200);
  assert.equal(
    (await f.request(path + '&action=edit', { method: 'POST', payload: draft, cookie })).status,
    409,
  );
  assert.equal((await upload(nut)).status, 409);
  const countSlips = () => f.slips.prepare('SELECT COUNT(*) AS count FROM bill_slips').get().count;
  assert.equal(countSlips(), 1);
  assert.equal((await review(nut, 'rejected', 'กรุณาตรวจชื่อ')).status, 200);
  assert.equal((await read())[0].status, 'rejected');
  assert.equal((await upload(nut)).status, 200);
  assert.equal(countSlips(), 1);
  assert.doesNotMatch(await billingLineText(f.env, 'all', origin), /Nut/);
  await prunePaidSlips(f.env);
  assert.equal(countSlips(), 1);
  const fill = f.slips.prepare('INSERT INTO bill_slips VALUES (?, ?, ?, ?, ?)');
  fill.run('full', 'another-bill', 'image/jpeg', 400_000_000, slip);
  assert.equal((await upload(bua)).status, 507);
  assert.equal((await read())[1].status, 'unpaid');
  f.slips.prepare("DELETE FROM bill_slips WHERE key='full'").run();
  assert.equal((await upload(bua)).status, 200);
  [, bua] = await read();
  assert.equal(bua.status, 'paid');
  assert.match(await billingLineText(f.env, 'all', origin), /ไม่มีบิลค้าง/);
  f.db.prepare('UPDATE bills SET closed_at=? WHERE id=?').run(Date.now() - 29 * 86400000, id);
  await prunePaidSlips(f.env);
  assert.equal(countSlips(), 2);
  f.db.prepare('UPDATE bills SET closed_at=? WHERE id=?').run(Date.now() - 31 * 86400000, id);
  await prunePaidSlips(f.env);
  assert.equal(countSlips(), 0);
  assert.equal((await read())[0].status, 'paid');
  assert.equal((await f.request(privatePath, { cookie })).status, 404);
});

test('organizers can set a default, edit before payment and cancel or restore an existing bill', async t => {
  const f = fixture(t),
    cookie = await f.login();
  const post = (path, payload, auth = cookie) =>
    f.request(path, { method: 'POST', cookie: auth, payload });
  const settings = '/api/billing?action=promptpay';
  const sessions = '/api/billing?action=sessions&date=' + draft.date;
  assert.equal((await post(settings, { promptpay: draft.transfer }, '')).status, 401);
  assert.equal((await post(settings, { promptpay: 'invalid' })).status, 400);
  assert.equal((await post(settings, { promptpay: draft.transfer })).status, 200);
  assert.equal((await (await f.request(sessions, { cookie })).json()).promptpay, draft.transfer);
  const { id } = await (await post('/api/billing', draft)).json();
  const path = '/api/billing?bill=' + id;
  assert.equal((await (await f.request(sessions, { cookie })).json()).existing, id);
  assert.equal(
    (await post(path + '&action=edit', { ...draft, court: 90000, revision: 0 })).status,
    200,
  );
  assert.equal((await post(path + '&action=cancel', { revision: 0 })).status, 409);
  assert.equal((await post(path + '&action=cancel', { revision: 1 })).status, 200);
  assert.deepEqual(await (await f.request(path)).json(), { cancelled: true });
  assert.match(await billingLineText(f.env, 'all', origin), /ไม่มีบิลค้าง/);
  assert.equal((await post(path + '&action=restore', { revision: 2 })).status, 200);
  assert.equal((await (await f.request(path)).json()).court, 90000);
  assert.match(await billingLineText(f.env, 'all', origin), /Nut/);
});

test('a confirmed supplemental bill has a distinct link, displays the same date, and retries safely', async t => {
  const f = fixture(t),
    cookie = await f.login();
  const post = (payload, club = 'sena') =>
    f.request('/api/billing?club=' + club, { method: 'POST', payload, cookie });
  const additional = 'a'.repeat(32);
  assert.equal((await post({ ...draft, additional })).status, 409);
  const first = await (await post(draft)).json();
  assert.deepEqual(await (await post(draft)).json(), { id: first.id, existing: true });
  const extra = await (await post({ ...draft, additional })).json();
  assert.notEqual(extra.id, first.id);
  assert.deepEqual(await (await post({ ...draft, additional })).json(), {
    id: extra.id,
    existing: true,
  });
  const view = await (await f.request('/api/billing?bill=' + extra.id)).json();
  assert.equal(view.date, draft.date);
  assert.equal(view.additional, true);
  assert.match(await billingLineText(f.env, 'sena', origin), /บิลเพิ่มเติม/);
  assert.equal((await post({ ...draft, additional }, '88')).status, 409);
});

test('admin bill list includes per-payer rows but payers and strangers never see other people', async t => {
  const f = fixture(t),
    cookie = await f.login();
  const { id } = await (
    await f.request('/api/billing', { method: 'POST', payload: draft, cookie })
  ).json();
  const list = await (await f.request('/api/billing', { cookie })).json();
  const rows = list.bills[0].payers;
  assert.equal(rows.length, 2);
  for (const row of rows) {
    // id (and receiptId once a slip exists) let the organizer act on a row from the list
    assert.deepEqual(Object.keys(row).sort(), ['amount', 'hasSlip', 'id', 'name', 'status']);
    assert.match(row.id, /^[a-f0-9]+$/);
    assert.equal(row.hasSlip, false);
  }
  assert.deepEqual(rows.map(r => r.name).sort(), ['Bua', 'Nut']);
  assert.equal(list.bills[0].revision, 0);
  assert.equal((await f.request('/api/billing')).status, 401);
  const { payers } = await (await f.request('/api/billing?bill=' + id, { cookie })).json();
  const mine = await (
    await f.request('/api/billing?bill=' + id, { token: payers[0].token })
  ).json();
  assert.equal(mine.payers.length, 1);
});

test('the bills page asks the member API for /api/member/bills, the route that really exists', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('./public/billing.js', import.meta.url), 'utf8');
  assert.match(src, /'\/api\/member\/bills\?club='/);
  assert.doesNotMatch(src, /api\/member\?action=bills/);
  // memberRoute reads its action from the last path segment: ?action=bills would silently return the session JSON.
});

test('the bills tab is an in-page tab (no full reload) and a #roster deep link survives the late admin check', async () => {
  const { readFileSync } = await import('node:fs');
  const read = name => readFileSync(new URL('./public/' + name, import.meta.url), 'utf8');
  const court = read('court.html');
  assert.match(court, /<section id="bills" class="page" hidden>\s*<iframe id="billsFrame"/);
  assert.doesNotMatch(court, /data-href=/);
  // cloud.js reveals the roster tab after the admin check; it must then honour #roster
  assert.match(read('cloud.js'), /location\.hash === '#roster'/);
  // the old numbered "2 โอนแล้ว" step is gone
  assert.doesNotMatch(read('billing.js'), /<b>2<\/b>/);
});

test('"ของฉัน" attaches a slip and declares cash on the home page itself, with no "โอนเสร็จแล้ว?" label', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('./public/billing.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /โอนเสร็จแล้ว/);
  assert.doesNotMatch(src, /จ่ายเงินสดแทน/);
  for (const action of ['mine-slip', 'mine-cash'])
    assert.match(src, new RegExp('data-action="' + action + '"'));
  assert.match(src, /id="mineSlip"/);
});

test('billing #status is a floating toast and copy buttons show inline feedback', async () => {
  const { readFileSync } = await import('node:fs');
  const css = readFileSync(new URL('./public/billing.css', import.meta.url), 'utf8');
  const js = readFileSync(new URL('./public/billing.js', import.meta.url), 'utf8');
  assert.match(css, /#status\s*\{[^}]*position:\s*fixed;/);
  assert.match(css, /body\.nxc:not\(\.embedded\)\s+#status\s*\{[^}]*bottom:\s*calc\(74px/);
  assert.match(css, /#status\.error\s*\{[^}]*pointer-events:\s*auto;/);
  assert.match(css, /button\.is-copied/);
  assert.match(js, /function flashCopied\(button, label = 'คัดลอกแล้ว ✓'\)/);
  assert.match(js, /status\.addEventListener\('click'/);
  assert.match(js, /if \(action === 'mine-copy'\) return copy\(target\.dataset\.value, target\)/);
  assert.match(js, /if \(action === 'copy-promptpay'\) return copy\(bill\.transfer, target\)/);
  assert.match(js, /return copy\(lines\.join\('\\n'\), target\)/);
});

test('slip upload uses preview dialog instead of confirm(), receipt modal has actions, and owner paid row is labelled', async () => {
  const { readFileSync } = await import('node:fs');
  const html = readFileSync(new URL('./public/billing.html', import.meta.url), 'utf8');
  const css = readFileSync(new URL('./public/billing.css', import.meta.url), 'utf8');
  const js = readFileSync(new URL('./public/billing.js', import.meta.url), 'utf8');
  assert.match(html, /<dialog id="slipPreview"/);
  assert.match(html, /id="receiptInfo"/);
  assert.match(html, /id="receiptActions"/);
  assert.match(css, /body\.nxc\.home dialog \.actions button/);
  // embedded bills frame: no iOS bounce (white strip) and a background matching the page
  assert.match(css, /html\.embedded \{[^}]*overscroll-behavior: none;/);
  assert.match(css, /html\.embedded:has\(body\.home\) \{\s*background: #0b1c15;/);
  // pages with the bottom menu draw into the iPhone home-bar area (otherwise LINE shows white there)
  const court = readFileSync(new URL('./public/court.html', import.meta.url), 'utf8');
  for (const page of [html, court])
    assert.match(page, /name="viewport" content="[^"]*viewport-fit=cover/);
  assert.match(js, /function previewSlip\(file, metaText, onRetake\)/);
  assert.match(js, /function openReceiptModal\(blob, ctx = \{\}\)/);
  assert.match(js, /b\.method === 'owner' \? '<small>คนออกเงิน<\/small>'/);
});

test('payments return a group notice; the payment that completes the bill carries a code', async t => {
  const f = fixture(t),
    cookie = await f.login();
  const { id } = await (
    await f.request('/api/billing', { method: 'POST', payload: draft, cookie })
  ).json();
  const path = '/api/billing?bill=' + id;
  const [nut, bua] = (await (await f.request(path, { cookie })).json()).payers;
  const baht = p => (p.amount / 100).toLocaleString('th-TH');
  const day = noticeDay(draft.date);
  let r = await f.request(
    path + '&action=upload&payer=' + nut.id + '&amount=' + nut.amount + '&paymentRevision=0',
    {
      method: 'POST',
      body: slip,
    },
  );
  assert.equal(
    (await r.json()).notice.text,
    `💸 Nut จ่ายบิล ONESHOT ${day} ${baht(nut)} บ. สำเร็จ · จ่ายแล้ว 2/3`,
  );
  r = await f.request(path + '&action=cash', {
    method: 'POST',
    cookie,
    payload: { payer: bua.id, received: true, revision: 1 },
  });
  const text = (await r.json()).notice.text;
  const match = new RegExp(
    `^💵 Bua จ่ายบิล ONESHOT ${day} ${baht(bua)} บ\\. สำเร็จ \\(เงินสด\\) · จ่ายแล้ว 3/3 #([a-z0-9]{5})$`,
  ).exec(text);
  assert.ok(match, text);
  assert.deepEqual(await claimNotice(f.env.DB, match[1]), {
    club: 'sena',
    kind: 'paid',
    payload: { billId: id },
  });
  r = await f.request(path + '&action=cash', {
    method: 'POST',
    cookie,
    payload: { payer: bua.id, received: false, revision: 2 },
  });
  assert.equal(
    (await r.json()).notice.text,
    `↩️ ยกเลิกรับเงินสดของ Bua · บิล ONESHOT ${day} จ่ายแล้ว 2/3`,
  );
});

test('opening a bill returns a group notice with a code; reopening the same day does not', async t => {
  const f = fixture(t),
    cookie = await f.login();
  let r = await f.request('/api/billing', { method: 'POST', payload: draft, cookie });
  const body = await r.json();
  const match = new RegExp(
    `^🧾 เปิดบิล ONESHOT ${noticeDay(draft.date)} · 3 คน · รวม ([\\d,]+) บ\\. #([a-z0-9]{5})$`,
  ).exec(body.notice.text);
  assert.ok(match, body.notice.text);
  assert.deepEqual(await claimNotice(f.env.DB, match[2]), {
    club: 'sena',
    kind: 'bill',
    payload: { billId: body.id },
  });
  r = await f.request('/api/billing', { method: 'POST', payload: draft, cookie });
  assert.equal((await r.json()).notice, undefined);
});

test('organizer changes to a bill announce themselves: edit, cancel and restore', async t => {
  const f = fixture(t),
    cookie = await f.login();
  const { id } = await (
    await f.request('/api/billing', { method: 'POST', payload: draft, cookie })
  ).json();
  const path = '/api/billing?bill=' + id,
    day = noticeDay(draft.date);
  const read = async () => (await f.request(path, { cookie })).json();
  const act = async (action, payload) =>
    (await f.request(path + '&action=' + action, { method: 'POST', cookie, payload })).json();
  let body = await act('edit', { ...draft, court: 90000, revision: (await read()).revision });
  const edited = new RegExp(
    `^✏️ บิล ONESHOT ${day} แก้ยอดแล้ว · 3 คน · รวม ([\\d,]+) บ\\. #([a-z0-9]{5})$`,
  ).exec(body.notice.text);
  assert.ok(edited, body.notice.text);
  assert.deepEqual((await claimNotice(f.env.DB, edited[2])).kind, 'bill');
  body = await act('cancel', { revision: (await read()).revision });
  assert.equal(body.notice.text, `🚫 บิล ONESHOT ${day} ถูกยกเลิก ไม่ต้องโอน`);
  body = await act('restore', { revision: (await read()).revision });
  const restored = new RegExp(
    `^♻️ บิล ONESHOT ${day} เปิดใหม่อีกครั้ง · ค้าง 2 คน #([a-z0-9]{5})$`,
  ).exec(body.notice.text);
  assert.ok(restored, body.notice.text);
  assert.deepEqual(await claimNotice(f.env.DB, restored[1]), {
    club: 'sena',
    kind: 'bill',
    payload: { billId: id },
  });
});

test('organizer changes after payments announce themselves: PromptPay, undo cash, resend slip', async t => {
  const f = fixture(t),
    cookie = await f.login();
  const { id } = await (
    await f.request('/api/billing', { method: 'POST', payload: draft, cookie })
  ).json();
  const path = '/api/billing?bill=' + id,
    day = noticeDay(draft.date);
  const read = async () => (await f.request(path, { cookie })).json();
  const act = async (action, payload) =>
    (await f.request(path + '&action=' + action, { method: 'POST', cookie, payload })).json();
  const [nut, bua] = (await read()).payers;
  await f.request(
    path + '&action=upload&payer=' + nut.id + '&amount=' + nut.amount + '&paymentRevision=0',
    {
      method: 'POST',
      body: slip,
    },
  );
  let body = await act('cash', {
    payer: bua.id,
    received: true,
    revision: (await read()).revision,
  });
  assert.match(body.notice.text, /\(เงินสด\) · จ่ายแล้ว 3\/3 #/);
  const account = { transfer: '0811111111', revision: (await read()).revision };
  // PromptPay only: a bank account number (10 digits not starting with 0) is refused.
  body = await act('edit', { transfer: '1111111111', revision: account.revision });
  assert.match(body.error, /เลขพร้อมเพย์/);
  body = await act('edit', account);
  assert.equal(
    body.notice.text,
    `✏️ บิล ONESHOT ${day} เปลี่ยนบัญชีรับเงิน · ใครยังไม่โอนให้เปิดบิลเพื่อดู QR ใหม่`,
  );
  assert.equal(
    (await act('edit', { ...account, revision: (await read()).revision })).notice,
    undefined,
    'same account, nothing changed',
  );
  body = await act('cash', { payer: bua.id, received: false, revision: (await read()).revision });
  assert.equal(body.notice.text, `↩️ ยกเลิกรับเงินสดของ Bua · บิล ONESHOT ${day} จ่ายแล้ว 2/3`);
  const view = await read();
  body = await act('review', {
    payer: nut.id,
    status: 'rejected',
    note: 'ยอดไม่ตรงกับบิลของ Bua',
    receiptId: view.payers[0].receiptId,
  });
  const rejected = new RegExp(
    `^⚠️ สลิปของ Nut ใช้ไม่ได้ · ให้ส่งใหม่ · บิล ONESHOT ${day} #([a-z0-9]{5})$`,
  ).exec(body.notice.text);
  assert.ok(rejected, body.notice.text);
  assert.doesNotMatch(body.notice.text, /Bua|ยอดไม่ตรง/, 'the reason stays in the app');
  assert.deepEqual(await claimNotice(f.env.DB, rejected[1]), {
    club: 'sena',
    kind: 'resubmit',
    payload: { billId: id, payerId: nut.id },
  });
});

// ---- slip retention (M6): cancelled bills, long-open bills, storage use, clear-now ----
async function billWithSlips(f, cookie, date = '2026-10-01') {
  const { id } = await (
    await f.request('/api/billing', { method: 'POST', payload: { ...draft, date }, cookie })
  ).json();
  const path = '/api/billing?bill=' + id;
  const view = await (await f.request(path, { cookie })).json();
  const pay = p =>
    f.request(
      path +
        '&action=upload&' +
        new URLSearchParams({ amount: p.amount, paymentRevision: view.paymentRevision }),
      { method: 'POST', token: p.token, body: slip },
    );
  return { id, path, view, pay };
}
const slipCount = f => f.slips.prepare('SELECT COUNT(*) AS n FROM bill_slips').get().n;
const payloadOf = (f, id) =>
  JSON.parse(f.db.prepare('SELECT payload FROM bills WHERE id=?').get(id).payload);

test('slips of a cancelled bill are removed 30 days after it was cancelled', async t => {
  const f = fixture(t),
    cookie = await f.login();
  const b = await billWithSlips(f, cookie);
  assert.equal((await b.pay(b.view.payers[0])).status, 200);
  const revision = (await (await f.request(b.path, { cookie })).json()).revision;
  const cancel = await f.request(b.path + '&action=cancel', {
    method: 'POST',
    cookie,
    payload: { revision },
  });
  assert.equal(cancel.status, 200);
  const cancelledAt = payloadOf(f, b.id).cancelledAt;
  assert(Number.isFinite(cancelledAt));
  await prunePaidSlips(f.env, cancelledAt + 29 * 86400000);
  assert.equal(slipCount(f), 1);
  await prunePaidSlips(f.env, cancelledAt + 31 * 86400000);
  assert.equal(slipCount(f), 0);
  assert.equal(
    f.db.prepare('SELECT slips_removed FROM bills WHERE id=?').get(b.id).slips_removed,
    1,
  );
});

test('a cancelled bill without cancelledAt (older data) loses its slips 60 days after its date', async t => {
  const f = fixture(t),
    cookie = await f.login();
  const b = await billWithSlips(f, cookie, '2026-10-01');
  assert.equal((await b.pay(b.view.payers[0])).status, 200);
  const payload = payloadOf(f, b.id);
  payload.cancelled = true;
  f.db.prepare('UPDATE bills SET payload=? WHERE id=?').run(JSON.stringify(payload), b.id);
  await prunePaidSlips(f.env, Date.parse('2026-11-25T12:00:00+07:00'));
  assert.equal(slipCount(f), 1);
  await prunePaidSlips(f.env, Date.parse('2026-12-02T12:00:00+07:00'));
  assert.equal(slipCount(f), 0);
});

test('in a bill still open, a paid row loses its slip after 60 days; the others keep theirs', async t => {
  const f = fixture(t),
    cookie = await f.login();
  const b = await billWithSlips(f, cookie);
  const [nut] = b.view.payers;
  assert.equal((await b.pay(nut)).status, 200);
  const paidAt = payloadOf(f, b.id).payers[0].paidAt;
  await prunePaidSlips(f.env, paidAt + 59 * 86400000);
  assert.equal(slipCount(f), 1);
  // Bua (unpaid) keeps the bill open; a second slip from Bua uploaded later stays.
  const [, bua] = b.view.payers;
  assert.equal((await b.pay(bua)).status, 200);
  const payload = payloadOf(f, b.id);
  payload.payers[1].status = 'review';
  f.db
    .prepare('UPDATE bills SET payload=?, closed_at=NULL WHERE id=?')
    .run(JSON.stringify(payload), b.id);
  await prunePaidSlips(f.env, paidAt + 61 * 86400000);
  assert.equal(slipCount(f), 1);
  const after = payloadOf(f, b.id);
  assert.equal(after.payers[0].slipGone, true);
  assert.equal(after.payers[0].status, 'paid');
  assert.equal(after.payers[1].slipGone, undefined);
  const view = await (await f.request(b.path, { cookie })).json();
  assert.equal(view.payers[0].hasSlip, false);
  assert.equal(view.payers[0].slipExpired, true);
  assert.equal(view.payers[1].hasSlip, true);
  const slipPath = b.path + '&action=slip&payer=' + nut.id;
  assert.equal((await f.request(slipPath, { cookie })).status, 404);
  const reject = await f.request(b.path + '&action=review', {
    method: 'POST',
    cookie,
    payload: { payer: nut.id, status: 'rejected', note: 'x', receiptId: view.payers[0].receiptId },
  });
  assert.equal(reject.status, 409);
});

test('organizers see slip storage use and can clear old slips at once', async t => {
  const f = fixture(t),
    cookie = await f.login();
  const b = await billWithSlips(f, cookie);
  for (const p of b.view.payers) assert.equal((await b.pay(p)).status, 200);
  const list = await (await f.request('/api/billing', { cookie })).json();
  assert.deepEqual(list.slipStorage, { used: slip.length * 2, limit: 400e6 });
  // Not old enough yet: nothing to clear.
  let preview = await (await f.request('/api/billing?action=slip-storage', { cookie })).json();
  assert.deepEqual(preview.prunable, { slips: 0, bytes: 0 });
  f.db.prepare('UPDATE bills SET closed_at=? WHERE id=?').run(Date.now() - 31 * 86400000, b.id);
  preview = await (await f.request('/api/billing?action=slip-storage', { cookie })).json();
  assert.deepEqual(preview.prunable, { slips: 2, bytes: slip.length * 2 });
  assert.equal(slipCount(f), 2);
  assert.equal(
    (await f.request('/api/billing?action=slip-prune', { method: 'POST', payload: {} })).status,
    401,
  );
  const cleared = await (
    await f.request('/api/billing?action=slip-prune', { method: 'POST', payload: {}, cookie })
  ).json();
  assert.deepEqual(cleared.removed, { slips: 2, bytes: slip.length * 2 });
  assert.equal(cleared.used, 0);
  assert.equal(slipCount(f), 0);
});

test('SLIP_STORAGE_MB sets the slip storage cap', async t => {
  const f = fixture(t),
    cookie = await f.login();
  f.env.SLIP_STORAGE_MB = '1';
  const b = await billWithSlips(f, cookie);
  await f.request('/api/billing', { cookie }); // creates the slip table
  f.slips
    .prepare('INSERT INTO bill_slips VALUES (?, ?, ?, ?, ?)')
    .run('big', 'other', 'image/jpeg', 1e6 - 5, slip);
  assert.equal((await b.pay(b.view.payers[0])).status, 507);
  f.env.SLIP_STORAGE_MB = 'oops';
  assert.equal((await b.pay(b.view.payers[0])).status, 200);
});

test('billing shows initial skeleton immediately, sets home class early to avoid flash, and clears skeleton on error', async () => {
  const { readFileSync } = await import('node:fs');
  const html = readFileSync(new URL('./public/billing.html', import.meta.url), 'utf8');
  const css = readFileSync(new URL('./public/billing.css', import.meta.url), 'utf8');
  const js = readFileSync(new URL('./public/billing.js', import.meta.url), 'utf8');

  assert.match(html, /\/billing\.css\?v=20261217-multi-bill/);
  assert.match(html, /\/billing\.js\?v=20261218-oneshot/);
  assert.match(html, /<div id="billing">\s*<div class="bill-skeleton" aria-hidden="true">/);
  assert.match(css, /\.bill-skeleton\s*\{/);
  assert.match(css, /body\.nxc\.home \.bill-sk-primary\s*\{/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)[\s\S]*\.bill-sk\s*\{/);
  assert.match(js, /const isHomeInit = !id && !collect && params\.get\('custom'\) !== 'new';/);
  assert.match(js, /if \(isHomeInit\) document\.body\.classList\.add\('home'\);/);
  assert.match(
    js,
    /async function load\(\) \{\s*picker\.hidden = Boolean\(id\);\s*if \(id\) \{\s*document\.body\.classList\.remove\('home'\);/,
  );
  assert.match(js, /root\.querySelector\('\.bill-skeleton'\)\)\s*root\.innerHTML = ''/);
});

test('multi-bill pay: same-PromptPay QR and single-slip upload close all chosen bills, isolate pruning, and reject only one bill', async t => {
  const f = fixture(t),
    cookie = await f.login();
  f.env.LINE_MEMBER_AUTH_ENABLED = 'true';
  f.env.LINE_LIFF_ID = '2012537788-test';
  // Seed an approved LINE member ("Bomb", player_id = 'p-bomb') and session cookie.
  const { prepareMembers } = await import('./member.js');
  await prepareMembers(f.env.DB);
  const rawToken = 'a'.repeat(64);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(rawToken));
  const tokenHash = [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
  f.db
    .prepare('INSERT INTO member_profiles (user_id, line_name) VALUES (?, ?)')
    .run('Ubomb1', 'Bomb');
  f.db
    .prepare(
      'INSERT INTO member_links (user_id, club, player_id, name, kind, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    )
    .run('Ubomb1', 'sena', 'p-bomb', 'Bomb', 'member', 'approved', new Date().toISOString());
  f.db
    .prepare('INSERT INTO member_sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
    .run(tokenHash, 'Ubomb1', Date.now() + 86400000);
  const memberCookie = `__Host-sena-member=${rawToken}`;

  // Create 2 bills with the same PromptPay (0809441255) and 1 bill with a different PromptPay (0818078414).
  const openBill = async (date, amount, transfer) => {
    const res = await f.request('/api/billing', {
      method: 'POST',
      cookie,
      payload: {
        date,
        court: amount,
        shuttle: 0,
        transfer,
        attendees: [{ name: 'Bomb', payer: 'Bomb', payerKey: 'member:p-bomb' }],
      },
    });
    assert.equal(res.status, 200);
    return (await res.json()).id;
  };
  const bill1 = await openBill('2026-12-15', 15000, '0809441255');
  const bill2 = await openBill('2026-12-16', 31900, '0809441255');
  const billOther = await openBill('2026-12-17', 20000, '0818078414');

  // /api/member/bills returns transfer, paymentRevision, and payerId for grouping.
  const mineRes = await f.request('/api/member/bills?club=sena', { cookie: memberCookie });
  assert.equal(mineRes.status, 200);
  const mine = await mineRes.json();
  const m1 = mine.bills.find(b => b.id === bill1);
  const m2 = mine.bills.find(b => b.id === bill2);
  const m3 = mine.bills.find(b => b.id === billOther);
  assert.equal(m1.transfer, '0809441255');
  assert.equal(m2.transfer, '0809441255');
  assert.equal(m3.transfer, '0818078414');
  assert.ok(m1.payerId && m2.payerId && m3.payerId);

  // Mixing different PromptPay numbers must be rejected (400).
  const mixedItems = `${m1.id}:${m1.payerId}:${m1.amount}:${m1.paymentRevision},${m3.id}:${m3.payerId}:${m3.amount}:${m3.paymentRevision}`;
  const mixedQr = await f.request(`/api/billing?club=sena&action=qr-batch&items=${mixedItems}`, {
    cookie: memberCookie,
  });
  assert.equal(mixedQr.status, 400);

  // Unauthenticated request must be rejected (401).
  const sameItems = `${m1.id}:${m1.payerId}:${m1.amount}:${m1.paymentRevision},${m2.id}:${m2.payerId}:${m2.amount}:${m2.paymentRevision}`;
  assert.equal(
    (await f.request(`/api/billing?club=sena&action=qr-batch&items=${sameItems}`)).status,
    401,
  );

  // Valid same-PromptPay batch QR returns SVG.
  const qrRes = await f.request(`/api/billing?club=sena&action=qr-batch&items=${sameItems}`, {
    cookie: memberCookie,
  });
  assert.equal(qrRes.status, 200);
  assert.equal(qrRes.headers.get('Content-Type'), 'image/svg+xml');
  assert.match(await qrRes.text(), /^<svg/);

  // Stale amount returns 409.
  const wrongAmt = `${m1.id}:${m1.payerId}:99900:${m1.paymentRevision},${m2.id}:${m2.payerId}:${m2.amount}:${m2.paymentRevision}`;
  assert.equal(
    (
      await f.request(`/api/billing?club=sena&action=upload-batch&items=${wrongAmt}`, {
        method: 'POST',
        cookie: memberCookie,
        body: slip,
      })
    ).status,
    409,
  );

  // Upload one slip to pay both bills at once!
  const upRes = await f.request(`/api/billing?club=sena&action=upload-batch&items=${sameItems}`, {
    method: 'POST',
    cookie: memberCookie,
    body: slip,
  });
  assert.equal(upRes.status, 200);
  const upData = await upRes.json();
  assert.equal(upData.count, 2);
  assert.equal(upData.total, 46900);
  assert.match(upData.notice.text, /Bomb จ่ายรวม 2 บิล 469 บ\./);
  // Both bills had only Bomb, so both completed and notice carries billIds: [bill1, bill2].
  const codeMatch = upData.notice.text.match(/#([a-z0-9]{5})$/);
  assert.ok(codeMatch);
  const claimed = await claimNotice(f.env.DB, codeMatch[1]);
  assert.equal(claimed.kind, 'paid');
  assert.deepEqual(claimed.payload.billIds, [bill1, bill2]);

  // Both bills are paid, have separate slip rows in SLIPS_DB, and carry bundle metadata.
  assert.equal(slipCount(f), 2);
  const v1 = await (await f.request(`/api/billing?bill=${bill1}`, { cookie })).json();
  const v2 = await (await f.request(`/api/billing?bill=${bill2}`, { cookie })).json();
  assert.equal(v1.payers[0].status, 'paid');
  assert.equal(v2.payers[0].status, 'paid');
  assert.deepEqual(v1.payers[0].bundle, { count: 2, total: 46900 });
  assert.deepEqual(v2.payers[0].bundle, { count: 2, total: 46900 });

  // Pruning bill1 after 31 days must NOT delete bill2's slip!
  f.db.prepare('UPDATE bills SET closed_at=? WHERE id=?').run(Date.now() - 31 * 86400000, bill1);
  const pruned = await prunePaidSlips(f.env);
  assert.equal(pruned.slips, 1);
  assert.equal(slipCount(f), 1);
  assert.equal(
    (await f.request(`/api/billing?bill=${bill2}&action=slip&payer=${m2.payerId}`, { cookie }))
      .status,
    200,
  );

  // Rejecting bill2 only rejects bill2; bill1 stays paid.
  const rej = await f.request(`/api/billing?bill=${bill2}&action=review`, {
    method: 'POST',
    cookie,
    payload: {
      payer: m2.payerId,
      receiptId: v2.payers[0].receiptId,
      status: 'rejected',
      note: 'ยอดไม่ครบ',
    },
  });
  assert.equal(rej.status, 200);
  const v1After = await (await f.request(`/api/billing?bill=${bill1}`, { cookie })).json();
  const v2After = await (await f.request(`/api/billing?bill=${bill2}`, { cookie })).json();
  assert.equal(v1After.payers[0].status, 'paid');
  assert.equal(v2After.payers[0].status, 'rejected');

  // Re-uploading a single slip for bill2 clears its old bundle metadata.
  const reUp = await f.request(
    `/api/billing?bill=${bill2}&action=upload&payer=${m2.payerId}&amount=${m2.amount}&paymentRevision=${v2After.paymentRevision}`,
    { method: 'POST', cookie: memberCookie, token: v2After.payers[0].token, body: slip },
  );
  assert.equal(reUp.status, 200);
  const v2Final = await (await f.request(`/api/billing?bill=${bill2}`, { cookie })).json();
  assert.equal(v2Final.payers[0].status, 'paid');
  assert.equal(v2Final.payers[0].bundle, undefined);
});
