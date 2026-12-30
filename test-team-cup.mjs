import { test } from 'node:test';
import assert from 'node:assert/strict';
import './public/team-cup-rules.js';

const R = globalThis.SenaTeamCup;

test('every in-team pair plays once and everyone gets the same quota', () => {
  for (const [n, matches, each] of [
    [5, 10, 4],
    [6, 15, 5],
  ]) {
    const pairs = R.pairs(n);
    assert.equal(pairs.length, matches);
    assert.equal(R.matchCount(n), matches);
    const counts = Array(n).fill(0);
    for (const [i, j] of pairs) (counts[i]++, counts[j]++);
    assert.deepEqual(counts, Array(n).fill(each));
  }
});

test('Final options follow the top-level rule', () => {
  // exactly two at the top: locked
  assert.deepEqual(R.finalOptions([7.5, 7.5, 6, 5, 4.5]), { fixed: [0, 1], choose: [], need: 0 });
  assert.deepEqual(R.autoFinal([5, 7.5, 6, 7.5, 4.5]), [1, 3]);
  // three or more at the top: pick two of them
  assert.deepEqual(R.finalOptions([7, 7, 7, 5, 4]), { fixed: [], choose: [0, 1, 2], need: 2 });
  assert.equal(R.autoFinal([7, 7, 7, 5, 4]), null);
  // one at the top: top + one of the next level
  assert.deepEqual(R.finalOptions([6.5, 8, 6.5, 6.5, 5]), {
    fixed: [1],
    choose: [0, 2, 3],
    need: 1,
  });
  // one at the top and one at the next level: locked
  assert.deepEqual(R.autoFinal([8, 7, 6, 6, 5]), [0, 1]);
});

test('validFinal rejects anyone outside the allowed levels', () => {
  const lv = [7.5, 7.5, 7, 5, 4.5];
  assert.equal(R.validFinal(lv, [0, 1]), true);
  assert.equal(R.validFinal(lv, [0, 2]), false);
  const three = [7, 7, 7, 5, 4];
  assert.equal(R.validFinal(three, [0, 2]), true);
  assert.equal(R.validFinal(three, [0, 3]), false);
  const one = [6.5, 8, 6.5, 6.5, 5];
  assert.equal(R.validFinal(one, [1, 3]), true);
  assert.equal(R.validFinal(one, [0, 2]), false);
  assert.equal(R.validFinal(one, [1, 4]), false);
  assert.equal(R.validFinal(one, [1, 1]), false);
  assert.equal(R.validFinal(one, [1, 9]), false);
});

test('validOrder needs every pair except the Final exactly once', () => {
  const order = R.draftPairs(5, [0, 1]);
  assert.equal(order.length, 9);
  assert.equal(R.validOrder(5, [0, 1], order), true);
  assert.equal(R.validOrder(5, [0, 1], [...order].reverse()), true);
  assert.equal(
    R.validOrder(
      5,
      [1, 0],
      order.map(p => [p[1], p[0]]),
    ),
    true,
  );
  assert.equal(R.validOrder(5, [0, 1], order.slice(1)), false);
  assert.equal(R.validOrder(5, [0, 1], [[0, 1], ...order.slice(1)]), false);
  assert.equal(R.validOrder(5, [0, 1], [order[1], ...order.slice(1)]), false);
  assert.equal(R.validOrder(6, [2, 3], R.draftPairs(6, [2, 3])), true);
  assert.equal(R.validOrder(5, [0, 1], 'x'), false);
});

test('buildMatches pairs draft slots and ends with the Final', () => {
  const a = R.draftPairs(5, [0, 1]),
    b = R.draftPairs(5, [3, 4]);
  const m = R.buildMatches(
    [
      [0, 1],
      [3, 4],
    ],
    [a, b],
  );
  assert.equal(m.length, 10);
  assert.deepEqual(m[0], { a: a[0], b: b[0], sa: '', sb: '' });
  assert.deepEqual(m[9], { a: [0, 1], b: [3, 4], sa: '', sb: '', final: true });
});

