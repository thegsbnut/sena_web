import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import './public/job-rules.js';
import { recordAttendance, latestCupOf } from './job-badges.js';
import { scheduledBookings, bookingRoute } from './booking.js';
import worker from './worker.js';

const R = globalThis.SenaJobRules;

test('job levels and stars follow the spec boundaries', () => {
  const at = n => R.jobLevel(n);
  assert.deepEqual(
    [0, 4, 5, 14, 15, 29, 30, 59, 60, 89, 90, 180, 999].map(n => [at(n).lvl, at(n).stars]),
    [
      [0, 0],
      [0, 0],
      [1, 0],
      [1, 0],
      [2, 0],
      [2, 0],
      [3, 0],
      [3, 0],
      [3, 1],
      [3, 1],
      [3, 2],
      [3, 5],
      [3, 5],
    ],
  );
});

test('default line is stable per player and spreads across the five original lines', () => {
  assert.deepEqual(R.CHOOSABLE, ['red', 'green', 'yellow', 'pink', 'blue', 'teal']);
  assert.equal(R.defaultLine('p1'), R.defaultLine('p1'));
  const seen = new Set(Array.from({ length: 50 }, (_, i) => R.defaultLine('player-' + i)));
  assert.equal(seen.size, 5);
});

function fakeDb() {
  const db = new DatabaseSync(':memory:');
  const DB = {
    prepare(sql) {
      const stmt = db.prepare(sql);
      let args = [];
      return {
        bind(...v) {
          args = v;
          return this;
        },
        first() {
          return stmt.get(...args);
        },
        all() {
          return { results: stmt.all(...args) };
        },
        run() {
          return { meta: { changes: stmt.run(...args).changes } };
        },
      };
    },
  };
  const rows = sql =>
    db
      .prepare(sql)
      .all()
      .map(r => ({ ...r }));
  return { db, DB, rows };
}
const roster = Array.from({ length: 6 }, (_, i) => ({
  id: 'p' + i,
  name: 'Player ' + i,
  thai: '',
  lv: 5,
  gender: 'M',
}));
const reg = (playerId, extra = {}) => ({
  id: 'r-' + playerId + Math.random(),
  playerId,
  source: 'online',
  ...extra,
});

test('cron records past confirmed roster players once, skipping guests, waitlist, skipped and today', async () => {
  const { DB, rows } = fakeDb();
  const doc = {
    sessions: [
      {
        date: '2026-11-10',
        capacity: 3,
        registrations: [
          reg('p0'),
          reg('g1', { guest: { name: 'Guest', hostId: 'p0' } }),
          reg('p1'),
          reg('p2'),
        ],
      },
      { date: '2026-11-11', capacity: 3, skipped: true, registrations: [reg('p3')] },
      { date: '2026-11-12', capacity: 3, registrations: [reg('gone')] },
      { date: '2026-11-13', capacity: 3, registrations: [reg('p4')] },
    ],
  };
  assert.equal(await recordAttendance(DB, 'sena', doc, roster, '2026-11-13'), 2);
  assert.equal(await recordAttendance(DB, 'sena', doc, roster, '2026-11-13'), 0);
  assert.deepEqual(
    rows('SELECT player_id FROM attendance ORDER BY player_id').map(r => r.player_id),
    ['p0', 'p1'],
  );
});

test('recordAttendance ignores sessions before the go-live date', async () => {
  const { DB, rows } = fakeDb();
  const doc = {
    sessions: [
      { date: '2026-11-12', capacity: 3, registrations: [reg('p0')] },
      { date: '2026-11-17', capacity: 3, registrations: [reg('p0')] },
    ],
  };
  assert.equal(await recordAttendance(DB, 'sena', doc, roster, '2026-11-18', '2026-11-17'), 1);
  assert.deepEqual(
    rows("SELECT session_date FROM attendance WHERE player_id='p0' ORDER BY session_date").map(
      r => r.session_date,
    ),
    ['2026-11-17'],
  );
});

test('scheduledBookings records attendance for each club separately', async () => {
  const { db, DB, rows } = fakeDb();
  db.exec(
    'CREATE TABLE club_state(id INTEGER PRIMARY KEY,revision INTEGER,payload TEXT,updated_at TEXT)',
  );
  db.prepare('INSERT INTO club_state VALUES(1,1,?,?)').run(
    JSON.stringify({ players: roster, cup: null }),
    'x',
  );
  const env = { DB };
  const now = new Date('2026-11-13T18:00:00Z'); // 01:00 on 14 Nov in Bangkok
  await scheduledBookings(env, now);
  const row = db.prepare("SELECT payload FROM booking_clubs WHERE club='sena'").get();
  const doc = JSON.parse(row.payload);
  doc.sessions.push({
    id: 'past',
    date: '2026-11-13',
    start: '19:00',
    end: '21:00',
    capacity: 12,
    registrations: [reg('p0')],
  });
  db.prepare("UPDATE booking_clubs SET payload=? WHERE club='sena'").run(JSON.stringify(doc));
  await scheduledBookings(env, now);
  assert.deepEqual(rows('SELECT club, player_id, session_date FROM attendance'), [
    { club: 'sena', player_id: 'p0', session_date: '2026-11-13' },
  ]);
});

