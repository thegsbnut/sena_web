import { DatabaseSync } from 'node:sqlite';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from './worker.js';
import { defaultSettings, bangkokDate } from './booking.js';
import { prepareMembers } from './member.js';
import { billingLineMessages } from './billing.js';
import { groupMentionTarget } from './line-mentions.js';
import { createNotice, noticeDay } from './line-notices.js';
import { holidayOn } from './booking-holidays.js';
import { BADGE_SIZE, badgeImage, flexMessage, rosterBubble } from './line-roster-card.js';
import { owedMessage, paidBubble } from './line-bill-card.js';
import {
  cupResultBubble,
  gamesBubble,
  leaderboardBubble,
  teamCupResultBubble,
} from './line-board-cards.js';
import { nudgeDay, claimNudge, releaseNudge, pruneLineRows } from './line-nudge.js';
import { flexProblems } from './scripts/flex-problems.mjs';
import { SQL } from './schema.js';

const origin = 'https://example.com',
  group = 'C' + 'a'.repeat(32);
const future = n => bangkokDate(new Date(Date.now() + n * 86400000));
const nextWeekday = () => new Date(future(1) + 'T12:00:00Z').getUTCDay();
function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(
    'CREATE TABLE line_groups (club TEXT PRIMARY KEY,group_id TEXT,pair_code TEXT,expires_at INTEGER);' +
      'CREATE TABLE booking_clubs (club TEXT PRIMARY KEY,revision INTEGER,payload TEXT,updated_at TEXT)',
  );
  db.prepare('INSERT INTO line_groups (club,group_id) VALUES (?,?)').run('sena', group);
  const env = {
    LINE_CHANNEL_SECRET: 'only-for-tests-secret',
    LINE_CHANNEL_ACCESS_TOKEN: 'only-for-tests-token',
    DB: {
      prepare(sql) {
        const stmt = db.prepare(sql);
        let values = [];
        return {
          bind(...args) {
            values = args;
            return this;
          },
          first() {
            return stmt.get(...values);
          },
          all() {
            return { results: stmt.all(...values) };
          },
          run() {
            return { meta: { changes: stmt.run(...values).changes } };
          },
        };
      },
    },
  };
  function seed(club, sessions = [], enabled = true, names = ['Nut', 'Bua', 'Bomb']) {
    const table = club === '88' ? 'club_state_88' : 'club_state';
    db.exec(
      `CREATE TABLE IF NOT EXISTS ${table} (id INTEGER PRIMARY KEY,revision INTEGER,payload TEXT,updated_at TEXT)`,
    );
    const players = names.map((name, i) => ({ id: 'p' + i, name, thai: '', lv: 10, gender: 'M' }));
    db.prepare(`INSERT OR REPLACE INTO ${table} VALUES (1,1,?,?)`).run(
      JSON.stringify({ players, cup: null }),
      new Date().toISOString(),
    );
    db.prepare('INSERT OR REPLACE INTO booking_clubs VALUES (?,1,?,?)').run(
      club,
      JSON.stringify({
        settings: {
          ...defaultSettings(),
          enabled,
          weekdays: [nextWeekday()],
          weeks: 1,
          capacity: 8,
        },
        settingsVersion: 1,
        seq: 20,
        sessions,
      }),
      new Date().toISOString(),
    );
  }
  seed('sena');
  seed('88', [], false);
  const calls = [];
  let status = 200;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (String(url).startsWith('https://api.line.me/v2/bot/group/'))
      return Response.json({ userId: String(url).split('/').at(-1) });
    assert.equal(url, 'https://api.line.me/v2/bot/message/reply');
    assert.equal(options.headers.Authorization, 'Bearer ' + env.LINE_CHANNEL_ACCESS_TOKEN);
    calls.push(JSON.parse(options.body));
    return Response.json({}, { status });
  });
  const key = crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(env.LINE_CHANNEL_SECRET),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  async function hook(events, { invalid = false, ctx } = {}) {
    const raw = JSON.stringify({ events });
    const signature = Buffer.from(
      await crypto.subtle.sign('HMAC', await key, new TextEncoder().encode(invalid ? '{}' : raw)),
    ).toString('base64');
    return worker.fetch(
      new Request(origin + '/api/line/webhook', {
        method: 'POST',
        headers: { 'x-line-signature': signature },
        body: raw,
      }),
      env,
      ctx,
    );
  }
  const event = (text = 'badbot', extra = {}) => ({
    type: 'message',
    webhookEventId: crypto.randomUUID(),
    replyToken: crypto.randomUUID(),
    source: { type: 'group', groupId: group, userId: 'LINE-user-not-a-player-id' },
    message: { type: 'text', text },
    ...extra,
  });
  return {
    db,
    env,
    seed,
    calls,
    hook,
    event,
    status(value) {
      status = value;
    },
  };
}
function session(date, { names = 2, closed = false, holiday = null, capacity = 8 } = {}) {
  return {
    id: date,
    date,
    start: '19:00',
    end: '21:00',
    capacity,
    rounds: 1,
    closed,
    holiday,
    regularSeen: [],
    hasFilled: false,
    registrations: Array.from({ length: names }, (_, i) => ({
      id: 'r' + i,
      playerId: 'p' + i,
      seq: i,
      source: 'manual',
      ownerHash: 'never-show-this',
    })),
  };
}
// Flex cards read as text: vertical boxes become lines, other boxes join with spaces.
const flexText = node => {
  if (!node || typeof node !== 'object') return '';
  if (node.type === 'text')
    return node.contents ? node.contents.map(span => span.text).join('') : node.text;
  if (node.type === 'button') return node.action.label;
  if (node.type === 'bubble')
    return [node.header, node.body, node.footer].map(flexText).filter(Boolean).join('\n');
  if (node.type === 'carousel') return node.contents.map(flexText).join('\n\n');
  if (node.type === 'box')
    return node.contents
      .map(flexText)
      .filter(Boolean)
      .join(node.layout === 'vertical' ? '\n' : ' ');
  return '';
};
// The bill summary as text, whether it came as a Flex card or plain text.
const summaryOf = m => (m.type === 'flex' ? flexText(m.contents) : m.text);
const textOf = call =>
  call.messages
    .filter(m => m.type === 'text' || m.type === 'flex')
    .map(m => (m.type === 'text' ? m.text : flexText(m.contents)))
    .join('\n');

test('in production the webhook answers LINE at once and finishes the reply in the background', async t => {
  // LINE cancels a webhook after ~2 s and a reply takes 1-2 s: the card must not
  // depend on the request staying open (15 Nov 2026: bill opened, nothing came up).
  const f = fixture(t);
  const sent = f.calls;
  let release;
  const gate = new Promise(resolve => (release = resolve));
  const fetchOnce = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    await gate;
    return fetchOnce(url, options);
  });
  const background = [];
  const response = await f.hook([f.event('badbot')], {
    ctx: { waitUntil: promise => background.push(promise) },
  });
  assert.equal(response.status, 200, 'LINE is answered before the reply is sent');
  assert.equal(sent.length, 0);
  assert.equal(background.length, 1);
  release();
  await Promise.all(background);
  assert.equal(sent.length, 1, 'the reply goes out in the background');
});

test('signed bill webhook sends a real LINE mention object all the way to the reply API', async t => {
  const f = fixture(t),
    userId = 'U' + 'a'.repeat(32);
  f.env.LINE_MEMBER_AUTH_ENABLED = 'true';
  f.env.LINE_LIFF_ID = '12345-test';
  await prepareMembers(f.env.DB);
  f.db.exec(
    'CREATE TABLE bills(id TEXT PRIMARY KEY,club TEXT,session_date TEXT,revision INTEGER,payload TEXT,closed_at INTEGER,slips_removed INTEGER DEFAULT 0)',
  );
  f.db.prepare('INSERT INTO bills VALUES(?,?,?,0,?,NULL,0)').run(
    'a'.repeat(32),
    'sena',
    future(0),
    JSON.stringify({
      payers: [{ name: 'Nut', payerKey: 'member:p0', amount: 8500, status: 'unpaid' }],
    }),
  );
  f.db
    .prepare("INSERT INTO member_links VALUES(?,?,?,?,?,'approved',?)")
    .run(userId, 'sena', 'p0', 'Nut', 'existing', new Date().toISOString());
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url === 'https://api.line.me/v2/bot/group/' + group + '/member/' + userId)
      return Response.json({ userId, displayName: 'Nut' });
    assert.equal(url, 'https://api.line.me/v2/bot/message/reply');
    f.calls.push(JSON.parse(options.body));
    return Response.json({ sentMessages: [{ id: 'test-message' }] });
  });
  assert.equal((await f.hook([f.event('badbot bill')])).status, 200);
  const [summary, message] = f.calls[0].messages;
  assert.equal(f.calls[0].messages.length, 2);
  assert.equal(summary.type, 'flex');
  // With LINE login the booking link is liff.line.me; card images must still
  // come from the web app (production showed blank mascots on 15 Nov 2026).
  const images = JSON.stringify(summary.contents).match(/https:\/\/[^"]+\/mascot\/[^"]+/g);
  assert(images.length > 0);
  assert(images.every(url => url.startsWith('https://sena-web.thegsbnut.workers.dev/mascot/')));
  assert.match(summaryOf(summary), /Nut 85 บ\./);
  assert.equal(message.type, 'textV2');
  assert.deepEqual(message.substitution, {
    m0: { type: 'mention', mentionee: { type: 'user', userId } },
  });
  // Padding after the name and closing text after it: the layout that rendered in the group.
  assert.equal(message.text, 'ค้างจ่าย: {m0}' + '\u200b'.repeat(16) + '\nชำระเงินผ่านลิงก์ด้านบน');
  assert.doesNotMatch(JSON.stringify(f.calls[0].messages), /@Nut/);
  const diagnostic = JSON.parse(
    f.db.prepare('SELECT payload FROM line_bill_diagnostics WHERE group_id=?').get(group).payload,
  );
  assert.equal(diagnostic.replyStatus, 200);
  assert.equal(diagnostic.mentionCount, 1);
  assert.deepEqual(diagnostic.messageTypes, ['flex', 'textV2']);
  assert.doesNotMatch(JSON.stringify(diagnostic), new RegExp(userId));
});

test('outstanding-bill cards get badges and awards from the roster, and still go out without it', async t => {
  const f = fixture(t),
    userId = 'U' + 'b'.repeat(32);
  f.env.LINE_MEMBER_AUTH_ENABLED = 'true';
  f.env.LINE_LIFF_ID = '12345-test';
  await prepareMembers(f.env.DB);
  f.db.exec(
    'CREATE TABLE bills(id TEXT PRIMARY KEY,club TEXT,session_date TEXT,revision INTEGER,payload TEXT,closed_at INTEGER,slips_removed INTEGER DEFAULT 0)',
  );
  f.db.prepare('INSERT INTO bills VALUES(?,?,?,0,?,NULL,0)').run(
    'b'.repeat(32),
    'sena',
    future(0),
    JSON.stringify({
      payers: [{ name: 'Nut', payerKey: 'member:p0', amount: 8500, status: 'unpaid' }],
    }),
  );
  f.db
    .prepare("INSERT INTO member_links VALUES(?,?,?,?,?,'approved',?)")
    .run(userId, 'sena', 'p0', 'Nut', 'existing', new Date().toISOString());
  t.mock.method(globalThis, 'fetch', async () => Response.json({ userId, displayName: 'Nut' }));
  const roster = [{ id: 'p0', award: '🥇', badge: { line: 'green', plays: 40 } }];
  const [card] = await billingLineMessages(f.env, 'sena', origin, group, [], {
    rosterOf: async club => (club === 'sena' ? roster : []),
  });
  assert(JSON.stringify(card.contents).includes(badgeImage(origin, roster[0].badge)));
  assert.match(summaryOf(card), /🥇 Nut 85 บ\./);
  // A roster that cannot be read must not stop the card.
  const [plain] = await billingLineMessages(f.env, 'sena', origin, group, [], {
    rosterOf: async () => {
      throw new Error('roster down');
    },
  });
  assert.equal(plain.type, 'flex');
  assert.match(summaryOf(plain), /N Nut 85 บ\./);
});