test('result: more wins is champion, a tie goes to the Final', () => {
  const m = (sa, sb, final) => ({ a: [0, 1], b: [0, 1], sa, sb, ...(final ? { final } : {}) });
  const six4 = [...Array(6)].map(() => m(21, 10)).concat([...Array(4)].map(() => m(5, 21)));
  six4[9].final = true;
  assert.deepEqual(R.result(six4), {
    wins: [6, 4],
    points: [146, 144],
    finalWinner: 1,
    winner: 0,
    byFinal: false,
    complete: true,
  });
  const tie = [...Array(5)].map(() => m(21, 19)).concat([...Array(5)].map(() => m(10, 21)));
  tie[9] = m(18, 21, true);
  const r = R.result(tie);
  assert.equal(r.winner, 1);
  assert.equal(r.byFinal, true);
  const open = tie.slice();
  open[3] = m('', '');
  assert.equal(R.result(open).winner, null);
  assert.equal(R.result(open).complete, false);
  assert.equal(R.result([]).winner, null);
});

// ---- /api/teamcup ----
import { DatabaseSync } from 'node:sqlite';
// A D1-like binding over in-memory SQLite (importing test-sponsors.mjs would rerun its tests).
function sqliteD1(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  return {
    prepare(sql) {
      const stmt = db.prepare(sql);
      let values = [];
      return {
        bind(...args) {
          values = args;
          return this;
        },
        first: async () => stmt.get(...values) ?? null,
        all: async () => ({ results: stmt.all(...values) }),
        run: async () => ({ meta: { changes: Number(stmt.run(...values).changes) } }),
      };
    },
  };
}
import { teamCupRoute, applyAction } from './team-cup.js';
import { clubOf } from './clubs.js';
import { stateTableSql } from './schema.js';