function bookingEnv() {
  const f = fakeDb();
  f.db.exec(
    'CREATE TABLE club_state(id INTEGER PRIMARY KEY,revision INTEGER,payload TEXT,updated_at TEXT); CREATE TABLE login_attempts(ip TEXT PRIMARY KEY,window INTEGER,attempts INTEGER)',
  );
  f.db
    .prepare('INSERT INTO club_state VALUES(1,1,?,?)')
    .run(JSON.stringify({ players: roster, cup: null }), 'x');
  const env = { ADMIN_KEY: 'abcdef7', DB: f.DB };
  const get = async () =>
    (
      await worker.fetch(
        new Request('https://example.com/api/booking', {
          headers: { Origin: 'https://example.com' },
        }),
        env,
      )
    ).json();
  return { ...f, env, get };
}

test('booking roster carries plays, chosen or default line and Cup titles', async () => {
  const f = bookingEnv();
  await f.get();
  const add = f.db.prepare("INSERT INTO attendance VALUES ('sena', ?, ?)");
  for (let d = 1; d <= 6; d++) add.run('2026-10-0' + d, 'p0');
  add.run('2026-10-01', 'gone');
  f.db.prepare("INSERT INTO player_jobs VALUES ('sena','p0','pink','x')").run();
  const cup = f.db.prepare('INSERT INTO cup_history VALUES (?,1,?,?)');
  const match = [{ a: 0, b: 1, sa: 21, sb: 12 }];
  cup.run(
    'old',
    1,
    JSON.stringify({
      date: '2026-10-01',
      teams: [
        ['Player 0', 'Player 1'],
        ['Player 2', 'Player 3'],
      ],
      matches: match,
    }),
  );
  cup.run(
    'latest',
    2,
    JSON.stringify({
      date: '2026-11-01',
      teams: [
        ['player 0', 'Player 4'],
        ['Player 2', 'Player 5'],
      ],
      matches: match,
    }),
  );
  const data = await f.get();
  assert.equal(data.roster.length, roster.length);
  assert.deepEqual(data.roster[0].badge, {
    plays: 5, // public view: exact 6 is hidden behind the level floor
    line: 'pink',
    chosen: true,
    titles: 2,
    latestChamp: true,
  });
  assert.deepEqual(data.roster[3].badge, {
    plays: 0,
    line: R.defaultLine('p3'),
    chosen: false,
    titles: 0,
    latestChamp: false,
  });
  assert.equal(data.roster[1].badge.titles, 1);
});

test('approved members change only their own line without touching the booking revision', async () => {
  const f = bookingEnv();
  await f.get();
  const revision = () =>
    f.db.prepare("SELECT revision FROM booking_clubs WHERE club='sena'").get().revision;
  const route = (body, member) =>
    bookingRoute(
      new Request('https://example.com/api/booking', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
      f.env,
      false,
      'sena',
      member,
    );
  const approved = id => ({ link: { status: 'approved', player_id: id } });
  const before = revision();
  const res = await route({ action: 'job', line: 'blue' }, approved('p0'));
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.roster[0].badge.line, 'blue');
  assert.equal(body.result.message, 'เปลี่ยนสายแล้ว');
  assert.equal(revision(), before);
  assert.equal((await route({ action: 'job', line: 'purple' }, approved('p0'))).status, 400);
  assert.equal(
    (await route({ action: 'job', line: 'red' }, { link: { status: 'pending', player_id: 'p0' } }))
      .status,
    401,
  );
  assert.equal((await route({ action: 'job', line: 'red' }, null)).status, 401);
  assert.deepEqual(f.rows('SELECT player_id, line FROM player_jobs'), [
    { player_id: 'p0', line: 'blue' },
  ]);
});

test('badge markup reflects level, line, crown, stars and own-only ready marker', async () => {
  await import('./public/job-badges.js');
  const J = globalThis.SenaJobs;
  const b = (o = {}) => ({
    plays: 0,
    line: 'red',
    chosen: false,
    titles: 0,
    latestChamp: false,
    ...o,
  });
  assert.match(J.badgeHtml(b(), 35), /aria-label="Novice"/);
  assert.equal(J.jobName(b({ plays: 30, line: 'blue' })), 'Weapon Dealer');
  assert.equal(J.jobName(b({ plays: 15, line: 'yellow' })), 'Drifter');
  assert.equal(J.jobThai(b({ plays: 5, line: 'pink' })), 'นักหยอดหน้าเน็ต');
  assert.match(J.badgeHtml(b({ plays: 95 }), 35), /★★</);
  assert.doesNotMatch(J.badgeHtml(b({ plays: 6 }), 35), /jb-ready/);
  assert.match(J.badgeHtml(b({ plays: 6 }), 35, { mine: true }), /jb-ready/);
  assert.doesNotMatch(J.badgeHtml(b({ plays: 6, chosen: true }), 35, { mine: true }), /jb-ready/);
  assert.match(J.badgeHtml(b({ titles: 3, latestChamp: true }), 35), /jb-pip jb-fresh[\s\S]*>3</);
  assert.match(J.badgeHtml(b({ plays: 40, line: '<x>' }), 35), /aria-label="Novice"/);
  assert.match(J.defsHtml(), /id="jb-clip"/);
});