// Exercise the production route: signed webhook -> D1 payer mapping -> group
// membership check -> JSON serialization -> LINE reply API (mocked transport).
async function billFixture(t, count = 1) {
  const f = fixture(t);
  f.env.LINE_MEMBER_AUTH_ENABLED = 'true';
  f.env.LINE_LIFF_ID = '12345-test';
  await prepareMembers(f.env.DB);
  f.db.exec(
    'CREATE TABLE bills(id TEXT PRIMARY KEY,club TEXT,session_date TEXT,revision INTEGER,payload TEXT,closed_at INTEGER,slips_removed INTEGER DEFAULT 0)',
  );
  const names = [
    'นัท 🏸 {friend0}',
    'ทอม 👨‍👩‍👧‍👦 "&<>"',
    ...Array.from({ length: count }, (_, i) => 'เพื่อน ' + i),
  ];
  const ids = Array.from(
    { length: count },
    (_, i) => 'U' + (100 + i).toString(16).padStart(32, '0'),
  );
  const payers = ids.map((userId, i) => {
    f.db
      .prepare("INSERT INTO member_links VALUES(?,?,?,?,?,'approved',?)")
      .run(userId, 'sena', 'audit' + i, names[i], 'existing', new Date().toISOString());
    return { name: names[i], payerKey: 'member:audit' + i, amount: 1700, status: 'unpaid' };
  });
  f.db
    .prepare('INSERT INTO bills VALUES(?,?,?,0,?,NULL,0)')
    .run('audit-bill', 'sena', future(0), JSON.stringify({ payers }));
  const profileCalls = [],
    lineNames = {};
  let replyStatus = 200,
    network = false,
    replyDetails = null,
    profileFailure = null;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (String(url).startsWith('https://api.line.me/v2/bot/group/')) {
      const userId = String(url).split('/').at(-1);
      profileCalls.push(userId);
      assert.equal(url, 'https://api.line.me/v2/bot/group/' + group + '/member/' + userId);
      if (profileFailure?.userId === userId) {
        if (profileFailure.network) throw Error('profile network');
        return Response.json(profileFailure.body || {}, { status: profileFailure.status || 200 });
      }
      return Response.json({
        userId,
        displayName: lineNames[userId] ?? 'ชื่อ LINE ต่างจากชื่อในก๊วน',
      });
    }
    assert.equal(url, 'https://api.line.me/v2/bot/message/reply');
    f.calls.push(JSON.parse(options.body));
    if (network) throw Error('network');
    return Response.json(
      replyStatus === 200
        ? { sentMessages: [{ id: 'line-message-id' }] }
        : {
            message: 'Invalid message for ' + ids[0],
            details: replyDetails || [
              { property: 'messages[1].substitution.member0', message: 'Mention rejected' },
            ],
          },
      { status: replyStatus, headers: { 'x-line-request-id': 'request-audit-123' } },
    );
  });
  return {
    ...f,
    ids,
    names,
    lineNames,
    profileCalls,
    replyStatus: value => (replyStatus = value),
    replyDetails: value => (replyDetails = value),
    network: value => (network = value),
    profileFailure: value => (profileFailure = value),
    report: () =>
      JSON.parse(
        f.db.prepare('SELECT payload FROM line_bill_diagnostics WHERE group_id=?').get(group)
          .payload,
      ),
  };
}
// LINE renders mentions as plain text when one message holds several, so each
// payer is tagged in their own message after a plain-text summary.
// Plain-named payers are tagged together (up to three per message) after a plain
// summary; whatever does not fit the 5-message reply is offered via quick reply.
for (const count of [1, 3, 4, 10, 12, 13, 40])
  test('bill webhook tags ' + count + ' payers in grouped messages', async t => {
    const f = await billFixture(t, count);
    assert.equal((await f.hook([f.event('badbot bill')])).status, 200);
    const messages = f.calls[0].messages,
      tagMessages = messages.filter(m => m.type === 'textV2'),
      fit = Math.min(count, 4 * 3);
    assert.equal(f.calls[0].notificationDisabled, false);
    assert(messages.length <= 5);
    // One summary card listing everyone, then the grouped @ tags as text.
    assert.equal(messages[0].type, 'flex');
    for (const name of f.names.slice(0, count))
      assert(summaryOf(messages[0]).includes(name + ' 17 บ.'));
    assert(JSON.stringify(messages[0]).length <= 50000);
    const tagged = tagMessages.flatMap(m =>
      Object.values(m.substitution).map(v => v.mentionee.userId),
    );
    assert.deepEqual(tagged, f.ids.slice(0, fit));
    assert.equal(new Set(tagged).size, tagged.length);
    for (const m of tagMessages) {
      const keys = Object.keys(m.substitution);
      assert(keys.length >= 1 && keys.length <= 3);
      for (const key of keys) assert(m.text.includes('{' + key + '}\u200b'.repeat(1)));
      assert(m.text.startsWith('ค้างจ่าย: {m0}'));
      assert(m.text.endsWith('\nชำระเงินผ่านลิงก์ด้านบน'));
      assert.doesNotMatch(m.text, /\p{Extended_Pictographic}/u);
    }
    const rest = count - fit,
      quick = messages.at(-1).quickReply?.items;
    if (rest) {
      assert.equal(quick.length, 1);
      assert.equal(quick[0].action.label, 'แท็กต่ออีก ' + rest + ' คน');
      assert.equal(quick[0].action.data, 'badbot:billtag:all:' + tagMessages.length);
    } else assert.equal(quick, undefined);
    assert.deepEqual([...f.profileCalls].sort(), [...f.ids].sort());
    assert(!JSON.stringify(messages).includes('@นัท'));
    const report = f.report();
    assert.equal(report.outcome, 'accepted');
    assert.equal(report.renderingConfirmed, false);
    assert.equal(report.mentionCount, fit);
    assert.equal(report.requestId, 'request-audit-123');
    assert.deepEqual(report.sentMessageIds, ['line-message-id']);
    for (const id of f.ids) assert(!JSON.stringify(report).includes(id));
    assert(!JSON.stringify(report).includes(f.calls[0].replyToken));
    assert(!JSON.stringify(report).includes(f.env.LINE_CHANNEL_ACCESS_TOKEN));
  });
test('a payer owing on several bills is tagged once, and the summary shows each bill', async t => {
  const f = await billFixture(t, 2);
  f.db.prepare('INSERT INTO bills VALUES(?,?,?,0,?,NULL,0)').run(
    'audit-bill-2',
    'sena',
    future(1),
    JSON.stringify({
      payers: [{ name: f.names[1], payerKey: 'member:audit1', amount: 3000, status: 'unpaid' }],
    }),
  );
  await f.hook([f.event('badbot bill')]);
  const [summary, tags] = f.calls[0].messages;
  assert.equal(summary.contents.type, 'carousel');
  assert.match(summaryOf(summary), /17 บ\.[\s\S]*30 บ\./);
  assert.deepEqual(
    Object.values(tags.substitution).map(v => v.mentionee.userId),
    f.ids,
  );
});

for (const failure of [
  { status: 404 },
  { status: 403 },
  { network: true },
  { body: { userId: 'U' + 'f'.repeat(32) } },
])
  test(
    'bill explicitly marks an unverified member without fabricating an at-name ' +
      JSON.stringify(failure),
    async t => {
      const f = await billFixture(t, 2);
      f.profileFailure({ userId: f.ids[1], ...failure });
      assert.equal((await f.hook([f.event('badbot bill')])).status, 200);
      const messages = f.calls[0].messages;
      assert.equal(messages.length, 2);
      assert.deepEqual(
        Object.values(messages[1].substitution).map(v => v.mentionee.userId),
        [f.ids[0]],
      );
      assert.match(summaryOf(messages[0]), /แท็กไม่สำเร็จ:/);
      assert(!JSON.stringify(messages).includes('@ทอม'));
      assert.notEqual(f.report().payers.find(p => p.name === f.names[1]).reason, 'mention_ready');
    },
  );
for (const status of [400, 429, 500])
  test(
    'bill records LINE rejection details and request ID without plain-text or Push fallback ' +
      status,
    async t => {
      const f = await billFixture(t, 2);
      f.replyStatus(status);
      const event = f.event('badbot bill');
      assert.equal((await f.hook([event])).status, status === 400 ? 200 : 503);
      const report = f.report();
      assert.equal(report.replyStatus, status);
      assert.equal(report.outcome, 'rejected');
      assert.equal(report.requestId, 'request-audit-123');
      assert.match(report.error.message, /Invalid message/);
      assert.equal(report.error.details[0].property, 'messages[1].substitution.member0');
      assert(!JSON.stringify(report).includes(f.ids[0]));
      assert.equal(f.calls.length, 1);
      if (status === 400) {
        await f.hook([event]);
        assert.equal(f.calls.length, 1);
      }
    },
  );
test('bill records an uncertain network failure and permits a webhook retry', async t => {
  const f = await billFixture(t, 2),
    event = f.event('badbot bill');
  f.network(true);
  assert.equal((await f.hook([event])).status, 503);
  assert.equal(f.report().outcome, 'network_error');
  assert.equal(f.report().replyStatus, 0);
  f.network(false);
  assert.equal((await f.hook([event])).status, 200);
  assert.equal(f.report().outcome, 'accepted');
});
test('group membership check rejects malformed user IDs without calling LINE', async t => {
  fixture(t);
  const result = await groupMentionTarget({}, group, 'not-a-user');
  assert.equal(result.reason, 'invalid_line_user_id');
});
test('very long bills list everyone, tag what fits and the quick reply tags the rest for free', async t => {
  const f = await billFixture(t, 101);
  await f.hook([f.event('badbot bill')]);
  const first = f.calls[0].messages;
  assert(first.length <= 5);
  const summary = first
    .filter(m => m.type === 'text' || m.type === 'flex')
    .map(summaryOf)
    .join('\n');
  for (const name of f.names.slice(0, 101)) assert(summary.includes('• ' + name + ' 17 บ.'));
  const tagged = ms =>
    ms
      .filter(m => m.type === 'textV2')
      .flatMap(m => Object.values(m.substitution).map(v => v.mentionee.userId));
  assert.equal(tagged(first).length, 12);
  assert.equal(first.at(-1).quickReply.items[0].action.label, 'แท็กต่ออีก 89 คน');
  // Pressing the button is a postback: a new Reply with only tags, no summary, no Push.
  let data = first.at(-1).quickReply.items[0].action.data,
    all = [...tagged(first)],
    rounds = 0;
  while (data) {
    const press = f.event('', { type: 'postback', postback: { data } });
    assert.equal((await f.hook([press])).status, 200);
    const next = f.calls.at(-1).messages;
    assert.deepEqual(
      next.map(m => m.type).filter(type => type !== 'textV2'),
      [],
    );
    assert(next.length <= 4 || next.length <= 5);
    all.push(...tagged(next));
    data = next.at(-1).quickReply?.items[0].action.data;
    assert(++rounds < 30);
  }
  // Everyone is tagged exactly once across the replies.
  assert.deepEqual([...all].sort(), [...f.ids].sort());
  assert.equal(
    f.calls.every(c => c.replyToken),
    true,
  );
});

test('a stale tag-the-rest button still gets a valid reply', async t => {
  const f = await billFixture(t, 3);
  await f.hook([f.event('', { type: 'postback', postback: { data: 'badbot:billtag:all:9' } })]);
  assert.deepEqual(f.calls[0].messages, [
    { type: 'text', text: 'ไม่มีรายชื่อที่ต้องแท็กเพิ่มแล้ว' },
  ]);
  assert.equal(f.calls[0].messages[0].quickReply, undefined);
});

test('the layout seen working in the group: plain, light miscount, heavy miscount last', async t => {
  const f = await billFixture(t, 3);
  f.lineNames[f.ids[0]] = '♠️❄️Pete❄️♠️'; // heavy miscount, listed first on the bill
  f.lineNames[f.ids[1]] = 'TaToM55♾️'; // light miscount
  await f.hook([f.event('badbot bill')]);
  const tags = f.calls[0].messages.filter(m => m.type === 'textV2');
  assert.equal(tags.length, 1);
  const order = Object.values(tags[0].substitution).map(v => v.mentionee.userId);
  assert.deepEqual(order, [f.ids[2], f.ids[1], f.ids[0]]); // Nut, Tatom, Pete
  assert.equal(
    tags[0].text,
    'ค้างจ่าย: {m0}' +
      '\u200b'.repeat(16) +
      ' {m1}' +
      '\u200b'.repeat(16) +
      ' {m2}' +
      '\u200b'.repeat(16) +
      '\nชำระเงินผ่านลิงก์ด้านบน',
  );
});

test('names LINE miscounts always end their message; two heavy names never share one', async t => {
  const f = await billFixture(t, 4);
  f.lineNames[f.ids[0]] = '♠️❄️Pete❄️♠️'; // heavy, listed first on the bill
  f.lineNames[f.ids[1]] = '😀😀Bo😀'; // also heavy
  await f.hook([f.event('badbot bill')]);
  const groups = f.calls[0].messages
    .filter(m => m.type === 'textV2')
    .map(m => Object.values(m.substitution).map(v => v.mentionee.userId));
  assert.deepEqual(groups, [[f.ids[2], f.ids[3], f.ids[1]], [f.ids[0]]]);
});

test('enabled member mode sends both booking buttons through the configured LIFF app', async t => {
  const f = fixture(t);
  f.env.LINE_MEMBER_AUTH_ENABLED = 'true';
  f.env.LINE_LIFF_ID = '12345-test';
  await f.hook([f.event()]);
  const buttons = menuButtons(f.calls[0].messages[0]);
  for (const [i, club] of [
    [0, 'sena'],
    [1, '88'],
  ]) {
    const url = new URL(buttons[i].action.uri);
    assert.equal(url.origin, 'https://liff.line.me');
    assert.equal(url.pathname, '/12345-test');
    assert.equal(url.searchParams.get('club'), club);
    assert.equal(url.searchParams.get('page'), 'book');
    // The collect buttons open the same LIFF app on the collect page.
    const collect = new URL(buttons[i + 4].action.uri);
    assert.equal(collect.origin, 'https://liff.line.me');
    assert.equal(collect.searchParams.get('club'), club);
    assert.equal(collect.searchParams.get('page'), 'collect');
  }
  await f.hook([f.event('badbot leaderboard sena')]);
  const link = JSON.stringify(f.calls.at(-1).messages);
  assert.match(link, /https:\/\/sena-web\.thegsbnut\.workers\.dev\/court#leaderboard/);
  assert.doesNotMatch(link, /liff\.line\.me/);
});

const menuButtons = m => {
  const out = [],
    walk = n => (n.type === 'button' ? out.push(n) : (n.contents || []).forEach(walk));
  walk(m.contents.body);
  return out;
};

test('signed badbot command replies with the compact menu and distinct existing booking URLs', async t => {
  const f = fixture(t),
    before = f.db.prepare('SELECT payload FROM club_state').get().payload;
  assert.equal((await f.hook([f.event('ＢＡＤＢＯＴ')])).status, 200);
  assert.equal(f.calls.length, 1);
  const [menu] = f.calls[0].messages;
  assert.equal(menu.type, 'flex');
  const buttons = menuButtons(menu);
  assert.equal(buttons.length, 10);
  assert.deepEqual(buttons[0].action, {
    type: 'uri',
    label: '🏸 OneShot',
    uri: 'https://sena-web.thegsbnut.workers.dev/court#booking',
  });
  assert.deepEqual(buttons[1].action, {
    type: 'uri',
    label: '🏸 88',
    uri: 'https://sena-web.thegsbnut.workers.dev/court?club=88#booking',
  });
  assert.deepEqual(buttons[4].action, {
    type: 'uri',
    label: '💸 OneShot',
    uri: 'https://sena-web.thegsbnut.workers.dev/billing.html?collect=1',
  });
  assert.deepEqual(buttons[5].action, {
    type: 'uri',
    label: '💸 88',
    uri: 'https://sena-web.thegsbnut.workers.dev/billing.html?collect=1&club=88',
  });
  assert.deepEqual(
    buttons.filter(b => b.action.type === 'postback').map(b => b.action.data),
    [
      'badbot:roster:sena',
      'badbot:roster:88',
      'badbot:run:bill',
      'badbot:run:matchup oneshot',
      'badbot:run:leaderboard',
      'badbot:run:help',
    ],
  );
  assert.equal(f.db.prepare('SELECT payload FROM club_state').get().payload, before);
  assert.equal(
    f.db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name LIKE '%user%'").get().n,
    0,
  );
});

test('roster postback shows the nearest upcoming round for both courts and refresh uses a new Reply', async t => {
  const f = fixture(t),
    date = future(1);
  f.seed('sena', [session(future(-1)), session(future(6)), session(date)]);
  f.seed('88', [session(date, { names: 1 })], true, ['Pete', 'Noon']);
  const click = f.event('', { type: 'postback', postback: { data: 'badbot:roster' } });
  assert.equal((await f.hook([click])).status, 200);
  const text = textOf(f.calls[0]);
  assert.match(
    text,
    /OneShot[\s\S]*2 \/ 8 คน[\s\S]*1 Nut 2 Bua[\s\S]*88[\s\S]*1 \/ 8 คน[\s\S]*1 Pete/,
  );
  assert.match(text, /เหลือ 6 ที่/);
  assert.match(text, /อัปเดต \d\d:\d\d น\./);
  assert.doesNotMatch(text, /"lv"|gender|ownerHash|never-show-this|LINE-user-not-a-player-id/);
  // Both courts come as one swipeable carousel.
  assert.deepEqual(
    f.calls[0].messages.map(message => message.type),
    ['flex'],
  );
  assert.equal(f.calls[0].messages[0].contents.type, 'carousel');
  assert.match(
    f.calls[0].messages[0].altText,
    /^รายชื่อ OneShot .* 2\/8 เหลือ 6 ที่ · รายชื่อ 88 /,
  );
  const doc = JSON.parse(
    f.db.prepare("SELECT payload FROM booking_clubs WHERE club='sena'").get().payload,
  );
  doc.sessions
    .find(s => s.date === date)
    .registrations.push({ id: 'new', playerId: 'p2', seq: 10, source: 'manual' });
  f.db.prepare("UPDATE booking_clubs SET payload=? WHERE club='sena'").run(JSON.stringify(doc));
  assert.equal((await f.hook([f.event('badbot รายชื่อ')])).status, 200);
  assert.match(textOf(f.calls[1]), /3 \/ 8 คน[\s\S]*3 Bomb/);
  assert.notEqual(f.calls[0].replyToken, f.calls[1].replyToken);
});

test('roster card buttons open that round, also through the LIFF app', async t => {
  const f = fixture(t),
    date = future(1);
  f.seed('sena', [session(future(6)), session(date)]);
  await f.hook([f.event('badbot รายชื่อ sena')]);
  const button = JSON.stringify(f.calls[0].messages[0]).match(
    /"label":"จอง \/ ถอน","uri":"([^"]+)"/,
  );
  const url = new URL(button[1]);
  assert.equal(url.searchParams.get('date'), date);
  assert.equal(url.hash, '#booking');
  f.env.LINE_MEMBER_AUTH_ENABLED = 'true';
  f.env.LINE_LIFF_ID = '12345-test';
  await f.hook([f.event('badbot รายชื่อ sena')]);
  const liff = new URL(
    JSON.stringify(f.calls[1].messages[0]).match(/"label":"จอง \/ ถอน","uri":"([^"]+)"/)[1],
  );
  assert.equal(liff.origin, 'https://liff.line.me');
  assert.equal(liff.searchParams.get('page'), 'book');
  assert.equal(liff.searchParams.get('date'), date);
});

