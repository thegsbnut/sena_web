import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseSlipDate,
  normalizeRef,
  isUsableRef,
  validateReading,
  judgeSlip,
  readSlip,
  slipAiEnabled,
  bangkokDate,
  DEFAULT_MODEL,
  checkSlip,
  slipChecksFor,
  pruneSlipChecks,
} from './slip-check.js';
import worker from './worker.js';
import './public/slip-check-text.js';

const now = new Date('2026-11-12T05:00:00Z');

test('parseSlipDate reads every format seen on real slips', () => {
  for (const [text, want] of [
    ['10 Nov 2026 12:29:04', '2026-11-10'],
    ['25 Mar 25, 13:13', '2025-03-25'],
    ['12 พ.ย. 69 11:30 น.', '2026-11-12'],
    ['10 พ.ย. 69, 12:13 น.', '2026-11-10'],
    ['01 ม.ค. 2567 12:00:00', '2024-01-01'],
    ['12 พฤศจิกายน 2569', '2026-11-12'],
    ['12/11/2569', '2026-11-12'],
    ['12/11/2026', '2026-11-12'],
  ])
    assert.equal(parseSlipDate(text, now), want, text);
});

test('parseSlipDate rejects junk and implausible years', () => {
  for (const text of ['', 'สวัสดี', '31 Feb 2026', '02 พ.ย. 2565'])
    assert.equal(parseSlipDate(text, now), null, text);
});

test('normalizeRef treats I/l/1 and O/0 alike', () => {
  assert.equal(
    normalizeRef('202211022XMj8r6IlId6H8WNs'),
    normalizeRef('202211022XMJ8r6I11d6H8WNs'),
  );
  assert.equal(normalizeRef(' KSA 0000-0001078339102 '), 'ksa00000001078339102');
});

test('isUsableRef rejects short and repeated refs', () => {
  for (const ref of ['987654', '0'.repeat(32), '1111111111']) assert.equal(isUsableRef(ref), false);
  assert.equal(isUsableRef('ksa00000001078339102'), true);
});

test('validateReading normalizes a good reading', () => {
  assert.deepEqual(
    validateReading({ is_transfer_slip: true, amount: 200, date_text: '12 พ.ย. 69', ref: 'A' }),
    { isSlip: true, amountSatang: 20000, dateText: '12 พ.ย. 69', ref: 'A' },
  );
  assert.equal(
    validateReading({ is_transfer_slip: true, amount: '1,000.00' }).amountSatang,
    100000,
  );
});

test('validateReading refuses implausible amounts and shapes', () => {
  for (const amount of [0, -5, 'abc', 2e9, null])
    assert.equal(
      validateReading({ is_transfer_slip: true, amount }).amountSatang,
      null,
      String(amount),
    );
  assert.equal(validateReading({ is_transfer_slip: false, amount: 5 }).isSlip, false);
  for (const raw of [undefined, 'text', [1, 2]])
    assert.deepEqual(validateReading(raw), {
      isSlip: false,
      amountSatang: null,
      dateText: null,
      ref: null,
    });
  assert.equal(
    validateReading({ is_transfer_slip: true, amount: 1, date_text: 'x'.repeat(100) }).dateText,
    null,
  );
});

test('judgeSlip picks the right labels', () => {
  const base = { isSlip: true, amountSatang: 20000, dateText: '12 พ.ย. 69', ref: null };
  const ctx = { amountSatang: 20000, uploadDate: '2026-11-12', duplicate: null, now };
  const codes = (reading, extra = {}) => judgeSlip(reading, { ...ctx, ...extra }).map(r => r.code);
  assert.deepEqual(judgeSlip(base, ctx), [{ code: 'ok' }]);
  assert.deepEqual(judgeSlip({ ...base, amountSatang: 12000 }, ctx), [
    { code: 'amount_mismatch', slipSatang: 12000, billSatang: 20000 },
  ]);
  assert.deepEqual(codes({ ...base, amountSatang: 20001 }), ['amount_mismatch']);
  assert.deepEqual(judgeSlip({ ...base, dateText: '03 พ.ย. 69' }, ctx), [
    { code: 'old_date', slipDate: '2026-11-03', uploadDate: '2026-11-12', days: 3 },
  ]);
  assert.deepEqual(codes({ ...base, dateText: '13 พ.ย. 69' }), ['ok']);
  assert.deepEqual(codes({ ...base, dateText: null }), ['date_unreadable']);
  const duplicate = { billDate: '2026-11-05', payerName: 'สมหญิง' };
  assert.deepEqual(judgeSlip(base, { ...ctx, duplicate }), [
    { code: 'duplicate_ref', billDate: '2026-11-05', payerName: 'สมหญิง' },
  ]);
  assert.deepEqual(codes({ ...base, amountSatang: 100, dateText: '03 พ.ย. 69' }, { duplicate }), [
    'amount_mismatch',
    'old_date',
    'duplicate_ref',
  ]);
  assert.deepEqual(codes({ ...base, isSlip: false }, { duplicate }), ['unreadable']);
  assert.deepEqual(judgeSlip({ ...base, isSlip: false }, ctx), [
    { code: 'unreadable', why: 'not_slip' },
  ]);
  assert.deepEqual(judgeSlip({ ...base, amountSatang: null }, ctx), [
    { code: 'unreadable', why: 'amount' },
  ]);
});