const LV = { a1: 7.5, a2: 7.5, a3: 6, a4: 5, a5: 4.5, b1: 6.5, b2: 8, b3: 6.5, b4: 6.5, b5: 5 };
const roster = Object.entries(LV).map(([id, lv]) => ({ id, name: id.toUpperCase(), lv }));
async function setupDb(t) {
  const db = sqliteD1(t);
  const table = clubOf('sena').stateTable;
  await db.prepare(stateTableSql(table)).run();
  await db
    .prepare(`INSERT INTO ${table} (id,revision,payload,updated_at) VALUES (1,1,?,'x')`)
    .bind(JSON.stringify({ players: roster }))
    .run();
  return { DB: db, LINE_LIFF_ID: 'liff-x' };
}
const leader = id => ({ link: { status: 'approved', player_id: id } });
async function call(env, { method = 'POST', body, admin = false, member = null }) {
  const req = new Request('https://x/api/teamcup', {
    method,
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const res = await teamCupRoute(req, env, admin, 'sena', member);
  return { status: res.status, data: await res.json() };
}
const setupBody = {
  action: 'setup',
  revision: 0,
  teams: [
    ['a1', 'a2', 'a3', 'a4', 'a5'],
    ['b1', 'b2', 'b3', 'b4', 'b5'],
  ],
  leaders: ['a1', 'b1'],
  finals: [
    [0, 1],
    [1, 2],
  ],
};
async function drafted(t) {
  const env = await setupDb(t);
  let r = await call(env, { body: setupBody, admin: true });
  assert.equal(r.status, 200, r.data.error);
  assert.match(r.data.notice.text, /^⚔️ จัดทีม TEAM CUP ONESHOT แล้ว #[a-z0-9]{5}$/);
  return { env, revision: r.data.revision };
}

test('setup checks team sizes and leaders; the level rule fixes or leaves the Final open', async t => {
  const env = await setupDb(t);
  const bad = async (patch, re) => {
    const r = await call(env, { body: { ...setupBody, ...patch }, admin: true });
    assert.equal(r.status, 400);
    assert.match(r.data.error, re);
  };
  await bad({ teams: [setupBody.teams[0], setupBody.teams[1].slice(1)] }, /5 หรือ 6/);
  await bad({ leaders: ['a1', 'a2'] }, /หัวหน้า/);
  await bad({ teams: [['a1', 'a2', 'a3', 'a4', 'zz'], setupBody.teams[1]] }, /ไม่อยู่ในรายชื่อ/);
  const guest = await call(env, { body: setupBody });
  assert.equal(guest.status, 401);
  // A: two at 7.5 → fixed. B: one at 8 + three at 6.5 → the leader picks. finals sent are ignored.
  const r = await call(env, { body: setupBody, admin: true });
  assert.equal(r.status, 200, r.data.error);
  assert.deepEqual(r.data.cup.finals, [[0, 1], null]);
  assert.deepEqual(r.data.cup.finalOptions[1], { fixed: [1], choose: [0, 2, 3], need: 1 });
});

test('nobody sees a draft order or a leader-picked Final they should not', async t => {
  const { env, revision } = await drafted(t);
  const orderA = R.draftPairs(5, [0, 1]),
    orderB = R.draftPairs(5, [1, 3]);
  let r = await call(env, {
    body: { action: 'draft', side: 0, order: orderA, revision },
    member: leader('a1'),
  });
  assert.equal(r.status, 200, r.data.error);
  r = await call(env, {
    body: { action: 'draft', side: 1, order: orderB, final: [3, 1], revision: r.data.revision },
    member: leader('b1'),
  });
  assert.equal(r.status, 200, r.data.error);
  const views = {
    guest: (await call(env, { method: 'GET' })).data.cup,
    admin: (await call(env, { method: 'GET', admin: true })).data.cup,
    leaderA: (await call(env, { method: 'GET', member: leader('a1') })).data.cup,
    leaderB: (await call(env, { method: 'GET', member: leader('b1') })).data.cup,
    player: (await call(env, { method: 'GET', member: leader('a3') })).data.cup,
  };
  for (const v of Object.values(views)) assert.deepEqual(v.submitted, [true, true]);
  const text = v => JSON.stringify(v);
  for (const k of ['guest', 'player']) {
    assert.equal(views[k].finals, undefined, k);
    assert.equal(views[k].finalOptions, undefined, k);
    assert.equal(views[k].lv, undefined, k);
  }
  assert.equal(views.leaderA.lv, undefined);
  // the organizer sees who may play the Final and the fixed pair, never B's pick
  assert.deepEqual(views.admin.finals, [[0, 1], null]);
  assert.deepEqual(views.admin.finalOptions[1].choose, [0, 2, 3]);
  assert.equal(views.admin.lv.b2, 8);
  assert.deepEqual(views.leaderA.finals, [[0, 1], null]);
  assert.equal(views.leaderA.finalOptions[1], null);
  assert.deepEqual(views.leaderB.finals, [null, null]);
  assert.deepEqual(views.leaderB.myFinal, [1, 3]);
  assert.deepEqual(views.leaderB.myOrder, orderB);
  assert.deepEqual(views.leaderA.myOrder, orderA);
  assert.deepEqual(views.leaderA.myFinal, [0, 1]); // its own fixed pair
  for (const k of ['guest', 'admin', 'leaderA', 'player']) {
    if (k !== 'leaderA') assert.equal(views[k].myFinal, undefined, k);
    assert.equal(views[k].matches, undefined, k);
    assert.ok(!text(views[k]).includes('"final"'), k);
  }
  for (const k of ['guest', 'admin', 'player']) assert.ok(!text(views[k]).includes('"order"'), k);
});

test('draft permissions, the Final pick, reveal and 409 on a stale revision', async t => {
  const { env, revision } = await drafted(t);
  const oa = R.draftPairs(5, [0, 1]),
    ob = R.draftPairs(5, [1, 2]).reverse();
  // the other leader cannot write side A
  let r = await call(env, {
    body: { action: 'draft', side: 0, order: oa, revision },
    member: leader('b1'),
  });
  assert.equal(r.status, 400);
  // side B must pick its Final from the allowed players
  for (const final of [undefined, [1, 4], [0, 2]]) {
    r = await call(env, {
      body: { action: 'draft', side: 1, order: ob, final, revision },
      member: leader('b1'),
    });
    assert.equal(r.status, 400);
    assert.match(r.data.error, /Final/);
  }
  // the order must leave out exactly the picked Final
  r = await call(env, {
    body: { action: 'draft', side: 1, order: ob, final: [1, 3], revision },
    member: leader('b1'),
  });
  assert.equal(r.status, 400);
  r = await call(env, {
    body: { action: 'draft', side: 0, order: oa, revision },
    member: leader('a1'),
  });
  let rev = r.data.revision;
  // reveal before both teams are in
  r = await call(env, { body: { action: 'reveal', revision: rev }, admin: true });
  assert.equal(r.status, 400);
  // the organizer cannot overwrite a submitted team, but may fill in the other (Final included)
  r = await call(env, {
    body: { action: 'draft', side: 0, order: oa, revision: rev },
    admin: true,
  });
  assert.equal(r.status, 400);
  r = await call(env, {
    body: { action: 'draft', side: 1, order: ob, final: [2, 1], revision: rev },
    admin: true,
  });
  assert.equal(r.status, 200, r.data.error);
  rev = r.data.revision;
  // a leader may still change their own order before the reveal
  r = await call(env, {
    body: { action: 'draft', side: 0, order: [...oa].reverse(), revision: rev },
    member: leader('a1'),
  });
  assert.equal(r.status, 200);
  rev = r.data.revision;
  r = await call(env, { body: { action: 'reveal', revision: rev - 1 }, admin: true });
  assert.equal(r.status, 409);
  r = await call(env, { body: { action: 'reveal', revision: rev }, admin: true });
  assert.equal(r.status, 200, r.data.error);
  assert.match(r.data.notice.text, /^🎬 เปิดผลดราฟ TEAM CUP ONESHOT #[a-z0-9]{5}$/);
  const guest = (await call(env, { method: 'GET' })).data.cup;
  assert.equal(guest.matches.length, 10);
  assert.deepEqual(guest.finals, [
    [0, 1],
    [1, 2],
  ]);
  assert.deepEqual(guest.matches[0].a, [...oa].reverse()[0]);
  assert.deepEqual(guest.matches[9], { a: [0, 1], b: [1, 2], sa: '', sb: '', final: true });
  assert.equal(guest.lv, undefined);
  // locked after the reveal
  r = await call(env, {
    body: { action: 'draft', side: 0, order: oa, revision: r.data.revision },
    member: leader('a1'),
  });
  assert.equal(r.status, 400);
});

test('substitutes: same team only, unplayed matches only, Final keeps the level rule', () => {
  const doc = {
    status: 'revealed',
    teams: setupBody.teams,
    lv: LV,
    matches: [
      { a: [2, 3], b: [0, 4], sa: '', sb: '' },
      { a: [2, 4], b: [0, 3], sa: 21, sb: 10 },
      { a: [0, 1], b: [1, 2], sa: '', sb: '', final: true },
    ],
  };
  const ctx = { admin: true, side: null, players: roster };
  const sub = body => applyAction(doc, { action: 'sub', ...body }, ctx);
  const out = sub({ match: 0, team: 'a', slot: 1, player: 4 }).doc.matches[0];
  assert.deepEqual(out.a, [2, 4]);
  assert.deepEqual(out.subs, { a: [false, true], b: [false, false] });
  assert.throws(() => sub({ match: 0, team: 'a', slot: 1, player: 2 }), /อยู่แล้ว/);
  assert.throws(() => sub({ match: 0, team: 'a', slot: 1, player: 7 }), /ทีมเดียวกัน/);
  assert.throws(() => sub({ match: 1, team: 'a', slot: 0, player: 0 }), /มีผลแล้ว/);
  // A's Final is a1+a2 (7.5); a2 out → a1 must pair with the next level (a3, 6)
  assert.throws(() => sub({ match: 2, team: 'a', slot: 1, player: 3 }), /LV สูงสุด/);
  assert.deepEqual(sub({ match: 2, team: 'a', slot: 1, player: 2 }).doc.matches[2].a, [0, 2]);
  assert.throws(
    () =>
      applyAction(
        doc,
        { action: 'sub', match: 0, team: 'a', slot: 0, player: 4 },
        { ...ctx, admin: false },
      ),
    /ผู้จัด/,
  );
});

// ---- Leaderboard / history ----
import { cleanCup, standings, cupMedals, identityFrom } from './leaderboard.js';
import './public/buddy-stats.js';
import './public/cup-history.js';

function teamHistoryCup() {
  const pairsA = R.draftPairs(5, [0, 1]),
    pairsB = R.draftPairs(5, [0, 1]);
  const matches = R.buildMatches(
    [
      [0, 1],
      [0, 1],
    ],
    [pairsA, pairsB],
  );
  // A wins the first 5, B the next 5 (tie 5–5); the Final (last) goes to A.
  matches.forEach((m, i) => {
    [m.sa, m.sb] = i < 4 || i === 9 ? [21, 15] : [12, 21];
  });
  return {
    mode: 'team',
    title: 'Team Cup',
    date: '2026-12-12',
    inBaseline: false,
    teams: [
      ['A1', 'A2', 'A3', 'A4', 'A5'],
      ['B1', 'B2', 'B3', 'B4', 'B5'],
    ],
    leaders: [0, 0],
    matches,
  };
}

test('cleanCup accepts a Team Cup and rejects broken ones', () => {
  const cup = teamHistoryCup();
  const clean = cleanCup(cup, '88');
  assert.equal(clean.mode, 'team');
  assert.equal(clean.matches.length, 10);
  assert.equal(clean.matches[9].final, true);
  assert.equal(clean.matches[0].final, undefined);
  const broken = patch => () => cleanCup({ ...teamHistoryCup(), ...patch }, '88');
  assert.throws(broken({ teams: [cup.teams[0], cup.teams[1].slice(1)] }), /ทีมละ 5 หรือ 6/);
  assert.throws(broken({ matches: cup.matches.slice(1) }), /ครบ/);
  const unscored = teamHistoryCup();
  unscored.matches[3].sa = '';
  assert.throws(() => cleanCup(unscored, '88'), /คะแนน/);
  const noFinal = teamHistoryCup();
  delete noFinal.matches[9].final;
  assert.throws(() => cleanCup(noFinal, '88'), /คะแนน/);
  // Duo cups still go through the old rules
  assert.throws(() => cleanCup({ ...cup, mode: undefined }, '88'), /ทีมละ 2 คน/);
});

test('Team Cup counts per player and medals the whole team', () => {
  const cup = { ...cleanCup(teamHistoryCup(), '88'), sequence: 1 };
  const rows = new Map(standings([cup], '88').map(r => [r.name, r]));
  // 5–5 in matches, A takes the Final → A champion
  for (const n of ['A1', 'A2', 'A3', 'A4', 'A5']) assert.equal(rows.get(n).crown, 1, n);
  for (const n of ['B1', 'B2', 'B3', 'B4', 'B5']) assert.equal(rows.get(n).poo, 1, n);
  for (const r of rows.values()) assert.equal(r.played, 4, r.name);
  const a1 = rows.get('A1'),
    total = [...rows.values()].reduce((s, r) => s + r.played, 0);
  assert.equal(total, 40);
  assert.equal(a1.w + a1.l, 4);
  const medals = cupMedals(cup, identityFrom([], '88'));
  assert.equal(medals.get('n:a3'), '🥇');
  assert.equal(medals.get('n:b3'), '💩');
});

test('a substitute gets the result of the match they played', () => {
  const cup = teamHistoryCup();
  cup.matches[0].a = [2, 3]; // pair 0/2 replaced by 2/3 in match 1 (A won it)
  const rows = new Map(
    standings([{ ...cleanCup(cup, '88'), sequence: 1 }], '88').map(r => [r.name, r]),
  );
  assert.equal(rows.get('A1').played, 3);
  assert.equal(rows.get('A4').played, 5);
  assert.equal(rows.get('A1').crown, 1);
});

test('buddy stats and history sync understand Team Cups', () => {
  const cup = cleanCup(teamHistoryCup(), '88');
  const people = new Map(globalThis.SenaBuddy.calculate([cup]).map(p => [p.name, p]));
  const a1 = people.get('A1');
  assert.equal(
    a1.buddies.reduce((s, b) => s + b.n, 0),
    4,
  );
  assert.equal(
    a1.rivals.reduce((s, b) => s + b.n, 0),
    8,
  );
  assert.equal(globalThis.SenaCupHistory.complete(cup), true);
  const open = teamHistoryCup();
  open.matches[2].sb = '';
  assert.equal(globalThis.SenaCupHistory.complete(open), false);
});

// ---- 🧪 test mode ----
import { leaderboardRoute } from './leaderboard.js';

test('a test cup posts nothing to LINE and cannot be saved to the leaderboard', async t => {
  const env = await setupDb(t);
  let r = await call(env, { body: { ...setupBody, test: true }, admin: true });
  assert.equal(r.status, 200, r.data.error);
  assert.equal(r.data.notice, undefined);
  assert.equal(r.data.cup.test, true);
  assert.equal((await call(env, { method: 'GET' })).data.cup.test, true);
  let rev = r.data.revision;
  for (const [side, final, who] of [
    [0, [0, 1], leader('a1')],
    [1, [1, 2], leader('b1')],
  ]) {
    r = await call(env, {
      body: { action: 'draft', side, order: R.draftPairs(5, final), final, revision: rev },
      member: who,
    });
    rev = r.data.revision;
  }
  r = await call(env, { body: { action: 'reveal', revision: rev }, admin: true });
  assert.equal(r.status, 200, r.data.error);
  assert.equal(r.data.notice, undefined);
  const cup = r.data.cup;
  const history = {
    mode: 'team',
    title: 'ทดลอง',
    date: '2026-12-12',
    inBaseline: false,
    teams: cup.teams.map(team => team.map(p => p.name)),
    leaders: [0, 0],
    matches: cup.matches.map((m, i) => ({ ...m, sa: 21, sb: i % 2 ? 23 : 10 })),
  };
  const save = async id => {
    const res = await leaderboardRoute(
      new Request('https://x/api/leaderboard', {
        method: 'POST',
        body: JSON.stringify({ id, revision: 0, cup: history }),
      }),
      env,
      true,
      'sena',
    );
    return { status: res.status, data: await res.json() };
  };
  const refused = await save(cup.id);
  assert.equal(refused.status, 400);
  assert.match(refused.data.error, /โหมดทดลอง/);
  // a real (non-test) team cup with another id still saves
  assert.equal((await save('real-cup')).status, 200);
});

test('team-cup.js lazy-loads on Cup tab click and only refreshes on focus when #cup is visible', async () => {
  const { readFileSync } = await import('node:fs');
  const vm = await import('node:vm');
  const makeEl = (extra = {}) => {
    const clickListeners = [];
    return {
      hidden: false,
      innerHTML: '',
      textContent: '',
      className: '',
      id: '',
      classList: { toggle() {} },
      setAttribute() {},
      after() {},
      addEventListener(type, fn) {
        if (type === 'click') clickListeners.push(fn);
      },
      click() {
        for (const fn of clickListeners) fn({ target: this });
      },
      querySelector: () => null,
      querySelectorAll: () => [],
      ...extra,
    };
  };
  const cupIntro = makeEl({ textContent: 'intro' });
  const panel = makeEl({
    querySelector: sel => (sel === ':scope > p' ? cupIntro : makeEl()),
  });
  const cupSection = makeEl({
    hidden: true,
    querySelector: sel => (sel === ':scope > .panel' ? panel : null),
  });
  const cupTab = makeEl();
  const winListeners = new Map();
  const fetches = [];
  let resolveFetch;
  const responses = [
    () => new Promise(resolve => (resolveFetch = resolve)),
    () => ({ cup: { status: 'setup' }, revision: 2, canEdit: false }),
  ];
  const sandbox = {
    document: {
      querySelector: sel =>
        sel === '#cup' ? cupSection : sel === '[data-tab="cup"]' ? cupTab : makeEl(),
      createElement: () => makeEl(),
    },
    navigator: { userAgent: '' },
    clubStorage: k => k,
    localStorage: { getItem: () => null, setItem() {} },
    venueFetch: async path => {
      fetches.push(path);
      const next = responses.shift();
      const body = typeof next === 'function' ? await next() : (next ?? {});
      return { ok: !body.error, json: async () => body };
    },
    Intl,
    Date,
    console,
  };
  sandbox.window = sandbox;
  sandbox.SenaTeamCup = R;
  sandbox.addEventListener = (type, fn) => {
    if (!winListeners.has(type)) winListeners.set(type, []);
    winListeners.get(type).push(fn);
  };
  const emitFocus = () => {
    for (const fn of winListeners.get('focus') || []) fn();
  };

  vm.default.runInNewContext(readFileSync('./public/team-cup.js', 'utf8'), sandbox);
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(fetches.length, 0);

  // Focus while #cup is hidden does not trigger a fetch.
  emitFocus();
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(fetches.length, 0);

  // Clicking Cup tab twice while in-flight triggers a single /api/teamcup fetch.
  cupSection.hidden = false;
  cupTab.click();
  cupTab.click();
  assert.equal(fetches.length, 1);
  resolveFetch({ cup: { status: 'setup' }, revision: 1, canEdit: false });
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(fetches.length, 1);

  // Focus while #cup is visible and in team mode refreshes /api/teamcup.
  emitFocus();
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(fetches.length, 2);
});