test('roster shows a special day when it is the nearest round, with ⭐ and its venue', async t => {
  const f = fixture(t);
  const special = {
    ...session(future(1), { names: 1 }),
    start: '13:00',
    end: '16:00',
    courtNumbers: '3, 4',
    special: { title: 'ตีวันเสาร์', venue: 'Smash Arena', mapUrl: '' },
    specialVersion: 1,
  };
  f.seed('sena', [session(future(3)), special]);
  assert.equal((await f.hook([f.event('badbot รายชื่อ sena')])).status, 200);
  const text = textOf(f.calls[0]);
  // The special day's own title replaces "ตีพิเศษ เสนา"; the button has no club name.
  assert.match(text, /⭐ ตีวันเสาร์ · /);
  assert.doesNotMatch(text, /ตีพิเศษ เสนา/);
  assert.match(text, /13:00–16:00 น\. · Smash Arena · คอร์ต 3, 4/);
  assert.match(JSON.stringify(f.calls[0].messages[0]), /"label":"จอง \/ ถอน"/);
  assert.match(text, /1 \/ 8 คน/);
});

test('roster buttons return scoped text only and old menu actions still work', async t => {
  const f = fixture(t),
    date = future(1);
  f.seed('sena', [session(date)]);
  f.seed('88', [session(date, { names: 1 })], true, ['Pete', 'Noon']);
  await f.hook([f.event()]);
  assert.equal(menuButtons(f.calls[0].messages[0])[2].action.data, 'badbot:roster:sena');
  const post = data => f.hook([f.event('', { type: 'postback', postback: { data } })]);
  await post('badbot:roster:all');
  const all = f.calls.at(-1);
  assert.deepEqual(
    all.messages.map(message => message.type),
    ['flex'],
  );
  assert.match(textOf(all), /📍 OneShot[\s\S]*📍 88/);
  // The all-courts reply carries free Quick Reply chips for each club.
  const chips = all.messages.at(-1).quickReply.items.map(i => i.action.data);
  assert.deepEqual(chips, ['badbot:roster:sena', 'badbot:roster:88']);
  for (const scope of ['sena', '88']) {
    const other = scope === 'sena' ? '88' : 'sena',
      beforeOther = f.db
        .prepare('SELECT payload FROM booking_clubs WHERE club=?')
        .get(other).payload;
    await post('badbot:roster:' + scope);
    const text = textOf(f.calls.at(-1));
    assert.equal(f.calls.at(-1).messages[0].quickReply, undefined);
    assert.equal(f.calls.at(-1).messages[0].contents.type, 'bubble');
    assert.match(text, scope === '88' ? /1 Pete/ : /1 Nut/);
    assert.doesNotMatch(text, scope === 'sena' ? /📍 88|Pete/ : /📍 OneShot|Nut/);
    assert.equal(
      f.db.prepare('SELECT payload FROM booking_clubs WHERE club=?').get(other).payload,
      beforeOther,
    );
  }
  // Menu buttons run existing shortcuts; unknown run keys are ignored.
  const callsBefore = f.calls.length;
  await post('badbot:run:help');
  assert.match(textOf(f.calls.at(-1)), /badbot bill/);
  await post('badbot:run:nope');
  assert.equal(f.calls.length, callsBefore + 1);
  await f.hook([f.event('', { type: 'postback', postback: { data: 'badbot:menu' } })]);
  assert.equal(f.calls.at(-1).messages.length, 1);
  assert.equal(menuButtons(f.calls.at(-1).messages[0]).length, 10);
  // The menu header fades green, like OneShot's cards.
  const menuHeader = f.calls.at(-1).messages[0].contents.header;
  assert.equal(menuHeader.backgroundColor, '#168B42');
  assert.deepEqual(menuHeader.background, {
    type: 'linearGradient',
    angle: '135deg',
    startColor: '#0E6B31',
    endColor: '#2FB35A',
  });
});

test('typed roster shortcuts select OneShot, วันช็อต, legacy Sena/เสนา, 88 or all courts', async t => {
  const f = fixture(t),
    date = future(1);
  f.seed('sena', [session(date)]);
  f.seed('88', [session(date, { names: 1 })], true, ['Pete']);
  for (const [text, scope] of [
    ['badbot รายชื่อ OneShot', 'sena'],
    ['แบดบอต ดูผู้ตี วันช็อต', 'sena'],
    ['badbot รายชื่อ SENA', 'sena'],
    ['แบดบอต ดูผู้ตี เสนา', 'sena'],
    ['badbot รายชื่อ 88', '88'],
    ['badbot ดูรายชื่อผู้เล่น ทั้งหมด', 'all'],
  ]) {
    assert.equal((await f.hook([f.event(text)])).status, 200);
    const result = textOf(f.calls.at(-1));
    assert.equal(result.includes('📍 OneShot'), scope !== '88');
    assert.equal(result.includes('📍 88'), scope !== 'sena');
  }
});

test('closed rounds stay visible with an explicit status and skipped rounds are excluded', async t => {
  const f = fixture(t),
    date = future(1);
  // The closed round must not land on a public holiday (5 Dec etc.), or 'skip' hides it.
  let closedDay = 2;
  while (holidayOn(future(closedDay))) closedDay++;
  const skipped = session(date);
  skipped.skipped = true;
  const doc = {
    settings: {
      ...defaultSettings(),
      enabled: true,
      weekdays: [nextWeekday()],
      weeks: 1,
      holidayPolicy: 'skip',
      holidays: [{ date, name: 'สนามหยุด' }],
    },
    settingsVersion: 1,
    seq: 5,
    sessions: [skipped, session(future(closedDay), { closed: true })],
  };
  f.db.prepare("UPDATE booking_clubs SET payload=? WHERE club='sena'").run(JSON.stringify(doc));
  await f.hook([f.event('แบดบอต รายชื่อ')]);
  assert.match(textOf(f.calls[0]), /ปิดรับจอง/);
  assert.match(textOf(f.calls[0]), /88\nยังไม่มีรอบเปิดรับ/);
});

test('waitlists are ordered and both venue headings survive very long rosters within LINE limits', async t => {
  const f = fixture(t),
    names = Array.from({ length: 200 }, (_, i) => 'Player ' + i + ' ' + 'ยาว'.repeat(25));
  // Disable automatic draws here: read-only reply formatting is what this checks.
  for (const club of ['sena', '88']) {
    f.seed(club, [session(future(1), { names: 200 })], true, names);
    const row = f.db.prepare('SELECT payload FROM booking_clubs WHERE club=?').get(club);
    const doc = JSON.parse(row.payload);
    doc.sessions[0].closed = true;
    f.db.prepare('UPDATE booking_clubs SET payload=? WHERE club=?').run(JSON.stringify(doc), club);
  }
  await f.hook([f.event('badbot รายชื่อ')]);
  const call = f.calls[0],
    text = textOf(call);
  assert(call.messages.length <= 5);
  // LINE caps a bubble at 30 KB and a carousel at 50 KB; altText at 400 characters.
  const [card] = call.messages;
  assert.equal(card.type, 'flex');
  assert(card.altText.length <= 400);
  assert(JSON.stringify(card.contents).length < 50000);
  for (const bubble of card.contents.contents) assert(JSON.stringify(bubble).length < 30000);
  assert.match(text, /OneShot[\s\S]*ปิดรับจอง[\s\S]*สำรอง · 192 คน[\s\S]*1 Player 8[\s\S]*88/);
  assert.match(text, /… อีก 182 คน ดูได้บนเว็บ/);
});

test('ordinary chat, unrelated postbacks, private chats, standby, and unlinked groups produce no replies', async t => {
  const f = fixture(t);
  const events = [
    f.event('ไปตีแบดกัน'),
    f.event('badbotany'),
    f.event('badbot', { mode: 'standby' }),
    f.event('badbot', { source: { type: 'user', userId: 'someone' } }),
    f.event('badbot', { source: { type: 'group', groupId: 'C' + 'b'.repeat(32) } }),
    f.event('', { type: 'postback', postback: { data: 'other:action' } }),
    f.event('', { type: 'postback', postback: { data: 'badbot:roster:unknown' } }),
    f.event('badbot', { replyToken: '' }),
  ];
  assert.equal((await f.hook(events)).status, 200);
  assert.equal(f.calls.length, 0);
});

test('invalid signatures do not send replies, and LINE verification with no events succeeds', async t => {
  const f = fixture(t);
  assert.equal((await f.hook([f.event()], { invalid: true })).status, 401);
  assert.equal((await f.hook([])).status, 200);
  assert.equal(f.calls.length, 0);
});

test('redelivered events never send a second reply, even if their reply token changes', async t => {
  const f = fixture(t),
    event = f.event();
  await f.hook([event, event]);
  await f.hook([
    { ...event, replyToken: 'replacement-token', deliveryContext: { isRedelivery: true } },
  ]);
  assert.equal(f.calls.length, 1);
  await f.hook([f.event()]);
  assert.equal(f.calls.length, 2);
});

test('transient LINE failure allows webhook retry; an expired token never falls back to Push', async t => {
  const f = fixture(t),
    event = f.event();
  f.status(503);
  assert.equal((await f.hook([event])).status, 503);
  f.status(200);
  assert.equal((await f.hook([event])).status, 200);
  assert.equal(f.calls.length, 2);
  f.status(400);
  const expired = f.event();
  assert.equal((await f.hook([expired])).status, 200);
  await f.hook([expired]);
  assert.equal(f.calls.length, 3);
});

test('booking URL override must be HTTPS and contains no account-link flow', async t => {
  const f = fixture(t);
  f.env.LINE_BOOKING_URL = 'https://booking.example/court#booking';
  await f.hook([f.event('badbot จอง')]);
  assert.equal(menuButtons(f.calls[0].messages[0])[0].action.uri, f.env.LINE_BOOKING_URL);
  f.env.LINE_BOOKING_URL = 'javascript:alert(1)';
  assert.equal((await f.hook([f.event()])).status, 503);
  assert.equal(f.calls.length, 1);
});

test('court links preserve custom query and fragment while overriding a stale club selection', async t => {
  const f = fixture(t);
  f.env.LINE_BOOKING_URL = 'https://booking.example/court?club=88&from=line#booking';
  await f.hook([f.event()]);
  const actions = menuButtons(f.calls[0].messages[0]).map(b => b.action);
  const sena = new URL(actions[0].uri),
    other = new URL(actions[1].uri);
  assert.equal(sena.searchParams.has('club'), false);
  assert.equal(other.searchParams.get('club'), '88');
  for (const url of [sena, other]) {
    assert.equal(url.searchParams.get('from'), 'line');
    assert.equal(url.hash, '#booking');
  }
});