const png = Uint8Array.of(137, 80, 78, 71, 1, 2, 3);
const fakeAi = answer => {
  const calls = [];
  return { calls, run: async (model, input) => (calls.push({ model, input }), answer) };
};
const good = { is_transfer_slip: true, amount: 50, date_text: '12 พ.ย. 69', ref: 'r' };
const goodReading = { isSlip: true, amountSatang: 5000, dateText: '12 พ.ย. 69', ref: 'r' };

test('readSlip sends the image and strict instructions to the configured model', async () => {
  const AI = fakeAi({ response: good });
  await readSlip({ AI }, png, 'image/png');
  const { model, input } = AI.calls[0];
  assert.equal(model, '@cf/meta/llama-4-scout-17b-16e-instruct');
  assert.equal(DEFAULT_MODEL, model);
  assert.equal(input.temperature, 0);
  const [instruction, image] = input.messages[0].content;
  assert.equal(instruction.type, 'text');
  assert.match(instruction.text, /date_text/);
  assert.match(image.image_url.url, /^data:image\/png;base64,/);
  await readSlip({ AI, SLIP_AI_MODEL: 'x' }, png, 'image/png');
  assert.equal(AI.calls[1].model, 'x');
});

test('readSlip understands every response shape the platform returns', async () => {
  const json = JSON.stringify(good);
  for (const answer of [
    { response: good },
    { response: json },
    { choices: [{ message: { content: json } }] },
    { response: 'ได้เลย ' + json + ' ขอบคุณ' },
  ])
    assert.deepEqual(await readSlip({ AI: fakeAi(answer) }, png, 'image/png'), goodReading);
});

test('readSlip treats garbage as not a slip and lets AI failures surface', async () => {
  assert.equal(
    (await readSlip({ AI: fakeAi({ response: 'ขออภัย' }) }, png, 'image/png')).isSlip,
    false,
  );
  const AI = { run: async () => Promise.reject(new Error('quota')) };
  await assert.rejects(readSlip({ AI }, png, 'image/png'), /quota/);
});

test('slipAiEnabled needs the switch, the AI binding and the database', () => {
  const full = { SLIP_AI_ENABLED: 'true', AI: {}, DB: {} };
  assert.equal(slipAiEnabled(full), true);
  for (const broken of [
    { ...full, SLIP_AI_ENABLED: 'false' },
    { ...full, SLIP_AI_ENABLED: undefined },
    { ...full, AI: undefined },
    { ...full, DB: undefined },
  ])
    assert.equal(slipAiEnabled(broken), false);
});

// ---- storage and wiring tests: in-memory D1 stand-ins, as in test-billing.mjs ----
const origin = 'https://sena.example';
const draft = {
  date: '2026-10-01',
  court: 80000,
  shuttle: 40001,
  transfer: '0000000000',
  attendees: [
    { name: 'Nut', payer: 'Nut', payerKey: 'member:1' },
    { name: 'Bua', payer: 'Bua', payerKey: 'member:2' },
  ],
};
const jpeg = Uint8Array.of(255, 216, 255, 224, 0, 0, 0, 0, 0, 0, 255, 217);
const checkedAt = new Date('2026-11-12T05:00:00Z');