test('an unchosen champion still sees the ready marker next to the crown on their own badge', async () => {
  await import('./public/job-badges.js');
  const html = globalThis.SenaJobs.badgeHtml(
    { plays: 40, line: 'red', chosen: false, titles: 1, latestChamp: false },
    35,
    { mine: true },
  );
  assert.match(html, /jb-pip/);
  assert.match(html, /jb-ready/);
});

test('a full month of sessions is recorded in a handful of D1 queries', async () => {
  const { DB, rows } = fakeDb();
  let queries = 0;
  const counted = { prepare: sql => (queries++, DB.prepare(sql)) };
  const many = Array.from({ length: 20 }, (_, i) => ({
    id: 'q' + i,
    name: 'Q ' + i,
    thai: '',
    lv: 5,
    gender: 'M',
  }));
  const sessions = Array.from({ length: 30 }, (_, d) => ({
    date: `2026-10-${String(d + 1).padStart(2, '0')}`,
    capacity: 12,
    registrations: many.slice(0, 12).map(p => reg(p.id)),
  }));
  assert.equal(await recordAttendance(counted, 'sena', { sessions }, many, '2026-11-13'), 360);
  assert.ok(queries <= 20, `used ${queries} queries`);
  assert.equal(rows('SELECT count(*) n FROM attendance')[0].n, 360);
});

test('nextGoal and levelFloor follow the ladder', () => {
  assert.deepEqual([0, 4, 5, 22, 30, 61, 179, 180, 400].map(R.nextGoal), [
    5,
    5,
    15,
    30,
    60,
    90,
    180,
    null,
    null,
  ]);
  assert.deepEqual([0, 4, 7, 22, 59, 95, 400].map(R.levelFloor), [0, 0, 5, 15, 30, 90, 180]);
});

test('exact play counts reach only admins and the badge owner', async () => {
  const f = bookingEnv();
  await f.get();
  const add = f.db.prepare("INSERT INTO attendance VALUES ('sena', ?, ?)");
  for (let d = 0; d < 22; d++) add.run('2026-09-' + String(d + 1).padStart(2, '0'), 'p1');
  const route = member =>
    bookingRoute(new Request('https://example.com/api/booking'), f.env, false, 'sena', member);
  const publicView = await (await route(null)).json();
  assert.equal(publicView.roster[1].badge.plays, 15);
  const own = await (await route({ link: { status: 'approved', player_id: 'p1' } })).json();
  assert.equal(own.roster[1].badge.plays, 22);
  const admin = await (
    await bookingRoute(new Request('https://example.com/api/booking'), f.env, true, 'sena', null)
  ).json();
  assert.equal(admin.roster[1].badge.plays, 22);
});