test('English shortcuts route bookings, lists, matchups, completed Cup results and standings', async t => {
  const f = fixture(t);
  const date = future(1);
  const players = Array.from({ length: 8 }, (_, i) => 'Sena ' + (i + 1));
  f.seed('sena', [{ ...session(date, { names: 8 }), cupOverride: false }], true, players);
  f.seed('88', [session(date)], true, ['88 One', '88 Two']);
  for (const [club, label] of [
    ['sena', 'Sena'],
    ['88', '88'],
  ]) {
    const state = club === '88' ? 'club_state_88' : 'club_state';
    const history = club === '88' ? 'cup_history_88' : 'cup_history';
    const teams = [
      [label + ' One', label + ' Two'],
      [label + ' Three', label + ' Four'],
    ];
    const cup = { teams, matches: [{ a: 0, b: 1, sa: '', sb: '' }] };
    f.db
      .prepare(`UPDATE ${state} SET payload=json_set(payload,'$.cup',json(?)) WHERE id=1`)
      .run(JSON.stringify(cup));
    f.db.exec(
      `CREATE TABLE ${history} (id TEXT PRIMARY KEY,revision INTEGER,sequence INTEGER,payload TEXT)`,
    );
    f.db.prepare(`INSERT INTO ${history} VALUES ('saved',1,1,?)`).run(
      JSON.stringify({
        title: label + ' Cup ผลทดสอบ',
        date: future(-1),
        inBaseline: false,
        teams,
        matches: [{ a: 0, b: 1, sa: 21, sb: 14 }],
      }),
    );
  }
  const cases = [
    ['BOOK 88', /club=88#booking/],
    ['book oneshot', /\/court#booking/],
    ['book sena', /\/court#booking/],
    ['list', /📍 OneShot[\s\S]*📍 88/],
    ['list 88', /📍 88/],
    ['list oneshot', /📍 OneShot/],
    ['list sena', /📍 OneShot/],
    ['matchup oneshot', /เกม 1 Sena \d/],
    ['matchup sena', /เกม 1 Sena \d/],
    ['matchup 88cup', /เกม 1 88 One \/ 88 Two vs 88 Three \/ 88 Four/],
    ['matchup oneshotcup', /เกม 1 Sena One \/ Sena Two vs Sena Three \/ Sena Four/],
    ['matchup senacup', /เกม 1 Sena One \/ Sena Two vs Sena Three \/ Sena Four/],
    ['oneshotcup', /🥇\nSena One \/ Sena Two\nชนะ 1\/1 · แต้ม 21–14/],
    ['senacup', /🥇\nSena One \/ Sena Two\nชนะ 1\/1 · แต้ม 21–14/],
    ['88cup', /🥇\n88 One \/ 88 Two\nชนะ 1\/1 · แต้ม 21–14/],
    ['leaderboard', /OneShot Leaderboard[\s\S]*5\. [\s\S]*88 Leaderboard[\s\S]*88 One/],
    ['leaderboard oneshot', /OneShot Leaderboard[\s\S]*5\. /],
    ['leaderboard sena', /OneShot Leaderboard[\s\S]*5\. /],
    ['leaderboard 88', /88 Leaderboard[\s\S]*88 One/],
    [
      'help',
      /badbot leaderboard ·[^\n]+\nbadbot leaderboard oneshot ·[^\n]+\nbadbot leaderboard 88 ·/,
    ],
  ];
  for (const [command, expected] of cases) {
    assert.equal((await f.hook([f.event('badbot ' + command)])).status, 200, command);
    const reply = f.calls.at(-1);
    // Roster lists and tables are Flex cards; the rest stay plain text.
    assert(
      reply.messages.every(
        m =>
          m.type ===
          (/^(list|matchup|oneshotcup|senacup|88cup|leaderboard)/.test(command) ? 'flex' : 'text'),
      ),
      command,
    );
    assert.match(textOf(reply), expected, command);
    assert.doesNotMatch(textOf(reply), /\bLv\b|ownerHash/);
    // The web links live in each card's button.
    if (command.startsWith('leaderboard')) {
      const links = JSON.stringify(reply.messages);
      assert.equal(
        command === 'leaderboard 88' || command === 'leaderboard',
        links.includes('/court?club=88#leaderboard'),
        command,
      );
      assert.equal(command !== 'leaderboard 88', links.includes('/court#leaderboard'), command);
    }
    if (command === 'leaderboard oneshot' || command === 'leaderboard sena')
      assert.doesNotMatch(textOf(reply), /88 Leaderboard|88 One/);
    if (command === 'leaderboard 88')
      assert.doesNotMatch(textOf(reply), /OneShot Leaderboard|Sena One/);
  }
});

test('a withdrawal code tags the promoted player for real and shows that round', async t => {
  const f = fixture(t),
    userId = 'U' + 'b'.repeat(32),
    date = future(1);
  await prepareMembers(f.env.DB);
  f.db
    .prepare("INSERT INTO member_links VALUES(?,?,?,?,?,'approved',?)")
    .run(userId, 'sena', 'p2', 'Bomb', 'existing', new Date().toISOString());
  const round = session(date, { names: 3, capacity: 2 });
  round.registrations.splice(1, 1); // Bua withdrew: Bomb moved up to a confirmed spot.
  f.seed('sena', [round]);
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url === 'https://api.line.me/v2/bot/group/' + group + '/member/' + userId)
      return Response.json({ userId, displayName: 'Bomb' });
    assert.equal(url, 'https://api.line.me/v2/bot/message/reply');
    f.calls.push(JSON.parse(options.body));
    return Response.json({});
  });
  const code = await createNotice(f.env.DB, {
    club: 'sena',
    kind: 'withdraw',
    payload: { sessionId: date, date, promotedIds: ['p2'] },
  });
  const text = `➖ Bua ถอน ONESHOT ${noticeDay(date)} #${code}`;
  assert.equal((await f.hook([f.event(text)])).status, 200);
  assert.equal(f.calls.length, 1);
  const [tag, ...rest] = f.calls[0].messages;
  assert.equal(tag.type, 'textV2');
  assert.deepEqual(tag.substitution.m0, { type: 'mention', mentionee: { type: 'user', userId } });
  assert.match(
    tag.text,
    new RegExp(`^🎉 \\{m0\\}\\u200b+\\nได้สิทธิ์เล่น ONESHOT ${noticeDay(date)} แล้ว$`),
  );
  assert.deepEqual(
    rest.map(m => m.type),
    ['flex'],
  );
  const roster = flexText(rest[0].contents);
  assert.match(roster, /2 \/ 2 คน เต็ม/);
  assert.match(roster, /2 Bomb ⬆️/);
  // The same code again (copied, or redelivered with a new id) never replies twice.
  await f.hook([f.event(text)]);
  assert.equal(f.calls.length, 1);
});

test('a special-day cancel code tags linked players and names the rest', async t => {
  const f = fixture(t),
    userId = 'U' + 'c'.repeat(32),
    date = future(3);
  await prepareMembers(f.env.DB);
  f.db
    .prepare("INSERT INTO member_links VALUES(?,?,?,?,?,'approved',?)")
    .run(userId, 'sena', 'p2', 'Bomb', 'existing', new Date().toISOString());
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url === 'https://api.line.me/v2/bot/group/' + group + '/member/' + userId)
      return Response.json({ userId, displayName: 'Bomb' });
    assert.equal(url, 'https://api.line.me/v2/bot/message/reply');
    f.calls.push(JSON.parse(options.body));
    return Response.json({});
  });
  const code = await createNotice(f.env.DB, {
    club: 'sena',
    kind: 'specialCancel',
    payload: { date, title: 'ตีพิเศษ', playerIds: ['p2', 'p5'], names: ['Bomb', 'Pim'] },
  });
  const text = `❌ ยกเลิกตีพิเศษ ${noticeDay(date)} · ตีพิเศษ #${code}`;
  assert.equal((await f.hook([f.event(text)])).status, 200);
  assert.equal(f.calls.length, 1);
  const [tag, plain] = f.calls[0].messages;
  assert.equal(tag.type, 'textV2');
  assert.deepEqual(tag.substitution.m0, { type: 'mention', mentionee: { type: 'user', userId } });
  assert.match(tag.text, new RegExp(`ถูกยกเลิกแล้ว`));
  assert.match(tag.text, new RegExp(`วันตีพิเศษ ${noticeDay(date)} \\(ตีพิเศษ\\)`));
  assert.equal(plain.type, 'text');
  assert.match(plain.text, /^❌ Pim · วันตีพิเศษ /);
  assert.equal(f.calls[0].messages.length, 2);
});

test('a special-day move code tags the list and shows the card at the new date', async t => {
  const f = fixture(t),
    userId = 'U' + 'd'.repeat(32),
    from = future(2),
    to = future(4);
  await prepareMembers(f.env.DB);
  f.db
    .prepare("INSERT INTO member_links VALUES(?,?,?,?,?,'approved',?)")
    .run(userId, 'sena', 'p0', 'Nut', 'existing', new Date().toISOString());
  f.seed('sena', [
    {
      ...session(to, { names: 1 }),
      special: { title: 'ตีวันเสาร์', venue: 'Smash Arena', mapUrl: '' },
      specialVersion: 2,
    },
  ]);
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url === 'https://api.line.me/v2/bot/group/' + group + '/member/' + userId)
      return Response.json({ userId, displayName: 'Nut' });
    assert.equal(url, 'https://api.line.me/v2/bot/message/reply');
    f.calls.push(JSON.parse(options.body));
    return Response.json({});
  });
  const code = await createNotice(f.env.DB, {
    club: 'sena',
    kind: 'specialMove',
    payload: { from, to, title: 'ตีวันเสาร์', playerIds: ['p0'], names: ['Nut'] },
  });
  await f.hook([f.event(`📅 ย้ายตีพิเศษ #${code}`)]);
  const [tag, card] = f.calls[0].messages;
  assert.equal(tag.type, 'textV2');
  assert.match(tag.text, new RegExp(`ตีวันเสาร์ ย้ายจาก ${noticeDay(from)} เป็น ${noticeDay(to)}`));
  assert.equal(card.type, 'flex');
  assert.match(flexText(card.contents), /⭐ ตีวันเสาร์/);
});

test('round change codes tag the list: special time change and reopen add the card, cancel does not', async t => {
  const f = fixture(t),
    userId = 'U' + 'e'.repeat(32),
    special = future(2),
    weekly = future(3);
  await prepareMembers(f.env.DB);
  f.db
    .prepare("INSERT INTO member_links VALUES(?,?,?,?,?,'approved',?)")
    .run(userId, 'sena', 'p0', 'Nut', 'existing', new Date().toISOString());
  f.seed('sena', [
    {
      ...session(special, { names: 1 }),
      start: '14:00',
      end: '17:00',
      special: { title: 'ตีวันเสาร์', venue: 'Smash Arena', mapUrl: '' },
      specialVersion: 2,
    },
    session(weekly, { names: 1 }),
  ]);
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url === 'https://api.line.me/v2/bot/group/' + group + '/member/' + userId)
      return Response.json({ userId, displayName: 'Nut' });
    assert.equal(url, 'https://api.line.me/v2/bot/message/reply');
    f.calls.push(JSON.parse(options.body));
    return Response.json({});
  });
  const people = { playerIds: ['p0'], names: ['Nut'] };
  const send = async (kind, payload) => {
    const code = await createNotice(f.env.DB, { club: 'sena', kind, payload });
    await f.hook([f.event('แจ้ง #' + code)]);
    return f.calls.at(-1).messages;
  };
  let [tag, card] = await send('specialChange', {
    ...people,
    sessionId: special,
    date: special,
    title: 'ตีวันเสาร์',
    start: '14:00',
    end: '17:00',
    venue: 'Smash Arena',
  });
  assert.equal(tag.type, 'textV2');
  assert.match(tag.text, /ตีวันเสาร์ .+ เปลี่ยนเป็น 14:00–17:00 น\. · Smash Arena แล้วนะ/);
  assert.equal(card.type, 'flex');
  const cancelled = await send('roundCancel', {
    ...people,
    sessionId: weekly,
    date: weekly,
    start: '19:00',
    end: '21:00',
  });
  assert.equal(cancelled.length, 1);
  assert.match(cancelled[0].text, /^❌ \{m0\}.*รอบ ONESHOT .+ 19:00–21:00 น\. ถูกยกเลิกแล้ว/s);
  [tag, card] = await send('roundReopen', {
    ...people,
    sessionId: weekly,
    date: weekly,
    start: '19:00',
    end: '21:00',
  });
  assert.match(tag.text, /กลับมาตีตามเดิมแล้ว/);
  assert.equal(card.type, 'flex');
});

test('a paid-in-full code replies with the bill summary and who paid cash', async t => {
  const f = fixture(t);
  f.db.exec(
    'CREATE TABLE bills(id TEXT PRIMARY KEY,club TEXT,session_date TEXT,revision INTEGER,payload TEXT,closed_at INTEGER,slips_removed INTEGER DEFAULT 0, created_at INTEGER)',
  );
  const id = 'c'.repeat(32);
  f.db.prepare('INSERT INTO bills (id,club,session_date,revision,payload) VALUES(?,?,?,0,?)').run(
    id,
    'sena',
    '2026-11-14',
    JSON.stringify({
      payers: [
        {
          name: 'Nut',
          amount: 8500,
          status: 'paid',
          method: 'transfer',
          paidAt: 2000,
          shares: [{ name: 'Nut' }, { name: 'Guest' }],
        },
        { name: 'Bua', amount: 9000, status: 'paid', method: 'cash', paidAt: 1000, shares: [] },
      ],
    }),
  );
  const code = await createNotice(f.env.DB, {
    club: 'sena',
    kind: 'paid',
    payload: { billId: id },
  });
  assert.equal((await f.hook([f.event('💵 Bua จ่ายบิล … #' + code)])).status, 200);
  assert.deepEqual(
    f.calls[0].messages.map(m => m.type),
    ['flex'],
  );
  assert.equal(
    f.calls[0].messages[0].altText,
    '✅ บิล ONESHOT ส. 14 พ.ย. จ่ายครบ 3/3 · รวม 175 บ.',
  );
  // Paid order (Bua first), each person's amount and how they paid, then the total.
  assert.equal(
    textOf(f.calls[0]),
    [
      'ได้รับยอดครบถ้วนแล้วค่า ไว้มาเล่นกันใหม่อีกน้า 🥰🎉',
      '✅ บิล ONESHOT ส. 14 พ.ย. · 📲 โอน 1 · 💵 เงินสด 1',
      'ได้รับแล้ว',
      '฿175 ครบแล้ว ✓',
      'จ่ายแล้ว 3/3 คน', // Nut paid for a guest too: three people, two bill lines
      'รายชื่อคนจ่าย',
      'B Bua 💵 เงินสด 90', // no badge in this roster: a round initial instead
      'N Nut (รวม Guest) 📲 โอน 85',
      'รวม 175 บ.',
      'ขุนเงินเก็บครบแล้ว ไปตีแบดกันต่อน้า 🏸',
    ].join('\n'),
  );
});

test("notice codes answer in any linked group (not only their club's), and survive a failed reply", async t => {
  const f = fixture(t);
  f.db.exec(
    'CREATE TABLE bills(id TEXT PRIMARY KEY,club TEXT,session_date TEXT,revision INTEGER,payload TEXT,closed_at INTEGER,slips_removed INTEGER DEFAULT 0, created_at INTEGER)',
  );
  f.db
    .prepare('INSERT INTO bills (id,club,session_date,revision,payload) VALUES(?,?,?,0,?)')
    .run(
      'd'.repeat(32),
      '88',
      '2026-11-14',
      JSON.stringify({ payers: [{ name: 'Nut', amount: 100, status: 'paid', method: 'cash' }] }),
    );
  const other = await createNotice(f.env.DB, {
    club: '88',
    kind: 'paid',
    payload: { billId: 'd'.repeat(32) },
  });
  // A chat no club is linked to gets nothing, and the code stays usable.
  const stranger = f.event('x #' + other);
  stranger.source = { ...stranger.source, groupId: 'C' + 'b'.repeat(32) };
  await f.hook([stranger]);
  assert.equal(f.calls.length, 0);
  // 2026-11-15: an 88 booking posted in the Sena group got no reply; it should.
  f.status(503);
  assert.equal((await f.hook([f.event('x #' + other)])).status, 503);
  f.status(200);
  assert.equal((await f.hook([f.event('x #' + other)])).status, 200);
  assert.equal(f.calls.length, 2);
  assert.match(textOf(f.calls[1]), /✅ บิล 88 ส\. 14 พ\.ย\.[\s\S]*จ่ายแล้ว 1\/1 คน/);
  await f.hook([f.event('ordinary chat #zzzzz')]);
  assert.equal(f.calls.length, 2);
});