function fixture(t, { enabled = true } = {}) {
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
          args = values.map(v => (v instanceof ArrayBuffer ? new Uint8Array(v) : v));
          return this;
        },
        first: () => stmt.get(...args),
        all: () => ({ results: stmt.all(...args) }),
        run: async () => ({ meta: { changes: stmt.run(...args).changes } }),
      };
    },
  });
  const f = { db, slips, pending: [], ai: { calls: 0, answer: () => ({ response: good }) } };
  f.env = {
    ADMIN_KEY: 'test-key',
    DB: binding(db),
    SLIPS_DB: binding(slips),
    SLIP_AI_ENABLED: enabled ? 'true' : 'false',
    AI: {
      run: async (...args) => {
        f.ai.calls++;
        return f.ai.answer(...args);
      },
    },
  };
  const ctx = { waitUntil: p => f.pending.push(p) };
  f.settle = async () => {
    await Promise.all(f.pending.splice(0));
  };
  f.request = (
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
      f.env,
      ctx,
    );
  f.login = async () => {
    const response = await f.request('/api/login', {
      method: 'POST',
      payload: { key: 'test-key' },
    });
    return response.headers.get('Set-Cookie').split(';')[0];
  };
  f.newBill = async () => {
    const cookie = await f.login();
    const { id } = await (
      await f.request('/api/billing', { method: 'POST', payload: draft, cookie })
    ).json();
    const row = db.prepare('SELECT * FROM bills WHERE id=?').get(id);
    return { id, cookie, row, payers: JSON.parse(row.payload).payers };
  };
  return f;
}
const slipAnswer = (payer, extra = {}) => ({
  // payer.amount is stored in satang; slips show baht
  response: { ...good, amount: payer.amount / 100, date_text: '10 พ.ย. 69', ...extra },
});
const args = (bill, payer, slipKey) => ({
  bill: bill.row,
  payer,
  slipKey,
  bytes: jpeg,
  contentType: 'image/jpeg',
  now: checkedAt,
});

test('checkSlip stores a done row without touching the bill', async t => {
  const f = fixture(t);
  const bill = await f.newBill();
  const [nut] = bill.payers;
  f.ai.answer = () => slipAnswer(nut);
  await checkSlip(f.env, args(bill, nut, 'k1'));
  const row = f.db.prepare('SELECT * FROM slip_checks WHERE slip_key=?').get('k1');
  assert.equal(row.state, 'done');
  assert.deepEqual(JSON.parse(row.labels), [{ code: 'ok' }]);
  assert.equal(row.read_amount, nut.amount);
  assert.equal(row.read_date, '2026-11-10');
  const after = f.db.prepare('SELECT revision, payload FROM bills WHERE id=?').get(bill.id);
  assert.equal(after.revision, bill.row.revision);
  assert.equal(after.payload, bill.row.payload);
});

test('checkSlip records an error row and never throws when the AI fails', async t => {
  const f = fixture(t);
  const bill = await f.newBill();
  f.ai.answer = () => Promise.reject(new Error('quota'));
  await checkSlip(f.env, args(bill, bill.payers[0], 'k1'));
  assert.equal(f.db.prepare('SELECT state FROM slip_checks').get().state, 'error');
});

test('duplicate refs flag other payers but never the same payer re-sending', async t => {
  const f = fixture(t);
  const bill = await f.newBill();
  const [nut, bua] = bill.payers;
  const reasons = key =>
    JSON.parse(f.db.prepare('SELECT labels FROM slip_checks WHERE slip_key=?').get(key).labels);
  f.ai.answer = () => slipAnswer(nut, { ref: 'KSA00000001078339102' });
  await checkSlip(f.env, args(bill, nut, 'k1'));
  f.ai.answer = () => slipAnswer(nut, { ref: 'KSA00000001078339102' });
  await checkSlip(f.env, args(bill, nut, 'k2'));
  assert.deepEqual(reasons('k2'), [{ code: 'ok' }]);
  f.ai.answer = () => slipAnswer(bua, { ref: 'KSA0000000I078339102' });
  await checkSlip(f.env, args(bill, bua, 'k3'));
  assert.deepEqual(reasons('k3'), [
    { code: 'duplicate_ref', billDate: '2026-10-01', payerName: 'Nut' },
  ]);
  f.ai.answer = () => slipAnswer(nut, { ref: '987654' });
  await checkSlip(f.env, args(bill, nut, 'k4'));
  f.ai.answer = () => slipAnswer(bua, { ref: '987654' });
  await checkSlip(f.env, args(bill, bua, 'k5'));
  assert.deepEqual(reasons('k5'), [{ code: 'ok' }]);
});