test('admins set any roster player line; players cannot target someone else', async () => {
  const f = bookingEnv();
  await f.get();
  const post = (body, admin, member) =>
    bookingRoute(
      new Request('https://example.com/api/booking', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
      f.env,
      admin,
      'sena',
      member,
    );
  assert.equal(
    (await post({ action: 'job', line: 'yellow', playerId: 'p2' }, true, null)).status,
    200,
  );
  assert.equal(
    (await post({ action: 'job', line: 'yellow', playerId: 'nobody' }, true, null)).status,
    400,
  );
  assert.equal(
    (
      await post({ action: 'job', line: 'red', playerId: 'p2' }, false, {
        link: { status: 'approved', player_id: 'p0' },
      })
    ).status,
    200,
  );
  assert.deepEqual(f.rows('SELECT player_id, line FROM player_jobs ORDER BY player_id'), [
    { player_id: 'p0', line: 'red' },
    { player_id: 'p2', line: 'yellow' },
  ]);
});

test('latestCupOf picks the newest date, then the newest sequence, like latestCup', () => {
  const row = (sequence, date) => ({ sequence, cup: { date, id: sequence } });
  assert.equal(latestCupOf({ cups: [] }), null);
  assert.equal(
    latestCupOf({ cups: [row(3, '2026-10-01'), row(1, '2026-11-01'), row(2, '2026-09-01')] }).id,
    1,
  );
  assert.equal(latestCupOf({ cups: [row(4, '2026-11-01'), row(7, '2026-11-01')] }).id, 7);
});

test('a night with a Cup counts as 3 plays, including a Cup recorded afterwards', async () => {
  const f = bookingEnv();
  await f.get();
  const add = f.db.prepare("INSERT INTO attendance VALUES ('sena', ?, ?)");
  for (let d = 1; d <= 4; d++) add.run('2026-12-0' + d, 'p1'); // 4 normal nights
  add.run('2026-12-05', 'p1'); // Cup night
  add.run('2026-12-05', 'p2');
  f.db
    .prepare('INSERT INTO cup_history VALUES (?,1,?,?)')
    .run('c', 1, JSON.stringify({ date: '2026-12-05', teams: [['A', 'B']], matches: [] }));
  const own = id =>
    bookingRoute(new Request('https://example.com/api/booking'), f.env, false, 'sena', {
      link: { status: 'approved', player_id: id },
    }).then(r => r.json());
  assert.equal((await own('p1')).roster[1].badge.plays, 4 + 3);
  assert.equal((await own('p2')).roster[2].badge.plays, 3);
  // a Cup night before go-live stays at 1 play
  add.run('2026-11-01', 'p2');
  f.db
    .prepare('INSERT INTO cup_history VALUES (?,1,?,?)')
    .run('old', 2, JSON.stringify({ date: '2026-11-01', teams: [['A', 'B']], matches: [] }));
  assert.equal((await own('p2')).roster[2].badge.plays, 4);
});

test('auth-status bar shows only for password admins; booking page renders compact mini-profile strip', async () => {
  const { readFileSync } = await import('node:fs');
  const vm = await import('node:vm');
  const authSrc = readFileSync(new URL('./public/auth-status.js', import.meta.url), 'utf8');

  async function runAuth(sessionReply) {
    let created = null;
    const dispatched = [];
    const makeEl = () => ({
      hidden: false,
      disabled: false,
      textContent: '',
      dataset: {},
      className: '',
      id: '',
      setAttribute() {},
      querySelector(sel) {
        this._children ??= new Map();
        if (!this._children.has(sel)) this._children.set(sel, makeEl());
        return this._children.get(sel);
      },
    });
    const sandbox = {
      document: {
        hidden: true,
        createElement: () => (created = makeEl()),
        body: { prepend() {}, classList: { toggle() {} } },
        querySelector: () => null,
        querySelectorAll: () => [],
        addEventListener() {},
      },
      window: {
        addEventListener() {},
        dispatchEvent: ev => dispatched.push(ev),
      },
      CustomEvent: class {
        constructor(type, init = {}) {
          this.type = type;
          this.detail = init.detail;
        }
      },
      venueUrl: p => p,
      venueSession: async () => sessionReply,
      venueFetch: async () => ({ ok: true }),
      location: { reload() {} },
      setInterval: () => 0,
      confirm: () => true,
      localStorage: { setItem() {} },
    };
    vm.runInNewContext(authSrc, sandbox);
    await new Promise(r => setTimeout(r, 10));
    return { bar: created, dispatched };
  }

  const guest = await runAuth({ canEdit: false });
  assert.equal(guest.bar.hidden, true);

  const lineAdmin = await runAuth({ canEdit: true, via: 'line' });
  assert.equal(lineAdmin.bar.hidden, true);
  assert.equal(lineAdmin.dispatched.at(-1)?.detail?.canEdit, true);
  assert.equal(lineAdmin.dispatched.at(-1)?.detail?.via, 'line');

  const keyAdmin = await runAuth({ canEdit: true, via: 'key' });
  assert.equal(keyAdmin.bar.hidden, false);
  assert.equal(keyAdmin.bar.querySelector('#senaAuthLogout').hidden, false);

  const bookingJs = readFileSync(new URL('./public/booking.js', import.meta.url), 'utf8');
  const bookingCss = readFileSync(new URL('./public/booking.css', import.meta.url), 'utf8');
  const authCss = readFileSync(new URL('./public/auth-status.css', import.meta.url), 'utf8');
  // Profile lives in the header chip + sheet, not a card on the booking page
  assert.doesNotMatch(bookingJs, /id="bookingProfile"/);
  assert.match(bookingJs, /function renderProfile\(\)/);
  assert.match(bookingJs, /me-tag">ผู้จัด</);
  assert.match(bookingCss, /\.me-chip\s*\{/);
  assert.match(bookingCss, /\.me-sheet\s*\{/);
  const court = readFileSync(new URL('./public/court.html', import.meta.url), 'utf8');
  assert.match(
    court,
    /<button type="button" id="meChip" class="me-chip"[^>]*hidden><\/button><\/header>/,
  );
  assert.match(readFileSync(new URL('./public/cloud.js', import.meta.url), 'utf8'), /has-me/);
  // LINE logins (Badbot menu) never see the header pill; password admins still do
  assert.match(readFileSync(new URL('./public/cloud.js', import.meta.url), 'utf8'), /via-line/);
  assert.match(authSrc, /classList\.toggle\('via-line', d\.via === 'line'\)/);
  assert.match(authCss, /\.sena-authbar\[hidden\]/);
});

test('bills tab frame starts below the court header so the brand and profile chip stay visible', async () => {
  const { readFileSync } = await import('node:fs');
  const css = readFileSync(new URL('./public/next-nav.css', import.meta.url), 'utf8');
  const shell = readFileSync(new URL('./public/next-shell.js', import.meta.url), 'utf8');
  assert.match(
    css,
    /inset:\s*var\(--head-h, 0px\) 0 calc\(var\(--nav-h, 66px\) \+ env\(safe-area-inset-bottom, 0px\)\) 0;/,
  );
  assert.match(shell, /'--head-h'/);
});

test('defense line (teal) can be chosen but is never handed out as a default', async () => {
  await import('./public/job-badges.js');
  const J = globalThis.SenaJobs;
  const ids = Array.from({ length: 200 }, (_, i) => 'player-' + i);
  assert.ok(ids.every(id => R.defaultLine(id) !== 'teal'));
  assert.deepEqual(
    J.JOBS.teal.jobs.map(j => j[0]),
    ['Defender', 'Great Wall', 'Perfect Parry'],
  );
  assert.equal(J.jobName({ line: 'teal', plays: 30, chosen: true }), 'Perfect Parry');
  for (const plays of [5, 15, 30]) {
    const html = J.badgeHtml({ line: 'teal', plays, chosen: true }, 35);
    assert.ok(!html.includes('undefined'));
    for (const [, id] of html.matchAll(/url\(#([\w-]+)\)/g))
      assert.ok(J.defsHtml().includes(`id="${id}"`), 'missing gradient/filter ' + id);
  }
  assert.match(J.badgeHtml({ line: 'teal', plays: 30, chosen: true }, 35), /jb-pSwing/);
});

// ---- exclusive lines (spec 2026-11-26-exclusive-job-lines-design.md) ----
function exclusiveEnv() {
  const f = bookingEnv();
  const post = (body, { admin = false, member = null, club = 'sena' } = {}) =>
    bookingRoute(
      new Request('https://example.com/api/booking', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
      f.env,
      admin,
      club,
      member,
    );
  const as = id => ({ member: { link: { status: 'approved', player_id: id } } });
  const revision = () =>
    f.db.prepare("SELECT revision FROM booking_clubs WHERE club='sena'").get().revision;
  return { ...f, post, as, revision };
}

test('exclusive lines are never defaults nor choosable', () => {
  assert.deepEqual(R.EXCLUSIVE_LINES, [
    'snow',
    'demon',
    'gacha',
    'nemesis',
    'care',
    'bug',
    'pete',
    'gojo',
  ]);
  for (const line of R.EXCLUSIVE_LINES) {
    assert.ok(R.LINES.includes(line));
    assert.ok(!R.CHOOSABLE.includes(line));
    assert.ok(R.isExclusive(line));
  }
  assert.ok(!R.isExclusive('teal'));
  const ids = Array.from({ length: 300 }, (_, i) => 'x' + i);
  assert.ok(ids.every(id => !R.isExclusive(R.defaultLine(id))));
});

test('admin grants an exclusive line: worn at once, revision unchanged', async () => {
  const f = exclusiveEnv();
  await f.get();
  const before = f.revision();
  const res = await f.post(
    { action: 'jobGrant', playerId: 'p1', line: 'snow', granted: true },
    { admin: true },
  );
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.result.message, 'มอบสายแล้ว');
  assert.equal(body.roster[1].badge.line, 'snow');
  assert.equal(body.roster[1].badge.chosen, true);
  assert.ok(body.roster[1].badge.grants.snow);
  assert.equal(f.revision(), before);
  // Granting again is harmless.
  assert.equal(
    (
      await f.post(
        { action: 'jobGrant', playerId: 'p1', line: 'snow', granted: true },
        { admin: true },
      )
    ).status,
    200,
  );
  assert.equal(f.rows('SELECT * FROM player_job_grants').length, 1);
});

test('jobGrant rejects normal lines, unknown players and non-admins', async () => {
  const f = exclusiveEnv();
  await f.get();
  const grant = (body, opts) => f.post({ action: 'jobGrant', granted: true, ...body }, opts);
  assert.equal((await grant({ playerId: 'p1', line: 'red' }, { admin: true })).status, 400);
  assert.equal((await grant({ playerId: 'nobody', line: 'snow' }, { admin: true })).status, 400);
  assert.equal((await grant({ playerId: 'p1', line: 'snow' }, f.as('p1'))).status, 401);
  assert.equal((await grant({ playerId: 'p1', line: 'snow' }, {})).status, 401);
  assert.equal(f.rows('SELECT * FROM player_job_grants').length, 0);
});

test('player cannot wear an exclusive line without a grant', async () => {
  const f = exclusiveEnv();
  await f.get();
  assert.equal((await f.post({ action: 'job', line: 'demon' }, f.as('p0'))).status, 400);
  assert.equal(
    (await f.post({ action: 'job', line: 'demon', playerId: 'p0' }, { admin: true })).status,
    400,
  );
  assert.deepEqual(f.rows('SELECT * FROM player_jobs'), []);
});

test('player switches away from a granted line and back', async () => {
  const f = exclusiveEnv();
  await f.get();
  await f.post(
    { action: 'jobGrant', playerId: 'p0', line: 'gacha', granted: true },
    { admin: true },
  );
  const away = await (await f.post({ action: 'job', line: 'red' }, f.as('p0'))).json();
  assert.equal(away.roster[0].badge.line, 'red');
  assert.ok(away.roster[0].badge.grants.gacha);
  const back = await f.post({ action: 'job', line: 'gacha' }, f.as('p0'));
  assert.equal(back.status, 200);
  assert.equal((await back.json()).roster[0].badge.line, 'gacha');
});

test('revoking the worn line falls back to the default line, unchosen', async () => {
  const f = exclusiveEnv();
  await f.get();
  await f.post(
    { action: 'jobGrant', playerId: 'p2', line: 'demon', granted: true },
    { admin: true },
  );
  const res = await f.post(
    { action: 'jobGrant', playerId: 'p2', line: 'demon', granted: false },
    { admin: true },
  );
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.result.message, 'ถอดสายแล้ว');
  assert.equal(body.roster[2].badge.line, R.defaultLine('p2'));
  assert.equal(body.roster[2].badge.chosen, false);
  assert.equal(body.roster[2].badge.grants, undefined);
  // Revoking again is harmless.
  assert.equal(
    (
      await f.post(
        { action: 'jobGrant', playerId: 'p2', line: 'demon', granted: false },
        { admin: true },
      )
    ).status,
    200,
  );
});

test('revoking a line the player is not wearing leaves the badge', async () => {
  const f = exclusiveEnv();
  await f.get();
  await f.post(
    { action: 'jobGrant', playerId: 'p3', line: 'snow', granted: true },
    { admin: true },
  );
  await f.post({ action: 'job', line: 'pink' }, f.as('p3'));
  const body = await (
    await f.post(
      { action: 'jobGrant', playerId: 'p3', line: 'snow', granted: false },
      { admin: true },
    )
  ).json();
  assert.equal(body.roster[3].badge.line, 'pink');
  assert.equal(body.roster[3].badge.chosen, true);
});

test('exclusive grants are per club', async () => {
  const f = exclusiveEnv();
  await f.get();
  await f.post(
    { action: 'jobGrant', playerId: 'p4', line: 'snow', granted: true },
    { admin: true },
  );
  f.db.prepare("INSERT INTO player_jobs VALUES ('88','p4','snow','x')").run();
  const { readBadgeSource, badgesFrom } = await import('./job-badges.js');
  const src = await readBadgeSource(f.DB, '88');
  const badge = badgesFrom(src, '88', roster).get('p4');
  assert.equal(badge.line, R.defaultLine('p4'));
  assert.equal(badge.chosen, false);
});

test('grants map reaches only admins and the badge owner', async () => {
  const f = exclusiveEnv();
  await f.get();
  await f.post(
    { action: 'jobGrant', playerId: 'p5', line: 'gacha', granted: true },
    { admin: true },
  );
  await f.post(
    { action: 'jobGrant', playerId: 'p5', line: 'snow', granted: true },
    { admin: true },
  );
  const view = async opts =>
    (
      await (
        await bookingRoute(
          new Request('https://example.com/api/booking'),
          f.env,
          opts.admin ?? false,
          'sena',
          opts.member ?? null,
        )
      ).json()
    ).roster[5].badge;
  assert.equal((await view({})).grants, undefined);
  assert.equal((await view({})).line, 'snow');
  assert.equal((await view(f.as('p0'))).grants, undefined);
  assert.deepEqual(Object.keys((await view(f.as('p5'))).grants).sort(), ['gacha', 'snow']);
  assert.deepEqual(Object.keys((await view({ admin: true })).grants).sort(), ['gacha', 'snow']);
});

test('exclusive badge art renders every level with all gradients defined', async () => {
  await import('./public/job-badges.js');
  const J = globalThis.SenaJobs;
  assert.deepEqual(
    R.EXCLUSIVE_LINES.map(l => J.JOBS[l].jobs.map(j => j[0])),
    [
      ['Frost Walker', 'Blizzard Lord', 'Snow Sovereign'],
      ['Martial Trainee', 'Heretic Blade', 'Demon Sect Master'],
      ['Gacha Roller', 'Salt Lord', 'SSR Pull'],
      ['Rival', 'Jinx', 'Nemesis'],
      ['Caretaker', 'Court Medic', 'Life Guardian'],
      ['Glitch', 'Exploit', 'Game Breaker'],
      ['Shato Shato Fruit', 'Shuppatsu!', 'One Pete'],
      ['Domain Expansion', 'Six Eyes', 'Hollow Purple'],
    ],
  );
  for (const line of R.EXCLUSIVE_LINES)
    for (const plays of [5, 15, 30]) {
      const html = J.badgeHtml({ line, plays, chosen: true }, 35);
      assert.ok(!html.includes('undefined'), line + plays);
      for (const [, id] of html.matchAll(/url\(#([\w-]+)\)/g))
        assert.ok(J.defsHtml().includes(`id="${id}"`), 'missing gradient/filter ' + id);
    }
});

test('nemesis badge uses the owner artwork and every reference resolves', async () => {
  await import('./public/job-badges.js');
  const J = globalThis.SenaJobs;
  assert.ok(globalThis.SenaJobRules.isExclusive('nemesis'));
  assert.deepEqual(
    J.JOBS.nemesis.jobs.map(j => j[0]),
    ['Rival', 'Jinx', 'Nemesis'],
  );
  for (const [plays, lvl] of [
    [5, 1],
    [15, 2],
    [30, 3],
  ]) {
    const html = J.badgeHtml({ line: 'nemesis', plays, chosen: true }, 35);
    assert.ok(html.includes(`href="/badges/nemesis-art-${lvl}.webp"`));
    assert.ok(!html.includes('undefined'));
    for (const [, id] of html.matchAll(/url\(#([\w-]+)\)/g))
      assert.ok(J.defsHtml().includes(`id="${id}"`), 'missing gradient/filter ' + id);
  }
});

test('gojo badge uses the anime artwork and every reference resolves', async () => {
  await import('./public/job-badges.js');
  const J = globalThis.SenaJobs;
  assert.ok(globalThis.SenaJobRules.isExclusive('gojo'));
  assert.deepEqual(
    J.JOBS.gojo.jobs.map(j => j[0]),
    ['Domain Expansion', 'Six Eyes', 'Hollow Purple'],
  );
  for (const [plays, lvl] of [
    [5, 1],
    [15, 2],
    [30, 3],
  ]) {
    const html = J.badgeHtml({ line: 'gojo', plays, chosen: true }, 35);
    assert.ok(html.includes(`href="/badges/gojo-art-${lvl}.webp"`));
    assert.ok(!html.includes('undefined'));
    for (const [, id] of html.matchAll(/url\(#([\w-]+)\)/g))
      assert.ok(J.defsHtml().includes(`id="${id}"`), 'missing gradient/filter ' + id);
  }
});

test('badge_cache serves warm readBadgeSource in 1 D1 query without scanning source tables', async () => {
  const { withSchemaCache } = await import('./schema-cache.js');
  const { DB_SCHEMA } = await import('./schema.js');
  const { readBadgeSource } = await import('./job-badges.js');
  const f = bookingEnv();
  const ranSqls = [];
  const counted = {
    prepare(sql) {
      ranSqls.push(sql);
      return f.DB.prepare(sql);
    },
  };
  const db = withSchemaCache(counted, DB_SCHEMA);
  const env = { ...f.env, DB: db };
  const open = () =>
    bookingRoute(new Request('https://example.com/api/booking'), env, false, 'sena').then(r =>
      r.json(),
    );

  // First open warms badge_cache.
  await open();
  const cacheRow = f.db.prepare("SELECT version, payload FROM badge_cache WHERE club='sena'").get();
  assert.ok(cacheRow?.payload, 'badge_cache should be populated on first open');

  // Second readBadgeSource hits badge_cache with only 1 D1 query.
  ranSqls.length = 0;
  const cachedSource = await readBadgeSource(db, 'sena');
  assert.deepEqual(ranSqls, ['SELECT version, payload FROM badge_cache WHERE club=?']);
  assert.ok(cachedSource.legacy instanceof Map);
});

test('badge_cache triggers invalidate cache per club on writes to any source table', async () => {
  const { readBadgeSource } = await import('./job-badges.js');
  const f = bookingEnv();
  f.db.exec(
    'CREATE TABLE club_state_88(id INTEGER PRIMARY KEY,revision INTEGER,payload TEXT,updated_at TEXT)',
  );
  f.db
    .prepare('INSERT INTO club_state_88 VALUES(1,1,?,?)')
    .run(JSON.stringify({ players: roster, cup: null }), 'x');

  // Warm both clubs.
  await readBadgeSource(f.DB, 'sena');
  await readBadgeSource(f.DB, '88');
  const row = club =>
    f.db.prepare('SELECT version, payload FROM badge_cache WHERE club=?').get(club);
  assert.ok(row('sena').payload);
  assert.ok(row('88').payload);

  // 1) attendance insert invalidates only sena.
  f.db.prepare("INSERT INTO attendance VALUES ('sena', '2026-12-01', 'p0')").run();
  assert.equal(row('sena').payload, null);
  assert.ok(row('88').payload);
  assert.equal((await readBadgeSource(f.DB, 'sena')).plays.find(p => p.player_id === 'p0').n, 1);
  assert.ok(row('sena').payload);

  // 2) player_jobs insert & update invalidate sena.
  f.db.prepare("INSERT INTO player_jobs VALUES ('sena', 'p0', 'pink', 't1')").run();
  assert.equal(row('sena').payload, null);
  await readBadgeSource(f.DB, 'sena');
  f.db.prepare("UPDATE player_jobs SET line='blue' WHERE club='sena' AND player_id='p0'").run();
  assert.equal(row('sena').payload, null);
  assert.equal((await readBadgeSource(f.DB, 'sena')).jobs[0].line, 'blue');

  // 3) player_job_grants insert & delete invalidate sena.
  f.db.prepare("INSERT INTO player_job_grants VALUES ('sena', 'p0', 'snow', 't1', '')").run();
  assert.equal(row('sena').payload, null);
  await readBadgeSource(f.DB, 'sena');
  f.db.prepare("DELETE FROM player_job_grants WHERE club='sena' AND player_id='p0'").run();
  assert.equal(row('sena').payload, null);
  await readBadgeSource(f.DB, 'sena');

  // 4) cup_history insert/update/delete invalidate sena; cup_history_88 invalidates only 88.
  f.db
    .prepare('INSERT INTO cup_history VALUES (?,1,1,?)')
    .run(
      'c1',
      JSON.stringify({ date: '2026-12-01', teams: [['Player 0', 'Player 1']], matches: [] }),
    );
  assert.equal(row('sena').payload, null);
  assert.ok(row('88').payload);
  assert.equal((await readBadgeSource(f.DB, 'sena')).plays.find(p => p.player_id === 'p0').n, 3);
  f.db.prepare("DELETE FROM cup_history WHERE id='c1'").run();
  assert.equal(row('sena').payload, null);
  await readBadgeSource(f.DB, 'sena');

  // 5) cup_name_ids insert invalidates sena.
  f.db.prepare("INSERT INTO cup_name_ids VALUES ('sena', 'legacy_p0', 'p0')").run();
  assert.equal(row('sena').payload, null);
  await readBadgeSource(f.DB, 'sena');
  assert.equal((await readBadgeSource(f.DB, 'sena')).legacy.get('legacy_p0'), 'p0');

  // 6) cup_history_88 write invalidates only 88.
  f.db
    .prepare('INSERT INTO cup_history_88 VALUES (?,1,1,?)')
    .run(
      'c88',
      JSON.stringify({ date: '2026-12-01', teams: [['Player 0', 'Player 1']], matches: [] }),
    );
  assert.equal(row('88').payload, null);
  assert.ok(row('sena').payload);
});

test('badge_cache does not write stale payload when source mutates mid-recompute', async () => {
  const { readBadgeSource } = await import('./job-badges.js');
  const f = bookingEnv();
  await readBadgeSource(f.DB, 'sena');

  // Invalidate cache so next read recomputes.
  f.db.prepare("INSERT INTO attendance VALUES ('sena', '2026-12-01', 'p0')").run();
  const versionBefore = f.db
    .prepare("SELECT version FROM badge_cache WHERE club='sena'")
    .get().version;

  let injected = false;
  const racyDb = {
    prepare(sql) {
      const stmt = f.DB.prepare(sql);
      if (!sql.startsWith('SELECT player_id, session_date FROM attendance')) return stmt;
      return {
        bind(...v) {
          stmt.bind(...v);
          return this;
        },
        all() {
          const res = stmt.all();
          if (!injected) {
            injected = true;
            // Concurrent write lands after attendance was read but before cache write.
            f.db.prepare("INSERT INTO attendance VALUES ('sena', '2026-12-02', 'p0')").run();
          }
          return res;
        },
      };
    },
  };

  const staleResult = await readBadgeSource(racyDb, 'sena');
  assert.equal(staleResult.plays.find(p => p.player_id === 'p0').n, 1);

  // Stale computation must NOT have populated badge_cache because trigger bumped version.
  const rowAfter = f.db.prepare("SELECT version, payload FROM badge_cache WHERE club='sena'").get();
  assert.equal(rowAfter.version, versionBefore + 1);
  assert.equal(rowAfter.payload, null);

  // Next read recomputes fresh data (both nights) and caches it.
  const fresh = await readBadgeSource(f.DB, 'sena');
  assert.equal(fresh.plays.find(p => p.player_id === 'p0').n, 2);
  assert.ok(f.db.prepare("SELECT payload FROM badge_cache WHERE club='sena'").get().payload);
});

test('recordAttendance returns exact new row count even when badge_cache triggers fire', async () => {
  const { readBadgeSource } = await import('./job-badges.js');
  const f = bookingEnv();
  // Activate badge_cache triggers first.
  await readBadgeSource(f.DB, 'sena');
  const d1Like = {
    prepare(sql) {
      const stmt = f.db.prepare(sql);
      let args = [];
      return {
        bind(...v) {
          args = v;
          return this;
        },
        first() {
          return stmt.get(...args);
        },
        all() {
          return { results: stmt.all(...args) };
        },
        run() {
          const before = f.db.prepare('SELECT total_changes() AS n').get().n;
          stmt.run(...args);
          return {
            meta: { changes: f.db.prepare('SELECT total_changes() AS n').get().n - before },
          };
        },
      };
    },
  };
  const doc = {
    sessions: [{ date: '2026-12-01', capacity: 3, registrations: [reg('p0'), reg('p1')] }],
  };
  assert.equal(await recordAttendance(d1Like, 'sena', doc, roster, '2026-12-02'), 2);
  assert.equal(await recordAttendance(d1Like, 'sena', doc, roster, '2026-12-02'), 0);
});