test('a booking code lists the nearest booked round, sums up the other days and offers free buttons', async t => {
  const f = fixture(t),
    [d1, d2] = [future(1), future(2)];
  const later = session(d2, { names: 3, capacity: 2 });
  f.seed('sena', [session(d1, { names: 3 }), later]);
  const code = await createNotice(f.env.DB, {
    club: 'sena',
    kind: 'book',
    payload: { playerId: 'p2', sessionIds: [d1, d2] },
  });
  assert.equal((await f.hook([f.event('🏸 Bomb จอง SENA #' + code)])).status, 200);
  const reply = f.calls[0];
  const text = textOf(reply);
  assert.deepEqual(
    reply.messages.map(m => m.type),
    ['flex'],
  );
  assert.match(text, /3 \/ 8 คน/);
  assert.match(text, /3 Bomb ✨/);
  assert.match(text, new RegExp(`📅 วันอื่นที่ Bomb จอง\\n${noticeDay(d2)} 2/2 · สำรอง 1`));
  assert.match(reply.messages[0].altText, /· จองวันอื่นอีก 1 วัน$/);
  assert.doesNotMatch(
    text.split('📅')[0],
    /สำรอง · 1 คน/,
    'only the nearest round is listed in full',
  );
  const items = reply.messages.at(-1).quickReply.items;
  assert.deepEqual(
    items.map(i => [i.action.label, i.action.data]),
    [[noticeDay(d2), 'badbot:round:sena:' + d2]],
  );
  // The button shows that day's full list (a free reply to the postback).
  await f.hook([
    f.event('', {
      type: 'postback',
      postback: { data: 'badbot:round:sena:' + d2 },
      message: undefined,
    }),
  ]);
  const second = textOf(f.calls[1]);
  assert.match(second, /2 \/ 2 คน เต็ม/);
  assert.match(second, /⏳ สำรอง · 1 คน\n1 Bomb/);
});

test('a withdrawal with nobody moving up still answers with that round', async t => {
  const f = fixture(t),
    date = future(1);
  f.seed('sena', [session(date, { names: 2 })]);
  const code = await createNotice(f.env.DB, {
    club: 'sena',
    kind: 'withdraw',
    payload: { sessionId: date, date, promotedIds: [] },
  });
  await f.hook([f.event('➖ Bomb ถอน SENA #' + code)]);
  assert.equal(f.calls[0].messages.length, 1);
  assert.equal(f.calls[0].messages[0].type, 'flex');
  assert.match(textOf(f.calls[0]), /2 \/ 8 คน[\s\S]*1 Nut 2 Bua/);
  assert.doesNotMatch(textOf(f.calls[0]), /⬆️/);
});

test('an opened-bill code replies with who still owes on that court, tagging linked members', async t => {
  const f = fixture(t),
    userId = 'U' + 'e'.repeat(32);
  f.env.LINE_MEMBER_AUTH_ENABLED = 'true';
  f.env.LINE_LIFF_ID = '12345-test';
  await prepareMembers(f.env.DB);
  f.db.exec(
    'CREATE TABLE bills(id TEXT PRIMARY KEY,club TEXT,session_date TEXT,revision INTEGER,payload TEXT,closed_at INTEGER,slips_removed INTEGER DEFAULT 0)',
  );
  f.db.prepare('INSERT INTO bills VALUES(?,?,?,0,?,NULL,0)').run(
    'f'.repeat(32),
    'sena',
    future(0),
    JSON.stringify({
      payers: [{ name: 'Nut', payerKey: 'member:p0', amount: 8500, status: 'unpaid' }],
    }),
  );
  f.db
    .prepare("INSERT INTO member_links VALUES(?,?,?,?,?,'approved',?)")
    .run(userId, 'sena', 'p0', 'Nut', 'existing', new Date().toISOString());
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url === 'https://api.line.me/v2/bot/group/' + group + '/member/' + userId)
      return Response.json({ userId, displayName: 'Nut' });
    f.calls.push(JSON.parse(options.body));
    return Response.json({});
  });
  const code = await createNotice(f.env.DB, {
    club: 'sena',
    kind: 'bill',
    payload: { billId: 'f'.repeat(32) },
  });
  await f.hook([f.event('🧾 เปิดบิล SENA #' + code)]);
  const [summary, tag] = f.calls[0].messages;
  assert.match(summary.altText, /^💸 บิลค้าง · OneShot/);
  assert.match(summaryOf(summary), /Nut 85 บ\./);
  assert.deepEqual(tag.substitution.m0.mentionee, { type: 'user', userId });
});

test('a resend-slip code tags the payer with the link; it stays quiet once they have resent', async t => {
  const f = fixture(t),
    userId = 'U' + 'd'.repeat(32),
    billId = '9'.repeat(32);
  f.env.LINE_MEMBER_AUTH_ENABLED = 'true';
  f.env.LINE_LIFF_ID = '12345-test';
  await prepareMembers(f.env.DB);
  f.db.exec(
    'CREATE TABLE bills(id TEXT PRIMARY KEY,club TEXT,session_date TEXT,revision INTEGER,payload TEXT,closed_at INTEGER,slips_removed INTEGER DEFAULT 0)',
  );
  const save = status =>
    f.db.prepare('INSERT OR REPLACE INTO bills VALUES(?,?,?,0,?,NULL,0)').run(
      billId,
      'sena',
      '2026-11-14',
      JSON.stringify({
        payers: [{ id: 'x1', name: 'Nut', payerKey: 'member:p0', amount: 8500, status }],
      }),
    );
  save('rejected');
  f.db
    .prepare("INSERT INTO member_links VALUES(?,?,?,?,?,'approved',?)")
    .run(userId, 'sena', 'p0', 'Nut', 'existing', new Date().toISOString());
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url === 'https://api.line.me/v2/bot/group/' + group + '/member/' + userId)
      return Response.json({ userId, displayName: 'Nut' });
    f.calls.push(JSON.parse(options.body));
    return Response.json({});
  });
  const code = () =>
    createNotice(f.env.DB, {
      club: 'sena',
      kind: 'resubmit',
      payload: { billId, payerId: 'x1' },
    });
  await f.hook([f.event('⚠️ สลิปของ Nut ใช้ไม่ได้ #' + (await code()))]);
  const [message] = f.calls[0].messages;
  assert.equal(message.type, 'textV2');
  assert.deepEqual(message.substitution.m0.mentionee, { type: 'user', userId });
  assert.match(
    message.text,
    /^⚠️ \{m0\}​+\nกรุณาส่งสลิปใหม่ที่ https:\/\/liff\.line\.me\/12345-test\?/,
  );
  assert.match(message.text, /page=pay/);
  save('paid');
  await f.hook([f.event('⚠️ สลิปของ Nut ใช้ไม่ได้ #' + (await code()))]);
  assert.equal(f.calls.length, 1, 'already resent, nothing to chase');
});

test('roster cards pick the pre-rendered badge picture for each job level', () => {
  const o = 'https://x.test';
  assert.equal(badgeImage(o, null), o + '/badges/novice.png');
  assert.equal(badgeImage(o, { line: 'red', plays: 4 }), o + '/badges/novice.png');
  assert.equal(badgeImage(o, { line: 'red', plays: 5 }), o + '/badges/red-1.png');
  assert.equal(badgeImage(o, { line: 'pink', plays: 15 }), o + '/badges/pink-2.png');
  assert.equal(badgeImage(o, { line: 'blue', plays: 30 }), o + '/badges/blue-3-0.png');
  assert.equal(badgeImage(o, { line: 'blue', plays: 95 }), o + '/badges/blue-3-2.png');
  assert.equal(badgeImage(o, { line: 'blue', plays: 999 }), o + '/badges/blue-3-5.png');
  assert.equal(badgeImage(o, { line: 'purple', plays: 50 }), o + '/badges/novice.png');
  // Every picture a card can point at exists in public/ (scripts/render-badges.cjs).
  const plays = [0, 5, 15, ...[0, 1, 2, 3, 4, 5].map(s => 30 + 30 * s)];
  for (const line of globalThis.SenaJobRules.LINES)
    for (const n of plays) {
      const file = badgeImage('public', { line, plays: n });
      assert(existsSync(new URL('./' + file, import.meta.url)), file);
    }
  assert(existsSync(new URL('./public/badges/blank.png', import.meta.url)));
});

test('roster cards show badges, only the latest Cup 🥇 and 💩, guests and who just joined', () => {
  const data = {
    roster: [
      { id: 'a', name: 'Champ', award: '🥇', badge: { line: 'red', plays: 95, titles: 3 } },
      { id: 'b', name: 'Last', award: '💩', badge: { line: 'green', plays: 6, titles: 1 } },
      { id: 'c', name: 'New', award: '', badge: { line: 'blue', plays: 0, titles: 0 } },
      { id: 'd', name: 'Old', award: '', badge: { line: 'pink', plays: 40, titles: 2 } },
    ],
  };
  const session = {
    date: '2026-11-21',
    start: '19:00',
    end: '22:00',
    capacity: 5,
    confirmedCount: 5,
    waitlistCount: 0,
    courtNumbers: '3, 4',
    registrations: [
      { playerId: 'a', status: 'confirmed', position: 1 },
      { playerId: 'b', status: 'confirmed', position: 2 },
      { playerId: 'g1', status: 'confirmed', position: 3, guest: { name: 'Pal', hostId: 'a' } },
      { playerId: 'c', status: 'confirmed', position: 4 },
      { playerId: 'd', status: 'confirmed', position: 5 },
    ],
  };
  const bubble = rosterBubble(data, 'sena', session, {
    origin: 'https://x.test',
    bookUrl: 'https://x.test/court#booking',
    updated: '20:15',
    highlight: new Map([['c', '✨']]),
  });
  const text = flexText(bubble);
  assert.match(text, /^📍 OneShot · ส\. 21 พ\.ย\.\n19:00–22:00 น\. · คอร์ต 3, 4/);
  assert.match(text, /5 \/ 5 คน เต็ม/);
  // Only the latest Cup's winner and last place carry a mark; past champions
  // (Old won twice before) get none, and there is no 👑 history tag.
  assert.match(text, /1 🥇 Champ 2 💩 Last\n3 Pal \(แขกของ Champ\) 4 New ✨\n5 Old/);
  assert.doesNotMatch(text, /👑/);
  const icons = JSON.stringify(bubble).match(/https:\/\/x\.test\/badges\/[\w-]+\.png/g);
  assert.deepEqual(icons, [
    'https://x.test/badges/red-3-2.png',
    'https://x.test/badges/green-1.png',
    'https://x.test/badges/novice.png',
    'https://x.test/badges/novice.png',
    'https://x.test/badges/pink-3-0.png',
  ]);
  const rows = bubble.body.contents.slice(3, 6);
  assert.equal(rows.length, 3);
  for (const r of rows) {
    assert.equal(r.layout, 'horizontal');
    assert.equal(r.alignItems, 'flex-start');
    assert.equal(r.contents.length, 2);
  }
  const cells = rows.flatMap(r => r.contents).slice(0, 5);
  assert.equal(BADGE_SIZE, '32px');
  for (const c of cells) {
    assert.equal(c.layout, 'horizontal');
    assert.equal(c.alignItems, 'center');
    assert.equal(c.contents[1].type, 'image');
    assert.equal(c.contents[1].size, '32px');
    assert.equal(c.contents[1].flex, 0);
  }
  assert.equal(bubble.footer.contents[0].action.uri, 'https://x.test/court#booking');
  assert.deepEqual(flexProblems(bubble), []);
});

test('full 30+10 roster card and 2-club carousel stay well inside LINE size limits', () => {
  const roster = Array.from({ length: 40 }, (_, i) => ({
    id: 'p' + i,
    name: 'ผู้เล่นทดสอบคนที่' + (i + 1),
    award: i === 0 ? '🥇' : i === 39 ? '💩' : '',
    badge: { line: 'nemesis', plays: 180 },
  }));
  const session = {
    date: '2026-11-21',
    start: '18:00',
    end: '21:00',
    capacity: 30,
    confirmedCount: 30,
    waitlistCount: 10,
    courtNumbers: '1-4',
    registrations: roster.map((p, i) => ({
      playerId: p.id,
      status: i < 30 ? 'confirmed' : 'waitlist',
      position: i + 1,
    })),
  };
  const bubble = rosterBubble({ roster }, 'sena', session, {
    origin: 'https://sena-web.example.workers.dev',
    bookUrl: 'https://liff.line.me/1234567890-abcdefgh',
    updated: '19:30',
  });
  const bubbleBytes = new TextEncoder().encode(JSON.stringify(bubble)).length;
  const carousel = flexMessage([bubble, bubble], 'รายชื่อเสนา · รายชื่อ 88');
  const carouselBytes = new TextEncoder().encode(JSON.stringify(carousel.contents)).length;
  assert(bubbleBytes < 30000, `bubble too large: ${bubbleBytes}`);
  assert(carouselBytes < 50000, `carousel too large: ${carouselBytes}`);
  assert.deepEqual(flexProblems(carousel.contents), []);
});

test('a roster card LINE rejects is resent once as plain text; an expired token is not', async t => {
  const f = fixture(t),
    date = future(1);
  f.seed('sena', [session(date)]);
  const bodies = [];
  let reject = true;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const body = JSON.parse(options.body);
    bodies.push(body);
    if (reject && body.messages.some(m => m.type === 'flex'))
      return Response.json(
        {
          message: 'A message (messages[0]) in the request body is invalid',
          details: [{ property: 'messages[0].contents.body', message: 'invalid' }],
        },
        { status: 400 },
      );
    return Response.json({});
  });
  assert.equal((await f.hook([f.event('badbot รายชื่อ')])).status, 200);
  assert.equal(bodies.length, 2);
  const [fallback] = bodies[1].messages;
  assert.equal(fallback.type, 'text');
  assert.match(fallback.text, /📍 OneShot[\s\S]*1 Nut 2 Bua[\s\S]*━━━━━━━━━━[\s\S]*📍 88/);
  assert.deepEqual(
    fallback.quickReply.items.map(i => i.action.data),
    ['badbot:roster:sena', 'badbot:roster:88'],
  );
  // A spent reply token (no validation details) is never retried.
  reject = false;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    bodies.push(JSON.parse(options.body));
    return Response.json({ message: 'Invalid reply token' }, { status: 400 });
  });
  await f.hook([f.event('badbot รายชื่อ')]);
  assert.equal(bodies.length, 3);
});