test('slipChecksFor returns known keys only', async t => {
  const f = fixture(t);
  const bill = await f.newBill();
  const [nut] = bill.payers;
  f.ai.answer = () => slipAnswer(nut);
  await checkSlip(f.env, args(bill, nut, 'k1'));
  const found = await slipChecksFor(f.env.DB, ['k1', 'missing']);
  assert.deepEqual([...found.keys()], ['k1']);
  assert.deepEqual(found.get('k1'), {
    state: 'done',
    reasons: [{ code: 'ok' }],
    readAmount: nut.amount,
    readDate: '2026-11-10',
    checkedAt: checkedAt.getTime(),
  });
});

test('pruneSlipChecks drops rows older than 180 days only', async t => {
  const f = fixture(t);
  const bill = await f.newBill();
  const [nut] = bill.payers;
  f.ai.answer = () => slipAnswer(nut);
  await checkSlip(f.env, args(bill, nut, 'seed'));
  const now = Date.UTC(2027, 5, 1),
    day = 86400000;
  const add = f.db.prepare(
    "INSERT INTO slip_checks (slip_key,club,bill_id,payer_id,state,checked_at) VALUES (?, 'sena', 'b', 'p', 'done', ?)",
  );
  add.run('old', now - 181 * day);
  add.run('recent', now - 179 * day);
  await pruneSlipChecks(f.env, now);
  const keys = f.db.prepare('SELECT slip_key FROM slip_checks ORDER BY slip_key').all();
  assert.deepEqual(
    keys.map(r => r.slip_key),
    ['recent'],
  );
});

const THAI_ABBR = [
  'ม.ค.',
  'ก.พ.',
  'มี.ค.',
  'เม.ย.',
  'พ.ค.',
  'มิ.ย.',
  'ก.ค.',
  'ส.ค.',
  'ก.ย.',
  'ต.ค.',
  'พ.ย.',
  'ธ.ค.',
];
// The worker stamps uploads with the real clock, so integration slips are dated today (Bangkok).
const todayThai = () => {
  const d = new Date(Date.now() + 7 * 3600e3);
  return `${d.getUTCDate()} ${THAI_ABBR[d.getUTCMonth()]} ${String(d.getUTCFullYear() + 543).slice(-2)}`;
};

// ---- integration through the worker: the real upload and organizer routes ----
async function withUpload(f) {
  const bill = await f.newBill();
  const path = '/api/billing?bill=' + bill.id;
  const read = async () => (await (await f.request(path, { cookie: bill.cookie })).json()).payers;
  const [nut, bua] = await read();
  f.ai.answer = () => slipAnswer(nut, { date_text: todayThai() });
  const upload = (p = nut) =>
    f.request(
      path + '&action=upload&payer=' + p.id + '&amount=' + p.amount + '&paymentRevision=0',
      {
        method: 'POST',
        body: jpeg,
      },
    );
  return { ...bill, path, read, nut, bua, upload };
}

test('upload stays paid at once and the check appears for the organizer', async t => {
  const f = fixture(t);
  const b = await withUpload(f);
  assert.equal((await b.upload()).status, 200);
  assert.equal((await b.read())[0].status, 'paid');
  await f.settle();
  const [nut] = await b.read();
  assert.equal(nut.aiCheck.state, 'done');
  assert.deepEqual(nut.aiCheck.reasons, [{ code: 'ok' }]);
});

test('the organizer bill list carries the check and last court/shuttle amounts', async t => {
  const f = fixture(t);
  const b = await withUpload(f);
  await b.upload();
  await f.settle();
  const list = await (await f.request('/api/billing?club=sena', { cookie: b.cookie })).json();
  const row = list.bills[0];
  assert.equal(typeof row.court, 'number');
  assert.equal(typeof row.shuttle, 'number');
  assert.equal(row.payers.find(p => p.id === b.nut.id).aiCheck.state, 'done');
  assert.equal(row.payers.find(p => p.id === b.bua.id).aiCheck, undefined);
});

test('players never receive aiCheck', async t => {
  const f = fixture(t);
  const b = await withUpload(f);
  await b.upload();
  await f.settle();
  for (const opts of [{}, { token: b.nut.token }, { token: b.nut.token, cookie: b.cookie }]) {
    const text = await (await f.request(b.path, opts)).text();
    assert.doesNotMatch(text, /aiCheck/);
  }
});

test('AI failure leaves the payment intact', async t => {
  const f = fixture(t);
  const b = await withUpload(f);
  f.ai.answer = () => Promise.reject(new Error('down'));
  assert.equal((await b.upload()).status, 200);
  await f.settle();
  const [nut] = await b.read();
  assert.equal(nut.status, 'paid');
  assert.equal(nut.aiCheck.state, 'error');
});

test('with the switch off the AI is never called and nothing is stored', async t => {
  const f = fixture(t, { enabled: false });
  const b = await withUpload(f);
  await b.upload();
  await f.settle();
  assert.equal(f.ai.calls, 0);
  assert.equal((await b.read())[0].aiCheck, undefined);
  assert.equal(
    f.db.prepare("SELECT 1 FROM sqlite_master WHERE name='slip_checks'").get(),
    undefined,
  );
});

test('slips from before the feature show no aiCheck', async t => {
  const f = fixture(t);
  const b = await withUpload(f);
  await b.upload();
  await f.settle();
  f.db.exec('DELETE FROM slip_checks');
  assert.equal((await b.read())[0].aiCheck, undefined);
});

test('slip-check re-runs the check for organizers only', async t => {
  const f = fixture(t);
  const b = await withUpload(f);
  f.ai.answer = () => Promise.reject(new Error('down'));
  await b.upload();
  await f.settle();
  f.ai.answer = () => slipAnswer(b.nut, { date_text: todayThai() });
  const recheck = (extra = {}, payer = b.nut) =>
    f.request(b.path + '&action=slip-check', {
      method: 'POST',
      payload: { payer: payer.id },
      ...extra,
    });
  assert.equal((await recheck()).status, 401);
  assert.equal(
    (await recheck({ cookie: b.cookie, originHeader: 'https://evil.example' })).status,
    403,
  );
  assert.equal((await recheck({ cookie: b.cookie }, b.bua)).status, 404);
  assert.equal((await recheck({ cookie: b.cookie })).status, 200);
  assert.equal((await b.read())[0].aiCheck.state, 'done');
});

test('after slips are pruned there is no aiCheck and no re-check', async t => {
  const f = fixture(t);
  const b = await withUpload(f);
  await b.upload();
  await f.settle();
  f.db.prepare('UPDATE bills SET slips_removed=1 WHERE id=?').run(b.id);
  assert.equal((await b.read())[0].aiCheck, undefined);
  const response = await f.request(b.path + '&action=slip-check', {
    method: 'POST',
    cookie: b.cookie,
    payload: { payer: b.nut.id },
  });
  assert.equal(response.status, 404);
});

// ---- organizer label text (public/slip-check-text.js, shared with the browser) ----
test('label text matches the wording agreed in the spec', () => {
  const { describe, fmtDate, fmtBaht } = globalThis.SlipCheckText;
  const check = { state: 'done', readAmount: 20000, readDate: '2026-11-12' };
  const text = (reason, c = check) => describe(reason, c).text;
  assert.equal(fmtDate('2026-11-12'), '12 พ.ย. 69');
  assert.equal(fmtBaht(20000), '200');
  assert.equal(fmtBaht(12050), '120.50');
  assert.equal(fmtBaht(40000000), '400,000');
  assert.equal(text({ code: 'ok' }), 'ตรวจผ่าน — ยอด 200 บาท · 12 พ.ย. 69');
  assert.equal(
    text({ code: 'amount_mismatch', slipSatang: 12000, billSatang: 20000 }),
    'ยอดเงินไม่ตรง — สลิป 120 บาท แต่บิล 200 บาท',
  );
  assert.equal(
    text({ code: 'old_date', slipDate: '2026-11-08', uploadDate: '2026-11-12', days: 3 }),
    'วันที่ไม่ตรง — สลิปลงวันที่ 8 พ.ย. 69 ซึ่งเก่ากว่าวันที่ส่งสลิป 12 พ.ย. 69 เกิน 3 วัน',
  );
  assert.equal(
    text({ code: 'duplicate_ref', billDate: '2026-11-05', payerName: 'สมหญิง' }),
    'สลิปซ้ำ — ใช้แล้วในบิล 5 พ.ย. 69 ของ สมหญิง',
  );
  assert.equal(text({ code: 'unreadable', why: 'amount' }), 'สลิปไม่ชัดเจน — อ่านยอดเงินไม่ได้');
  assert.equal(
    text({ code: 'unreadable', why: 'not_slip' }),
    'สลิปไม่ชัดเจน — รูปนี้ไม่ใช่สลิปโอนเงิน',
  );
  assert.equal(text({ code: 'date_unreadable' }), 'อ่านวันที่ไม่ได้ (ไม่ได้ตัดสินเรื่องวันที่)');
});