test('a summary card LINE rejects with its real error shape is resent as plain text', async t => {
  const f = fixture(t);
  f.db.exec(
    'CREATE TABLE bills(id TEXT PRIMARY KEY,club TEXT,session_date TEXT,revision INTEGER,payload TEXT,closed_at INTEGER,slips_removed INTEGER DEFAULT 0, created_at INTEGER)',
  );
  const id = 'd'.repeat(32);
  f.db.prepare('INSERT INTO bills (id,club,session_date,revision,payload) VALUES(?,?,?,0,?)').run(
    id,
    'sena',
    '2026-11-14',
    JSON.stringify({
      payers: [
        { name: 'Bua', amount: 9000, status: 'paid', method: 'cash', paidAt: 1, shares: [] },
      ],
    }),
  );
  const code = await createNotice(f.env.DB, {
    club: 'sena',
    kind: 'paid',
    payload: { billId: id },
  });
  const bodies = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const body = JSON.parse(options.body);
    bodies.push(body);
    // What LINE answered in production (2026-11-15): the index is only in the
    // message, the property is relative to the flex contents.
    if (body.messages.some(m => m.type === 'flex'))
      return Response.json(
        {
          message: 'A message (messages[0]) in the request body is invalid',
          details: [{ property: '/body/contents/3', message: 'invalid box content type' }],
        },
        { status: 400 },
      );
    return Response.json({});
  });
  assert.equal((await f.hook([f.event('💵 Bua จ่ายบิล … #' + code)])).status, 200);
  assert.equal(bodies.length, 2);
  assert.equal(bodies[1].messages[0].type, 'text');
  assert.match(bodies[1].messages[0].text, /ได้รับยอดครบถ้วน[\s\S]*Bua/);
});

test('bill summary cards show each person with badge, latest 🥇/💩, amount and how they paid', () => {
  const roster = [
    { id: 'p1', name: 'Champ', award: '🥇', badge: { line: 'red', plays: 95 } },
    { id: 'p2', name: 'Last', award: '💩', badge: { line: 'green', plays: 6 } },
  ];
  const info = {
    club: 'sena',
    label: 'SENA ส. 14 พ.ย.',
    full: false,
    total: 4,
    paidPeople: 4, // Last also covers Pal
    totalPeople: 5,
    paid: [
      { name: 'Champ', payerKey: 'member:p1', amount: 12000, method: 'transfer', shares: [] },
      {
        name: 'Last',
        payerKey: 'member:p2',
        amount: 24000,
        method: 'cash',
        shares: [{ name: 'Last' }, { name: 'Pal' }],
      },
      { name: 'Old', payerKey: 'legacy', amount: 12000, method: 'transfer' },
    ],
    owing: [{ name: 'Late', payerKey: 'member:p9', amount: 12000 }],
    paidSum: 48000,
    transfer: { count: 2, sum: 24000 },
    cash: { count: 1, sum: 24000 },
  };
  const bubble = paidBubble(info, roster, 'https://x.test');
  // LINE refused the first real card: badge icons sat in horizontal boxes.
  assert.deepEqual(flexProblems(bubble), []);
  assert.equal(
    flexText(bubble),
    [
      'แงงง ขุนเงินแอบเหงา บิลยังรอคนโอนอยู่น้าาา',
      '💸 บิล SENA ส. 14 พ.ย. · 📲 โอน 2 · 💵 เงินสด 1',
      'ได้รับแล้ว',
      '฿480 ขาด 1 คน',
      'จ่ายแล้ว 4/5 คน',
      'รายชื่อคนจ่าย',
      '🥇 Champ 📲 โอน 120',
      '💩 Last (รวม Pal) 💵 เงินสด 240',
      'O Old 📲 โอน 120', // not in the roster: a round initial instead of a badge
      'L Late ยังไม่จ่าย 120',
      'รวม 480 บ.',
      'ใครยังไม่จ่าย กด "บิลค้าง" ในเมนูได้เลยค่ะ',
    ].join('\n'),
  );
  // Not paid in full: the "pleading" mascot and a pink price tag.
  assert.equal(bubble.hero.url, 'https://x.test/mascot/hero-remind.jpg?v=1');
  const tag = b => b.body.contents[1];
  assert.equal(tag(bubble).background.endColor, '#E25563');
  const full = { ...info, full: true, paid: [...info.paid, ...info.owing], owing: [] };
  assert.equal(
    paidBubble(full, roster, 'https://x.test').hero.url,
    'https://x.test/mascot/hero-done.jpg?v=1',
  );
  // Paid in full the tag fades between two shades of the club's colour.
  assert.deepEqual(tag(paidBubble(full, roster, 'https://x.test')).background, {
    type: 'linearGradient',
    angle: '135deg',
    startColor: '#34C892',
    endColor: '#0E8F67',
  });
  assert.equal(
    tag(paidBubble({ ...full, club: '88' }, roster, 'https://x.test')).backgroundColor,
    '#2558B0',
    '88 is blue',
  );
  // One chick per person: four mint (paid), one faded.
  const chicks = JSON.stringify(bubble.body.contents[2]);
  assert.equal(chicks.match(/mascot\/chick\.png/g).length, 4);
  assert.equal(chicks.match(/mascot\/chick-off\.png/g).length, 1);
  assert.deepEqual(JSON.stringify(bubble).match(/https:\/\/x\.test\/badges\/[\w-]+\.png/g), [
    'https://x.test/badges/red-3-2.png',
    'https://x.test/badges/green-1.png',
  ]);
  const paidRows = bubble.body.contents[3].contents.slice(1, 5);
  assert.deepEqual(
    paidRows.slice(0, 2).map(r => r.contents[0]),
    [
      { type: 'image', url: 'https://x.test/badges/red-3-2.png', size: '32px', flex: 0 },
      { type: 'image', url: 'https://x.test/badges/green-1.png', size: '32px', flex: 0 },
    ],
  );
  for (const r of paidRows.slice(2)) {
    assert.equal(r.contents[0].width, '32px');
    assert.equal(r.contents[0].height, '32px');
  }
  // A huge bill stays inside LINE's 30 KB bubble limit.
  const many = {
    ...info,
    paid: Array.from({ length: 200 }, (_, i) => ({ ...info.paid[0], name: 'P' + i })),
  };
  const big = JSON.stringify(paidBubble(many, roster, 'https://x.test'));
  assert(big.length < 30000);
  assert.match(flexText(JSON.parse(big)), /… อีก 161 คน/);
});

test('table cards: schedule cap and rest marks, podium order, shared first place', () => {
  const make = n =>
    Array.from({ length: n }, (_, i) => ({
      round: i + 1,
      left: ['A' + i, 'B' + i],
      right: ['C' + i, 'D' + i],
      rest: i === 2,
    }));
  // A usual night (10 games) shows every game, with the rest legend.
  const schedule = gamesBubble({
    club: 'sena',
    title: 'T',
    games: make(10),
    url: 'https://x.test/court',
  });
  const text = flexText(schedule);
  assert.match(text, /เกม 10 A9 \/ B9 vs C9 \/ D9\nแถบเหลือง = เว้นพักก่อนเกมนี้/);
  assert.doesNotMatch(text, /อีก/);
  assert.equal(schedule.footer.contents[0].action.uri, 'https://x.test/court');
  // Only a very long schedule is cut, and even long names stay inside LINE's 30 KB.
  assert.match(
    flexText(gamesBubble({ club: 'sena', title: 'T', games: make(30) })),
    /เกม 20 .*\n… อีก 10 เกม/,
  );
  const long = make(30).map(g => ({ ...g, left: ['ยาว'.repeat(40), 'ยาว'.repeat(40)] }));
  assert(JSON.stringify(gamesBubble({ club: '88', title: 'T', games: long })).length < 30000);

  const row = (name, w) => ({ name, w, played: 10 });
  const board = leaderboardBubble({
    club: 'sena',
    rows: ['ต้น', 'แนน', 'เจ', 'โอ๊ต', 'มิ้นท์', 'ไม่โชว์'].map((n, i) => row(n, 9 - i)),
    url: 'https://x.test/court#leaderboard',
  });
  // Podium blocks stand 2nd · 1st · 3rd with 1st the tallest; 4th and 5th are rows.
  const [podium] = board.body.contents;
  assert.deepEqual(
    podium.contents.map(b => b.contents[1].text),
    ['แนน', 'ต้น', 'เจ'],
  );
  assert.deepEqual(
    podium.contents.map(b => b.height),
    ['104px', '118px', '96px'],
  );
  assert.match(
    flexText(board),
    /🥈\nแนน\nชนะ 8\/10 🥇\nต้น\nชนะ 9\/10 🥉\nเจ\nชนะ 7\/10\n4\. โอ๊ต ชนะ 6\/10\n5\. มิ้นท์ ชนะ 5\/10\nดูอันดับทั้งหมด$/,
  );
  assert.doesNotMatch(flexText(board), /ไม่โชว์/);
  // Fewer than three players: plain rows, no podium.
  const small = leaderboardBubble({ club: '88', rows: [row('หนึ่ง', 3), row('สอง', 2)] });
  assert.equal(flexText(small).includes('🥇'), false);
  assert.match(flexText(small), /1\. หนึ่ง ชนะ 3\/10\n2\. สอง ชนะ 2\/10/);

  const cup = cupResultBubble({
    club: 'sena',
    title: 'Sena Cup #12',
    date: 'ส. 7 พ.ย.',
    rows: [
      { rank: 1, name: 'A / B', w: 3, played: 4, pf: 80, pa: 60 },
      { rank: 1, name: 'C / D', w: 3, played: 4, pf: 80, pa: 60 },
      { rank: 3, name: 'E / F', w: 1, played: 4, pf: 50, pa: 70 },
    ],
  });
  assert.equal(
    flexText(cup),
    [
      '🏆 Sena Cup #12',
      'ส. 7 พ.ย.',
      '🥇',
      'A / B',
      'ชนะ 3/4 · แต้ม 80–60',
      'C / D',
      'ชนะ 3/4 · แต้ม 80–60',
      '3. E / F 1/4 · 50–70',
    ].join('\n'),
  );
  // The leaderboard keeps its gold fade; the schedule takes the club's gradient.
  assert.equal(board.header.background.startColor, '#B8860B');
  assert.equal(schedule.header.background.startColor, '#0E6B31');
  for (const b of [schedule, board, small, cup]) assert.deepEqual(flexProblems(b), []);
});

test('matchup lists show guests and invited friends by name only', async t => {
  const f = fixture(t);
  const date = future(1);
  const round = { ...session(date, { names: 7 }), rounds: 2 };
  round.registrations.push({
    id: 'g1',
    playerId: 'g1',
    seq: 7,
    source: 'manual',
    ownerHash: 'x',
    guest: { name: 'Pal', gender: 'M', hostId: 'p0' },
  });
  round.registrations[6].invitedBy = 'p0'; // a member friend booked and paid for by p0
  f.seed(
    'sena',
    [{ ...round, cupOverride: false }],
    true,
    Array.from({ length: 8 }, (_, i) => 'Sena ' + (i + 1)),
  );
  await f.hook([f.event('badbot matchup sena')]);
  const reply = textOf(f.calls.at(-1));
  assert.match(reply, /\bPal\b/);
  assert.doesNotMatch(reply, /แขกของ|จองโดย|จ่ายแทน/);
});

test('matchup card for a special day shows ⭐ and its venue', async t => {
  const f = fixture(t);
  const round = {
    ...session(future(1), { names: 8 }),
    rounds: 2,
    start: '13:00',
    end: '16:00',
    courtNumbers: '3, 4',
    special: { title: '', venue: 'Smash Arena', mapUrl: '' },
    specialVersion: 1,
  };
  f.seed(
    'sena',
    [round],
    true,
    Array.from({ length: 8 }, (_, i) => 'Sena ' + (i + 1)),
  );
  await f.hook([f.event('badbot matchup sena')]);
  const reply = textOf(f.calls.at(-1));
  assert.match(reply, /⭐ คู่ตีพิเศษ/);
  assert.match(reply, /13:00–16:00 น\. · Smash Arena · คอร์ต 3, 4/);
});

test("a new special-day code replies with that day's roster card", async t => {
  const f = fixture(t);
  const date = future(2);
  const round = {
    ...session(date, { names: 1 }),
    start: '13:00',
    end: '16:00',
    special: { title: 'ตีพิเศษ', venue: 'Smash Arena', mapUrl: '' },
    specialVersion: 1,
  };
  f.seed('sena', [session(future(1)), round]);
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://api.line.me/v2/bot/message/reply');
    f.calls.push(JSON.parse(options.body));
    return Response.json({});
  });
  const code = await createNotice(f.env.DB, {
    club: 'sena',
    kind: 'specialNew',
    payload: { sessionId: date },
  });
  await f.hook([f.event(`⭐ เปิดตีพิเศษ ${noticeDay(date)} #${code}`)]);
  assert.equal(f.calls.length, 1);
  assert.deepEqual(
    f.calls[0].messages.map(m => m.type),
    ['flex'],
  );
  const card = flexText(f.calls[0].messages[0].contents);
  assert.match(card, /⭐ ตีพิเศษ/);
  assert.match(card, /13:00–16:00 น\. · Smash Arena/);
  assert.match(card, /1 \/ 8 คน/);
});

test('table shortcuts with nothing to show still answer in plain text', async t => {
  const f = fixture(t);
  for (const command of ['oneshotcup', 'matchup oneshotcup', 'matchup oneshot']) {
    await f.hook([f.event('badbot ' + command)]);
    assert.deepEqual(
      f.calls.at(-1).messages.map(m => m.type),
      ['text'],
      command,
    );
  }
  assert.match(textOf(f.calls[0]), /ยังไม่มีผล OneShot Cup/);
  assert.match(textOf(f.calls[1]), /ยังไม่มีตาราง OneShot Cup/);
});