test('label levels separate warnings from information', () => {
  const { describe } = globalThis.SlipCheckText;
  const level = code => describe({ code }, { readAmount: 1, readDate: null }).level;
  for (const code of ['amount_mismatch', 'old_date', 'duplicate_ref', 'unreadable'])
    assert.equal(level(code), 'warn', code);
  assert.equal(level('ok'), 'ok');
  assert.equal(level('date_unreadable'), 'info');
});

test('flaggedCount counts only finished checks with a warning', () => {
  const { flaggedCount, stale } = globalThis.SlipCheckText;
  const done = reasons => ({ aiCheck: { state: 'done', reasons } });
  assert.equal(
    flaggedCount([
      done([{ code: 'ok' }]),
      done([{ code: 'date_unreadable' }]),
      done([{ code: 'amount_mismatch' }]),
      done([{ code: 'ok' }, { code: 'duplicate_ref' }]),
      { aiCheck: { state: 'error', reasons: [] } },
      { aiCheck: { state: 'pending', reasons: [] } },
      {},
    ]),
    2,
  );
  assert.equal(stale({ state: 'error', checkedAt: 0 }, 1000), true);
  assert.equal(stale({ state: 'pending', checkedAt: 0 }, 119000), false);
  assert.equal(stale({ state: 'pending', checkedAt: 0 }, 121000), true);
  assert.equal(stale({ state: 'done', checkedAt: 0 }, 999999), false);
});

// ---- review fixes: unparseable replies and the organizer summary count ----
test('an unparseable AI reply is not reported as "not a slip"', async () => {
  const reading = await readSlip({ AI: fakeAi({ response: 'ขออภัย' }) }, png, 'image/png');
  const ctx = { amountSatang: 20000, uploadDate: '2026-11-12', duplicate: null, now };
  assert.deepEqual(judgeSlip(reading, ctx), [{ code: 'unreadable', why: 'unparsed' }]);
  assert.equal(
    globalThis.SlipCheckText.describe({ code: 'unreadable', why: 'unparsed' }, {}).text,
    'สลิปไม่ชัดเจน — AI อ่านสลิปไม่ได้ ลองตรวจอีกครั้งหรือเปิดดูเอง',
  );
});

test('validateReading accepts is_transfer_slip sent as the string "true"', () => {
  assert.equal(validateReading({ is_transfer_slip: 'true', amount: 5 }).isSlip, true);
});

test('flaggedCount skips slips the organizer already handled', () => {
  const warn = { state: 'done', reasons: [{ code: 'amount_mismatch' }] };
  assert.equal(
    globalThis.SlipCheckText.flaggedCount([
      { status: 'paid', method: 'transfer', aiCheck: warn },
      { status: 'review', aiCheck: warn },
      { status: 'rejected', aiCheck: warn },
      { status: 'paid', method: 'cash', aiCheck: warn },
    ]),
    2,
  );
});

// ---- date rule: compare the slip with when it was sent, not with the session ----
test('bangkokDate rolls over at midnight in Bangkok', () => {
  assert.equal(bangkokDate(Date.UTC(2026, 10, 12, 16, 59)), '2026-11-12');
  assert.equal(bangkokDate(Date.UTC(2026, 10, 12, 17, 0)), '2026-11-13');
});

test('a slip is only old when dated more than 3 days before it was sent', () => {
  const base = { isSlip: true, amountSatang: 20000, dateText: null, ref: null };
  const ctx = { amountSatang: 20000, uploadDate: '2026-11-12', duplicate: null, now };
  const verdict = dateText => judgeSlip({ ...base, dateText }, ctx).map(r => r.code);
  assert.deepEqual(verdict('12 พ.ย. 69'), ['ok']);
  assert.deepEqual(verdict('13 พ.ย. 69'), ['ok']);
  assert.deepEqual(verdict('09 พ.ย. 69'), ['ok']);
  assert.deepEqual(verdict('08 พ.ย. 69'), ['old_date']);
});

test('a re-check judges the date against the original upload time', async t => {
  const f = fixture(t);
  const bill = await f.newBill();
  const [nut] = bill.payers;
  f.ai.answer = () => slipAnswer(nut, { date_text: '03 ก.ย. 69' });
  const uploaded = { ...nut, submittedAt: Date.UTC(2026, 8, 5, 3) };
  await checkSlip(f.env, args(bill, uploaded, 'k1'));
  const row = f.db.prepare('SELECT labels FROM slip_checks WHERE slip_key=?').get('k1');
  assert.deepEqual(JSON.parse(row.labels), [{ code: 'ok' }]);
});

// ---- the "ให้ส่งใหม่" reason is prefilled for the organizer, in words meant for the player ----
test('rejectNote words the AI findings for the player without naming anyone else', () => {
  const { rejectNote } = globalThis.SlipCheckText;
  const done = reasons => ({ state: 'done', reasons });
  assert.equal(
    rejectNote(
      done([
        { code: 'amount_mismatch', slipSatang: 12000, billSatang: 20000 },
        { code: 'old_date', slipDate: '2026-11-03', uploadDate: '2026-11-12', days: 3 },
      ]),
    ),
    'ยอดในสลิปไม่ตรงกับยอดที่ต้องจ่าย (สลิป 120 บาท ต้องจ่าย 200 บาท) · วันที่โอนในสลิปเก่าเกินไป กรุณาแนบสลิปที่โอนล่าสุด',
  );
  const duplicate = rejectNote(
    done([{ code: 'duplicate_ref', billDate: '2026-11-05', payerName: 'สมหญิง' }]),
  );
  assert.equal(duplicate, 'สลิปนี้ถูกใช้ไปแล้ว กรุณาแนบสลิปที่ถูกต้อง');
  assert.equal(
    rejectNote(done([{ code: 'unreadable', why: 'amount' }])),
    'สลิปไม่ชัดเจน กรุณาแนบภาพใหม่ให้เห็นยอดเงิน วันที่ และเลขอ้างอิง',
  );
});

test('rejectNote is empty without a warning and never exceeds 240 characters', () => {
  const { rejectNote } = globalThis.SlipCheckText;
  for (const check of [
    { state: 'done', reasons: [{ code: 'ok' }] },
    { state: 'done', reasons: [{ code: 'date_unreadable' }] },
    { state: 'error', reasons: [] },
    undefined,
  ])
    assert.equal(rejectNote(check), '');
  const all = rejectNote({
    state: 'done',
    reasons: [
      { code: 'amount_mismatch', slipSatang: 99999999, billSatang: 99999999 },
      { code: 'old_date', slipDate: '2026-11-03', uploadDate: '2026-11-12', days: 3 },
      { code: 'duplicate_ref', billDate: '', payerName: 'x' },
      { code: 'unreadable', why: 'amount' },
      { code: 'unreadable', why: 'not_slip' },
    ],
  });
  assert.ok(all.length > 0 && all.length <= 240, String(all.length));
});

test('an old_date check stored before the upload-date rule still reads sensibly', () => {
  const { describe } = globalThis.SlipCheckText;
  const legacy = { code: 'old_date', slipDate: '2026-11-03', billDate: '2026-11-12' };
  assert.equal(
    describe(legacy, {}).text,
    'วันที่ไม่ตรง — สลิปลงวันที่ 3 พ.ย. 69 เก่าเกินไป (กด "ตรวจอีกครั้ง" เพื่อตรวจด้วยกฎใหม่)',
  );
});

test('a legacy old_date check offers a re-check; a current one does not', () => {
  const { stale } = globalThis.SlipCheckText;
  const legacy = { code: 'old_date', slipDate: '2026-11-03', billDate: '2026-11-12' };
  const current = { code: 'old_date', slipDate: '2026-11-03', uploadDate: '2026-11-12', days: 3 };
  assert.equal(stale({ state: 'done', reasons: [legacy], checkedAt: 0 }, 1000), true);
  assert.equal(stale({ state: 'done', reasons: [current], checkedAt: 0 }, 1000), false);
});