test('outstanding-bill cards list each person owing, tag failures and cash waiting; oversize falls back', () => {
  const bill = (title, unpaid, extra = {}) => ({
    club: extra.club || 'sena',
    title,
    extra: '',
    owed: unpaid.reduce((n, p) => n + p.amount, 0),
    paidCount: 9,
    total: 9 + unpaid.length + (extra.reviewing || 0),
    unpaid,
    reviewing: 0,
    payUrl: 'https://liff.line.me/x?club=sena&page=pay&bill=b1',
    ...extra,
  });
  const card = owedMessage(
    [
      bill(
        'บิล Sena · ส. 14 พ.ย.',
        [
          { name: 'บอส', amount: 12000, note: '' },
          { name: 'ปาล์ม', amount: 12000, note: 'แท็กไม่สำเร็จ: ยังไม่ผูกบัญชี LINE' },
        ],
        { reviewing: 1 },
      ),
      bill('บิล 88 · อา. 15 พ.ย.', [{ name: 'หมิว', amount: 15000, note: '' }], {
        extra: 'บิลเพิ่มเติม',
        club: '88',
      }),
    ],
    { heading: '💸 บิลค้าง · ทุกสนาม', note: 'แสดง 3 บิลเก่าสุดต่อสนาม · ดูบิลอื่นกับผู้จัด' },
  );
  assert.equal(
    card.altText,
    '💸 บิลค้าง · ทุกสนาม · Sena · ส. 14 พ.ย. ค้าง 2 คน · 88 · อา. 15 พ.ย. ค้าง 1 คน',
  );
  assert.deepEqual(flexProblems(card.contents), []);
  const [sena, other] = card.contents.contents;
  const colors = b => [
    b.body.contents[1].backgroundColor,
    b.footer.contents[0].action && b.footer.contents[0].color,
  ];
  assert.deepEqual(colors(sena), ['#0E8F67', '#17A673']);
  assert.deepEqual(colors(other), ['#2558B0', '#3F7FD6'], 'an 88 bill is blue throughout');
  assert.equal(
    flexText(sena),
    [
      'แงงง ขุนเงินแอบเหงา บิลยังรอคนโอนอยู่น้าาา', // some paid already: a reminder line
      '🧾 บิล Sena · ส. 14 พ.ย.',
      'ยอดค้างทั้งหมด',
      '฿240',
      'จ่ายแล้ว 9/12 คน',
      'ยังไม่จ่าย 2 คน',
      'บ บอส 120 บ.', // round initial, name, amount
      'ป ปาล์ม 120 บ.',
      'แท็กไม่สำเร็จ: ยังไม่ผูกบัญชี LINE',
      '⏳ รอตรวจสลิป/เงินสด 1 คน',
      '💳 จ่าย / ดู QR',
      'จ่ายแล้วแนบสลิปในหน้าจ่ายได้เลยน้า ขอบคุณค่ะ',
    ].join('\n'),
  );
  assert.equal(
    sena.footer.contents[0].action.uri,
    'https://liff.line.me/x?club=sena&page=pay&bill=b1',
  );
  // "Showing the oldest bills" sits on the last card only; extra bills say so.
  assert.match(
    flexText(other),
    /฿150 บิลเพิ่มเติม\nจ่ายแล้ว 9\/10 คน[\s\S]*แสดง 3 บิลเก่าสุดต่อสนาม/,
  );
  assert.doesNotMatch(flexText(sena), /แสดง 3 บิล/);
  // A fresh bill (nobody paid yet) gets the winking mascot and an opening line;
  // reminders get the pleading one.
  const fresh = owedMessage(
    [
      bill('บิล Sena · ส. 14 พ.ย.', [{ name: 'บอส', amount: 12000, note: '' }], {
        paidCount: 0,
        total: 1,
      }),
    ],
    { heading: 'h', note: '', origin: 'https://x.test' },
  ).contents;
  assert.equal(fresh.hero.url, 'https://x.test/mascot/hero-open.jpg?v=1');
  assert.match(flexText(fresh), /เปิดบิลแล้วค่าาา ใครพร้อมโอนยกมือขึ้นนน/);
  assert.match(sena.hero.url, /\/mascot\/hero-remind\.jpg\?v=1$/);
  // Players show their job badge and the latest Cup's 🥇; guests keep a round initial.
  const badged = owedMessage(
    [
      bill('บิล Sena · ส. 14 พ.ย.', [
        {
          name: 'Champ',
          amount: 12000,
          note: '',
          badge: { line: 'green', plays: 40 },
          award: '🥇',
        },
        { name: 'Guest', amount: 12000, note: '' },
      ]),
    ],
    { heading: 'h', note: '', origin: 'https://x.test' },
  ).contents;
  assert.deepEqual(flexProblems(badged), []);
  assert.deepEqual(JSON.stringify(badged).match(/https:\/\/x\.test\/badges\/[\w-]+\.png/g), [
    badgeImage('https://x.test', { line: 'green', plays: 40 }),
  ]);
  const owedPanelRows = badged.body.contents[3].contents.slice(1, 3);
  assert.deepEqual(owedPanelRows[0].contents[0], {
    type: 'image',
    url: badgeImage('https://x.test', { line: 'green', plays: 40 }),
    size: '32px',
    flex: 0,
  });
  assert.equal(owedPanelRows[1].contents[0].width, '32px');
  assert.equal(owedPanelRows[1].contents[0].height, '32px');
  assert.match(flexText(badged), /🥇 Champ 120 บ\.\nG Guest 120 บ\./);
  // A line that covers several people (host + guest) counts every one of them.
  const hosted = owedMessage(
    [bill('บิล Sena · ส. 14 พ.ย.', [{ name: 'เจ', amount: 24000, note: '', people: 2 }])],
    { heading: 'h', note: '' },
  );
  assert.match(flexText(hosted.contents), /ยังไม่จ่าย 2 คน\nจ เจ \(รวม 2 คน\) 240 บ\./);
  assert.match(hosted.altText, /ค้าง 2 คน$/);
  // Past 20 people, a bill lists everyone in one compact block.
  const crowd = Array.from({ length: 60 }, (_, i) => ({ name: 'P' + i, amount: 1700, note: '' }));
  const big = owedMessage([bill('บิล Sena · ส. 14 พ.ย.', crowd)], { heading: 'h', note: '' });
  assert.match(flexText(big.contents), /• P0 17 บ\.\n• P1 17 บ\.[\s\S]*• P59 17 บ\./);
  // A card LINE would refuse for size is not built; the caller sends text instead.
  const huge = crowd.map(p => ({ ...p, name: 'ยาว'.repeat(200) + p.name }));
  assert.equal(
    owedMessage([bill('บิล Sena · ส. 14 พ.ย.', huge)], { heading: 'h', note: '' }),
    null,
  );
});

test('nudgeDay: the Thai day only starts at 08:00', () => {
  const at = iso => nudgeDay(Date.parse(iso));
  assert.equal(at('2026-11-18T07:59:00+07:00'), null);
  assert.equal(at('2026-11-18T08:00:00+07:00'), '2026-11-18');
  assert.equal(at('2026-11-18T23:59:00+07:00'), '2026-11-18');
  assert.equal(at('2026-11-18T00:30:00+07:00'), null);
});

test('claimNudge: one claim per group per day, releasable', async t => {
  const f = fixture(t);
  assert.equal(await claimNudge(f.env, group, '2026-11-18'), true);
  assert.equal(await claimNudge(f.env, group, '2026-11-18'), false);
  assert.equal(await claimNudge(f.env, group, '2026-11-19'), true);
  assert.equal(await claimNudge(f.env, 'C' + 'b'.repeat(32), '2026-11-18'), true);
  await releaseNudge(f.env, group, '2026-11-18');
  assert.equal(await claimNudge(f.env, group, '2026-11-18'), true);
});

test('pruneLineRows: the nightly cron drops week-old nudge claims, event ids and notice codes', async t => {
  const f = fixture(t);
  const now = Date.now(),
    old = now - 8 * 86400000,
    recent = now - 86400000;
  await claimNudge(f.env, group, '2026-11-20', recent);
  f.db.prepare('INSERT INTO line_daily_nudges VALUES (?,?,?)').run(group, '2026-11-01', old);
  f.db.prepare(SQL.lineReplyEvents).run();
  f.db.prepare('INSERT INTO line_reply_events VALUES (?,?)').run('old', old);
  f.db.prepare('INSERT INTO line_reply_events VALUES (?,?)').run('new', recent);
  f.db.prepare(SQL.lineNotices).run();
  f.db.prepare("INSERT INTO line_notices VALUES ('aaaaa','sena','paid','{}',?,NULL)").run(old);
  f.db.prepare("INSERT INTO line_notices VALUES ('bbbbb','sena','paid','{}',?,NULL)").run(recent);
  await pruneLineRows(f.env, now);
  const ids = sql =>
    f.db
      .prepare(sql)
      .all()
      .map(r => Object.values(r)[0]);
  assert.deepEqual(ids('SELECT day FROM line_daily_nudges'), ['2026-11-20']);
  assert.deepEqual(ids('SELECT id FROM line_reply_events'), ['new']);
  assert.deepEqual(ids('SELECT code FROM line_notices'), ['bbbbb']);
});

// --- morning bill nudge: first plain message of the Thai day gets the open bills ---
const thaiAt = (date, time) => Date.parse(date + 'T' + time + ':00+07:00');
const nudgeRows = f =>
  f.db.prepare("SELECT name FROM sqlite_master WHERE name='line_daily_nudges'").get()
    ? f.db.prepare('SELECT COUNT(*) n FROM line_daily_nudges').get().n
    : 0;
const morning = (f, text = 'สวัสดี', time = '09:00', date = future(0), extra = {}) =>
  f.event(text, { timestamp: thaiAt(date, time), ...extra });

test('morning nudge: first plain message gets one bill reply, later ones none', async t => {
  const f = await billFixture(t);
  const first = morning(f);
  assert.equal((await f.hook([first])).status, 200);
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].replyToken, first.replyToken);
  assert.equal(f.calls[0].messages[0].type, 'flex');
  assert.equal(f.calls[0].notificationDisabled, false);
  await f.hook([morning(f, 'ใครไปบ้าง', '09:05')]);
  assert.equal(f.calls.length, 1);
});

test('morning nudge: two simultaneous messages send one reminder', async t => {
  const f = await billFixture(t);
  await Promise.all([f.hook([morning(f, 'a')]), f.hook([morning(f, 'b')])]);
  assert.equal(f.calls.length, 1);
});

test('morning nudge: ignored before 08:00 Thai, starts at 08:00', async t => {
  const f = await billFixture(t);
  await f.hook([morning(f, 'เช้ามาก', '07:59')]);
  assert.equal(f.calls.length, 0);
  assert.equal(nudgeRows(f), 0);
  await f.hook([morning(f, 'เช้าแล้ว', '08:00')]);
  assert.equal(f.calls.length, 1);
});

test('morning nudge: the next Thai day reminds again while bills stay open', async t => {
  const f = await billFixture(t);
  await f.hook([morning(f, 'วันนี้', '09:00', future(0))]);
  await f.hook([morning(f, 'พรุ่งนี้', '09:00', future(1))]);
  assert.equal(f.calls.length, 2);
});

test('morning nudge: without open bills it checks once, stays quiet all day, reminds the next day', async t => {
  const f = await billFixture(t);
  f.db.prepare('UPDATE bills SET closed_at=1').run();
  await f.hook([morning(f)]);
  assert.equal(f.calls.length, 0);
  assert.equal(nudgeRows(f), 1);
  // Later messages that day neither search the bills nor write anything.
  f.db.prepare('UPDATE bills SET closed_at=NULL').run();
  const seen = [];
  const prepare = f.env.DB.prepare.bind(f.env.DB);
  f.env.DB.prepare = sql => (seen.push(sql), prepare(sql));
  await f.hook([morning(f, 'อีกที', '09:10')]);
  f.env.DB.prepare = prepare;
  assert.equal(f.calls.length, 0);
  assert(!seen.some(sql => /FROM bills|^\s*(INSERT|UPDATE|DELETE)/i.test(sql)), seen.join('\n'));
  await f.hook([morning(f, 'พรุ่งนี้', '09:00', future(1))]);
  assert.equal(f.calls.length, 1);
});

test('morning nudge: once the day is used, a message makes no database writes', async t => {
  const f = await billFixture(t);
  await f.hook([morning(f)]);
  assert.equal(f.calls.length, 1);
  const seen = [];
  const prepare = f.env.DB.prepare.bind(f.env.DB);
  f.env.DB.prepare = sql => (seen.push(sql), prepare(sql));
  await f.hook([morning(f, 'คุยต่อ', '10:00')]);
  f.env.DB.prepare = prepare;
  assert.equal(f.calls.length, 1);
  assert(!seen.some(sql => /^\s*(INSERT|UPDATE|DELETE)/i.test(sql)), seen.join('\n'));
});

test('morning nudge: a failed reply is retried by the next message', async t => {
  const f = await billFixture(t);
  f.replyStatus(500);
  assert.equal((await f.hook([morning(f)])).status, 503);
  assert.equal(nudgeRows(f), 0);
  f.replyStatus(200);
  assert.equal((await f.hook([morning(f, 'ลองใหม่', '09:01')])).status, 200);
  assert.equal(f.calls.length, 2);
  assert.equal(nudgeRows(f), 1);
});

test('morning nudge: ignores stickers, standby events and unlinked groups', async t => {
  const f = await billFixture(t);
  await f.hook([morning(f, '', '09:00', future(0), { message: { type: 'sticker' } })]);
  await f.hook([morning(f, 'standby', '09:00', future(0), { mode: 'standby' })]);
  const other = morning(f, 'ห้องอื่น');
  other.source.groupId = 'C' + 'b'.repeat(32);
  await f.hook([other]);
  assert.equal(f.calls.length, 0);
  assert.equal(nudgeRows(f), 0);
});

test('morning nudge: a Badbot command does not use up the day', async t => {
  const f = await billFixture(t);
  await f.hook([morning(f, 'badbot list')]);
  assert.equal(f.calls.length, 1);
  await f.hook([morning(f, 'สวัสดี', '09:02')]);
  assert.equal(f.calls.length, 2);
  assert.match(textOf(f.calls[1]), /บิลค้าง|ค้าง/);
});

test('morning nudge: badbot bill counts as the day reminder', async t => {
  const f = await billFixture(t);
  await f.hook([morning(f, 'badbot bill')]);
  assert.equal(f.calls.length, 1);
  await f.hook([morning(f, 'สวัสดี', '09:02')]);
  assert.equal(f.calls.length, 1);
});

test('morning nudge: a group linked to both clubs gets one reply for both', async t => {
  const f = await billFixture(t);
  f.db.prepare('INSERT INTO line_groups (club,group_id) VALUES (?,?)').run('88', group);
  f.db.prepare('INSERT INTO bills VALUES(?,?,?,0,?,NULL,0)').run(
    'bill-88',
    '88',
    future(0),
    JSON.stringify({
      payers: [{ name: 'คน88', payerKey: 'member:x88', amount: 5000, status: 'unpaid' }],
    }),
  );
  await f.hook([morning(f)]);
  await f.hook([morning(f, 'อีกที', '09:30')]);
  assert.equal(f.calls.length, 1);
  assert.match(textOf(f.calls[0]), /คน88/);
});

test('morning nudge: a group linked to one club only hears about that club', async t => {
  const f = await billFixture(t);
  f.db.prepare('INSERT INTO bills VALUES(?,?,?,0,?,NULL,0)').run(
    'bill-88',
    '88',
    future(0),
    JSON.stringify({
      payers: [{ name: 'คน88', payerKey: 'member:x88', amount: 5000, status: 'unpaid' }],
    }),
  );
  await f.hook([morning(f)]);
  assert.equal(f.calls.length, 1);
  assert.doesNotMatch(textOf(f.calls[0]), /คน88/);
});

test('morning nudge: stays silent when member login is off', async t => {
  const f = await billFixture(t);
  f.env.LINE_MEMBER_AUTH_ENABLED = 'false';
  await f.hook([morning(f)]);
  assert.equal(f.calls.length, 0);
  assert.equal(nudgeRows(f), 0);
});

test('morning nudge: a rejected Flex card is resent once as text and the day is used', async t => {
  const f = await billFixture(t);
  f.replyStatus(400);
  f.replyDetails([{ property: 'messages[0].contents.body', message: 'Invalid flex' }]);
  assert.equal((await f.hook([morning(f)])).status, 200);
  assert.equal(f.calls.length, 2);
  assert.equal(f.calls[0].messages[0].type, 'flex');
  assert.notEqual(f.calls[1].messages[0].type, 'flex');
  assert.equal(nudgeRows(f), 1);
});