test('bundled multi-bill slip check compares combined total, skips sibling duplicate_ref, and still catches reuse outside the bundle', async t => {
  const { checkSlipBatch, checkSlip, slipChecksFor } = await import('./slip-check.js');
  const f = fixture(t);
  const { describe, rejectNote } = globalThis.SlipCheckText;
  const now = new Date('2026-12-16T07:30:00Z');
  const keyA = 'billA/payerA/r1';
  const keyB = 'billB/payerB/r2';
  const keyC = 'billC/payerC/r3';
  const bundle = { id: 'bnd1', total: 46900, count: 2, slipKeys: [keyA, keyB] };
  const payerA = { id: 'payerA', name: 'Bomb', amount: 15000, submittedAt: now.getTime(), bundle };
  const payerB = { id: 'payerB', name: 'Bomb', amount: 31900, submittedAt: now.getTime(), bundle };
  const billA = { id: 'billA', club: 'sena' };
  const billB = { id: 'billB', club: 'sena' };
  f.db.exec(
    'CREATE TABLE IF NOT EXISTS bills (id TEXT PRIMARY KEY, club TEXT, session_date TEXT, revision INTEGER, payload TEXT, closed_at INTEGER, slips_removed INTEGER DEFAULT 0)',
  );
  f.db
    .prepare('INSERT INTO bills (id, club, session_date, revision, payload) VALUES (?,?,?,?,?)')
    .run('billA', 'sena', '2026-12-15', 0, JSON.stringify({ payers: [payerA] }));
  f.ai.answer = () => ({
    response: {
      is_transfer_slip: true,
      amount: 469,
      date_text: '16 ธ.ค. 69',
      ref: '016350143204BTF03512',
    },
  });
  await checkSlipBatch(f.env, {
    items: [
      { bill: billA, payer: payerA, slipKey: keyA },
      { bill: billB, payer: payerB, slipKey: keyB },
    ],
    bytes: jpeg,
    contentType: 'image/jpeg',
    now,
  });
  assert.equal(f.ai.calls, 1);
  const map = await slipChecksFor(f.env.DB, [keyA, keyB]);
  assert.deepEqual(map.get(keyA).reasons, [{ code: 'ok', bundleCount: 2 }]);
  assert.deepEqual(map.get(keyB).reasons, [{ code: 'ok', bundleCount: 2 }]);
  assert.equal(
    describe(map.get(keyA).reasons[0], map.get(keyA)).text,
    'ตรวจผ่าน — โอนรวม 2 บิล (469 บาท) · 16 ธ.ค. 69',
  );

  // Re-checking one bill in the bundle still uses bundle.total and excludes sibling keyB.
  await checkSlip(f.env, {
    bill: billA,
    payer: payerA,
    slipKey: keyA,
    bytes: jpeg,
    contentType: 'image/jpeg',
    now,
  });
  assert.equal(f.ai.calls, 2);
  const rechecked = (await slipChecksFor(f.env.DB, [keyA])).get(keyA);
  assert.deepEqual(rechecked.reasons, [{ code: 'ok', bundleCount: 2 }]);

  // Reusing the same bank ref on an unrelated third bill still triggers duplicate_ref!
  await checkSlip(f.env, {
    bill: { id: 'billC', club: 'sena' },
    payer: { id: 'payerC', name: 'Other', amount: 46900, submittedAt: now.getTime() },
    slipKey: keyC,
    bytes: jpeg,
    contentType: 'image/jpeg',
    now,
  });
  const dup = (await slipChecksFor(f.env.DB, [keyC])).get(keyC);
  assert.ok(dup.reasons.some(r => r.code === 'duplicate_ref'));

  // Mismatch wording for bundled slips mentions the combined total.
  const mismatch = {
    code: 'amount_mismatch',
    slipSatang: 40000,
    billSatang: 46900,
    bundleCount: 2,
  };
  assert.equal(describe(mismatch, {}).text, 'ยอดเงินไม่ตรง — สลิป 400 บาท แต่ยอดรวม 2 บิล 469 บาท');
  assert.equal(
    rejectNote({ state: 'done', reasons: [mismatch] }),
    'ยอดในสลิปไม่ตรงกับยอดรวม 2 บิล (สลิป 400 บาท ยอดรวม 469 บาท)',
  );
});