test('morning nudge: a 400 that is not about Flex is not retried by later messages', async t => {
  const f = await billFixture(t);
  f.replyStatus(400);
  const logged = [];
  t.mock.method(console, 'error', line => logged.push(String(line)));
  assert.equal((await f.hook([morning(f)])).status, 200);
  assert.equal(f.calls.length, 1);
  assert.equal(nudgeRows(f), 1);
  await f.hook([morning(f, 'อีกที', '09:05')]);
  assert.equal(f.calls.length, 1);
  assert(logged.some(l => l.includes('line-nudge:rejected') && l.includes('Mention rejected')));
});

test('morning nudge: a failed release does not hide the original error', async t => {
  const f = await billFixture(t);
  f.replyStatus(500);
  const logged = [];
  t.mock.method(console, 'error', line => logged.push(String(line)));
  const prepare = f.env.DB.prepare.bind(f.env.DB);
  f.env.DB.prepare = sql => {
    if (sql.startsWith('DELETE FROM line_daily_nudges WHERE group_id=')) throw Error('d1 down');
    return prepare(sql);
  };
  await f.hook([morning(f)]);
  assert(logged.some(l => l.includes('line-nudge:send') && l.includes('LINE reply unavailable')));
});

// ---- Cup sponsors ----
const { createSponsor } = await import('./sponsors.js');
const linkAll = (f, ids, club = 'sena') => {
  for (const id of ids)
    f.db
      .prepare("INSERT INTO member_links VALUES(?,?,?,?,?,'approved',?)")
      .run('U' + id.padStart(32, '0').replace(/p/g, 'a'), club, id, id, 'existing', 'x');
};
const userOf = id => 'U' + id.padStart(32, '0').replace(/p/g, 'a');
async function sponsorFixture(t, { players = 4, capacity = 3, linked } = {}) {
  const f = fixture(t),
    date = future(1);
  const names = Array.from({ length: players }, (_, i) => 'Player' + i);
  f.seed('sena', [session(date, { names: players, capacity })], true, names);
  await prepareMembers(f.env.DB);
  linkAll(f, linked ?? names.map((_, i) => 'p' + i));
  const row = await createSponsor(
    f.env.DB,
    {
      id: '0b0b0b0b-0000-4000-8000-000000000001',
      club: 'sena',
      cupDate: date,
      playerId: 'p0',
      displayName: 'Player0',
      prize: 'ลูกแบด 1 หลอด',
      award: 'champ',
      message: 'สู้ๆ',
    },
    Date.now(),
  );
  const notice = async () => {
    const code = await createNotice(f.env.DB, {
      club: 'sena',
      kind: 'sponsor',
      payload: { id: row.id },
    });
    return f.hook([f.event(`🎁 ขอเป็นสปอนเซอร์ SENA CUP ${noticeDay(date)} #${code}`)]);
  };
  const mentioned = messages =>
    messages.flatMap(m => Object.values(m.substitution || {}).map(v => v.mentionee.userId));
  return { f, date, row, notice, mentioned };
}

test('a sponsor code answers with the thank-you card and tags the confirmed players', async t => {
  const { f, notice, mentioned } = await sponsorFixture(t);
  assert.equal((await notice()).status, 200);
  const [card, ...tags] = f.calls[0].messages;
  assert.equal(card.type, 'flex');
  assert.match(
    flexText(card.contents),
    /ขอบคุณสปอนเซอร์[\s\S]*Player0\nลูกแบด 1 หลอด\nมอบให้ 🥇 แชมป์/,
  );
  // Player0 is the sponsor, Player3 is on the waitlist: neither is tagged.
  assert.deepEqual(mentioned(tags).sort(), [userOf('p1'), userOf('p2')]);
  assert.match(tags[0].text, /\nวันแข่ง Cup มีของรางวัลจากสปอนเซอร์ใจดีด้วยน้า$/);
});

test('people who cannot be tagged are named in plain text', async t => {
  const { f, notice, mentioned } = await sponsorFixture(t, { linked: ['p1'] });
  await notice();
  const messages = f.calls[0].messages;
  assert.deepEqual(mentioned(messages), [userOf('p1')]);
  assert.ok(
    messages.some(
      m =>
        m.type === 'text' && /^Player2 วันแข่ง Cup มีของรางวัลจากสปอนเซอร์ใจดีด้วยน้า/.test(m.text),
    ),
  );
});

test('a big Cup tags 12 people, then a free button tags the rest without the card', async t => {
  const { f, row, notice, mentioned } = await sponsorFixture(t, { players: 16, capacity: 16 });
  await notice();
  const first = f.calls[0].messages;
  assert.equal(first.length, 5);
  assert.equal(mentioned(first).length, 12);
  const button = first.at(-1).quickReply.items[0].action;
  assert.equal(button.label, 'แท็กต่ออีก 3 คน');
  assert.equal(button.data, 'badbot:sponsortag:' + row.id + ':12');
  await f.hook([
    {
      type: 'postback',
      webhookEventId: crypto.randomUUID(),
      replyToken: crypto.randomUUID(),
      source: { type: 'group', groupId: group, userId: 'x' },
      postback: { data: button.data },
    },
  ]);
  const rest = f.calls[1].messages;
  assert.ok(rest.every(m => m.type !== 'flex'));
  assert.equal(mentioned(rest).length, 3);
  assert.equal(new Set([...mentioned(first), ...mentioned(rest)]).size, 15);
});

test('a sponsor removed before the bot answers gets no reply', async t => {
  const { f, row, notice } = await sponsorFixture(t);
  f.db.prepare('DELETE FROM cup_sponsors WHERE id=?').run(row.id);
  assert.equal((await notice()).status, 200);
  assert.equal(f.calls.length, 0);
});

test('badbot sponsor shows the card and tags nobody', async t => {
  const { f } = await sponsorFixture(t);
  await f.hook([f.event('badbot sponsor sena')]);
  assert.deepEqual(
    f.calls[0].messages.map(m => m.type),
    ['flex'],
  );
  assert.match(flexText(f.calls[0].messages[0].contents), /สปอนเซอร์วันนี้ทั้งหมด 1 คน/);
});

test('the sponsor card button opens the prize form of that Cup day', async t => {
  const { f, date } = await sponsorFixture(t);
  await f.hook([f.event('badbot sponsor sena')]);
  const uri = JSON.stringify(f.calls[0].messages[0]).match(/"uri":"([^"]+)"/)[1];
  const url = new URL(uri);
  assert.equal(url.searchParams.get('date'), date);
  assert.equal(url.searchParams.get('open'), 'sponsor');
});

test('club cards carry the sponsor strip; the menu does not', async t => {
  const { f } = await sponsorFixture(t);
  await f.hook([f.event('badbot list sena')]);
  assert.match(JSON.stringify(f.calls[0].messages[0].contents.footer), /สนับสนุนโดย/);
  await f.hook([f.event('badbot')]);
  assert.doesNotMatch(JSON.stringify(f.calls[1].messages), /สนับสนุนโดย/);
});

test('a broken sponsor table never stops a card', async t => {
  const { f } = await sponsorFixture(t);
  const prepare = f.env.DB.prepare;
  f.env.DB.prepare = sql => {
    if (/FROM cup_sponsors/.test(sql)) throw Error('D1 down');
    return prepare(sql);
  };
  t.mock.method(console, 'error', () => {});
  await f.hook([f.event('badbot list sena')]);
  assert.equal(f.calls[0].messages[0].type, 'flex');
  assert.doesNotMatch(JSON.stringify(f.calls[0].messages), /สนับสนุนโดย/);
});

test('when LINE refuses the tag messages, the thank-you card is sent alone', async t => {
  const { f, notice } = await sponsorFixture(t);
  let attempt = 0;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (String(url).startsWith('https://api.line.me/v2/bot/group/'))
      return Response.json({ userId: String(url).split('/').at(-1) });
    f.calls.push(JSON.parse(options.body));
    return attempt++
      ? Response.json({})
      : Response.json(
          {
            message: 'invalid',
            details: [{ property: 'messages[1].substitution', message: 'bad' }],
          },
          { status: 400 },
        );
  });
  t.mock.method(console, 'error', () => {});
  await notice();
  assert.equal(f.calls.length, 2);
  assert.deepEqual(
    f.calls[1].messages.map(m => m.type),
    ['flex'],
  );
});

test('cards read only sponsors of the last 7 days on, plus an old Cup result day', async t => {
  const f = fixture(t);
  const date = future(1),
    oldCup = future(-30);
  f.seed('sena', [session(date)]);
  f.db.exec(
    'CREATE TABLE cup_history (id TEXT PRIMARY KEY,revision INTEGER,sequence INTEGER,payload TEXT)',
  );
  f.db.prepare("INSERT INTO cup_history VALUES ('saved',1,1,?)").run(
    JSON.stringify({
      title: 'Sena Cup เก่า',
      date: oldCup,
      inBaseline: false,
      teams: [
        ['Nut', 'Bua'],
        ['Bomb', 'X'],
      ],
      matches: [{ a: 0, b: 1, sa: 21, sb: 14 }],
    }),
  );
  const add = (id, cupDate, name) =>
    createSponsor(
      f.env.DB,
      {
        id,
        club: 'sena',
        cupDate,
        playerId: null,
        displayName: name,
        prize: 'ลูกแบด',
        award: 'all',
      },
      Date.now(),
    );
  await add('old', oldCup, 'ร้านเก่า');
  await add('older', future(-60), 'ร้านเก่ามาก');
  await add('now', date, 'ร้านใหม่');
  const read = [];
  const prepare = f.env.DB.prepare;
  f.env.DB.prepare = sql => {
    const stmt = prepare(sql);
    if (!/SELECT \* FROM cup_sponsors/.test(sql)) return stmt;
    const all = stmt.all.bind(stmt);
    stmt.all = () => {
      const result = all();
      read.push(...result.results.map(r => r.id));
      return result;
    };
    return stmt;
  };
  await f.hook([f.event('badbot list sena')]);
  assert.match(JSON.stringify(f.calls.at(-1).messages), /ร้านใหม่/);
  // The roster card's booking data and the strip both read; neither reads old rows.
  assert.deepEqual([...new Set(read)], ['now']);
  read.length = 0;
  await f.hook([f.event('badbot senacup')]);
  assert.match(JSON.stringify(f.calls.at(-1).messages), /ขอบคุณสปอนเซอร์[^"]*"[\s\S]*ร้านเก่า/);
  assert.ok(!read.includes('older'));
});

// ---- Team Cup notices ----
function seedTeamCup(f, doc) {
  f.db.exec(SQL.teamCups);
  f.db
    .prepare('INSERT OR REPLACE INTO team_cups (club,revision,payload,updated_at) VALUES (?,?,?,?)')
    .run('sena', 1, JSON.stringify(doc), Date.now());
}
const teamDoc = status => ({
  id: 'tc1',
  status,
  teams: [
    ['a0', 'a1', 'a2', 'a3', 'a4'],
    ['b0', 'b1', 'b2', 'b3', 'b4'],
  ],
  leaders: ['a0', 'b0'],
  finals: [
    [3, 4],
    [1, 2],
  ],
  lv: {},
  names: Object.fromEntries(
    ['Ace', 'Bee', 'Cat', 'Dan', 'Eve', 'Fay', 'Gus', 'Hal', 'Ivy', 'Jo'].map((n, i) => [
      (i < 5 ? 'a' : 'b') + (i % 5),
      n,
    ]),
  ),
  drafts: [null, null],
});

test('Team Cup ready card names both teams and tags the leaders, never the Final pairs', async t => {
  const f = fixture(t);
  seedTeamCup(f, teamDoc('draft'));
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://api.line.me/v2/bot/message/reply');
    f.calls.push(JSON.parse(options.body));
    return Response.json({});
  });
  const code = await createNotice(f.env.DB, {
    club: 'sena',
    kind: 'teamCupReady',
    payload: { id: 'tc1' },
  });
  await f.hook([f.event('⚔️ จัดทีม TEAM CUP SENA แล้ว #' + code)]);
  assert.equal(f.calls.length, 1);
  const [card, tags] = f.calls[0].messages;
  assert.equal(card.type, 'flex');
  const json = JSON.stringify(card);
  assert.match(json, /ทีม Ace/);
  assert.match(json, /ทีม Fay/);
  assert.match(json, /ล็อกแล้ว/);
  // Final pairs: Dan/Eve and Gus/Hal must not appear as pairs
  assert.ok(!json.includes('Dan / Eve') && !json.includes('Gus / Hal'));
  assert.deepEqual(flexProblems(card.contents), []);
  assert.match(tags.text, /Ace, Fay · หัวหน้าทีมเริ่มดราฟ/);
});

test('Team Cup reveal card lists every match with the Final last; stale codes stay quiet', async t => {
  const f = fixture(t);
  const doc = teamDoc('revealed');
  doc.matches = [
    { a: [0, 1], b: [0, 3], sa: '', sb: '' },
    { a: [3, 4], b: [1, 2], sa: '', sb: '', final: true },
  ];
  seedTeamCup(f, doc);
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    f.calls.push(JSON.parse(options.body));
    return Response.json({});
  });
  const code = await createNotice(f.env.DB, {
    club: 'sena',
    kind: 'teamCupReveal',
    payload: { id: 'tc1' },
  });
  await f.hook([f.event('🎬 เปิดผลดราฟ TEAM CUP SENA #' + code)]);
  const json = JSON.stringify(f.calls[0].messages[0]);
  assert.match(json, /Ace \/ Bee/);
  assert.match(json, /Dan \/ Eve/);
  assert.match(json, /🔒 Final/);
  assert.deepEqual(flexProblems(f.calls[0].messages[0].contents), []);
  const stale = await createNotice(f.env.DB, {
    club: 'sena',
    kind: 'teamCupReveal',
    payload: { id: 'old' },
  });
  await f.hook([f.event('🎬 เปิดผลดราฟ TEAM CUP SENA #' + stale)]);
  assert.equal(f.calls.length, 1);
});

test('Team Cup result card is valid Flex and names the champion team', () => {
  const card = teamCupResultBubble({
    club: 'sena',
    title: 'Sena Cup · Team',
    date: 'ส. 12 ธ.ค.',
    labels: ['🔵 ทีม Ace', '🔴 ทีม Fay'],
    teams: [
      ['Ace', 'Bee', 'Cat', 'Dan', 'Eve'],
      ['Fay', 'Gus', 'Hal', 'Ivy', 'Jo'],
    ],
    result: { wins: [5, 5], points: [201, 198], winner: 1, byFinal: true },
    url: 'https://example.com/court#leaderboard',
  });
  assert.deepEqual(flexProblems(card), []);
  const json = JSON.stringify(card);
  assert.match(json, /ทีม Fay แชมป์/);
  assert.match(json, /ตัดสินด้วย Final/);
});
