import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import worker from './worker.js';
import { DB_SCHEMA } from './schema.js';
import { identityFrom } from './leaderboard.js';
import { calculateLvSuggestions } from './lv-suggest.js';

function createDb() {
  const db = new DatabaseSync(':memory:');
  for (const sql of DB_SCHEMA) db.exec(sql);
  // Minimal login_attempts table for worker login if ever needed
  db.exec(
    'CREATE TABLE IF NOT EXISTS login_attempts (ip TEXT PRIMARY KEY, window INTEGER NOT NULL, attempts INTEGER NOT NULL)',
  );
  const wrap = (sql, params = []) => ({
    sql,
    params,
    bind(...args) {
      return wrap(sql, args);
    },
    async first() {
      const stmt = db.prepare(sql);
      return stmt.get(...params) ?? null;
    },
    async all() {
      const stmt = db.prepare(sql);
      return { results: stmt.all(...params) };
    },
    async run() {
      const stmt = db.prepare(sql);
      const info = stmt.run(...params);
      return { meta: { changes: Number(info.changes || 0) } };
    },
  });
  return {
    raw: db,
    prepare(sql) {
      return wrap(sql);
    },
    async batch(stmts) {
      db.exec('BEGIN');
      try {
        const res = [];
        for (const s of stmts) {
          db.prepare(s.sql).run(...(s.params || []));
          res.push({ success: true });
        }
        db.exec('COMMIT');
        return res;
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    },
  };
}

function makeEnv(db) {
  return {
    DB: db,
    ADMIN_KEY: 'secret-admin-key',
    ASSETS: { fetch: () => new Response('ok') },
  };
}

async function adminCookie(env) {
  const req = new Request('https://sena.test/api/login', {
    method: 'POST',
    headers: { Origin: 'https://sena.test', 'Content-Type': 'application/json' },
    body: JSON.stringify({ key: env.ADMIN_KEY }),
  });
  const res = await worker.fetch(req, env, { waitUntil() {} });
  assert.equal(res.status, 200);
  return res.headers.get('Set-Cookie').split(';')[0];
}

function seedRoster(db, club, players) {
  const table = club === '88' ? 'club_state_88' : 'club_state';
  const payload = JSON.stringify({
    players,
    selected: [],
    rounds: 10,
    locks: [],
    result: null,
    cup: null,
  });
  db.raw
    .prepare(`INSERT INTO ${table} (id,revision,payload,updated_at) VALUES (1,1,?,?)`)
    .run(payload, '2026-11-01T00:00:00.000Z');
}

function seedCup(db, club, id, sequence, cup) {
  const table = club === '88' ? 'cup_history_88' : 'cup_history';
  db.raw
    .prepare(`INSERT INTO ${table} (id,revision,sequence,payload) VALUES (?,1,?,?)`)
    .run(id, sequence, JSON.stringify(cup));
}

// Build a clean 5-team Duo Cup where team 0 dominates (4-0) and team 4 loses all (0-4).
function duoCup(title, date, teams, overrides = {}) {
  const pairs = [
    [0, 1],
    [0, 2],
    [0, 3],
    [0, 4],
    [1, 2],
    [1, 3],
    [1, 4],
    [2, 3],
    [2, 4],
    [3, 4],
  ];
  const matches = pairs.map(([a, b]) => {
    const k = `${a}-${b}`;
    if (overrides[k]) return { a, b, sa: overrides[k][0], sb: overrides[k][1] };
    // Lower index wins by default; team 0 wins 21-12, team 4 loses 12-21, middle splits
    if (a === 0) return { a, b, sa: 21, sb: 12 };
    if (b === 4) return { a, b, sa: 21, sb: 12 };
    if (a === 1 && b === 2) return { a, b, sa: 21, sb: 19 };
    if (a === 1 && b === 3) return { a, b, sa: 19, sb: 21 };
    return { a, b, sa: 21, sb: 18 };
  });
  return { title, date, inBaseline: false, teams, matches };
}

test('calculateLvSuggestions recommends +0.5 / -0.5 with Approach B and respects minGames & checkpoints', () => {
  const players = [
    { id: 'p1', name: 'Nut', thai: '', lv: 7.5, gender: 'M' },
    { id: 'p2', name: 'Beau', thai: '', lv: 7.0, gender: 'F' },
    { id: 'p3', name: 'Pete', thai: '', lv: 7.0, gender: 'M' },
    { id: 'p4', name: 'Wit', thai: '', lv: 7.0, gender: 'M' },
    { id: 'p5', name: 'Bua', thai: '', lv: 7.0, gender: 'F' },
    { id: 'p6', name: 'Arm', thai: '', lv: 7.0, gender: 'M' },
    { id: 'p7', name: 'Mac', thai: '', lv: 7.0, gender: 'M' },
    { id: 'p8', name: 'Nott', thai: '', lv: 7.0, gender: 'M' },
    { id: 'p9', name: 'Tom', thai: '', lv: 6.0, gender: 'M' },
    { id: 'p10', name: 'Zong', thai: '', lv: 6.5, gender: 'M' },
  ];
  const ident = identityFrom(players, 'sena');
  const teams = [
    ['Nut', 'Beau'],
    ['Pete', 'Wit'],
    ['Bua', 'Arm'],
    ['Mac', 'Nott'],
    ['Tom', 'Zong'],
  ];
  const cup1 = { ...duoCup('Cup #1', '2026-10-01', teams), sequence: 1 };
  const cup2 = { ...duoCup('Cup #2', '2026-11-01', teams), sequence: 2 };

  // Only 1 cup (4 games) -> below minGames (8), no suggestions
  assert.deepEqual(calculateLvSuggestions([cup1], players, ident), []);

  // 2 cups (8 games) -> Nut & Beau (+0.5), Tom & Zong (-0.5)
  const res = calculateLvSuggestions([cup1, cup2], players, ident);
  const byId = new Map(res.map(r => [r.playerId, r]));
  assert.equal(byId.get('p1')?.delta, 0.5);
  assert.equal(byId.get('p1')?.suggestedLv, 8.0);
  assert.equal(byId.get('p9')?.delta, -0.5);
  assert.equal(byId.get('p9')?.suggestedLv, 5.5);
  // Mid-pack players with ~50% stay put
  assert.equal(byId.has('p3'), false);

  // Checkpoint after sequence 2 skips both cups for p1
  const afterCp = calculateLvSuggestions([cup1, cup2], players, ident, {
    p1: { afterSequence: 2, action: 'approved', at: '2026-11-02T00:00:00Z' },
  });
  assert.equal(
    afterCp.some(r => r.playerId === 'p1'),
    false,
  );
  assert.equal(
    afterCp.some(r => r.playerId === 'p9'),
    true,
  );
});

test('calculateLvSuggestions supports Team Cup matches and does not go below minLv', () => {
  const players = Array.from({ length: 10 }, (_, i) => ({
    id: `t${i}`,
    name: `P${i}`,
    thai: '',
    lv: 7.0,
    gender: 'M',
  }));
  const ident = identityFrom(players, 'sena');
  const teamCup = seq => ({
    mode: 'team',
    title: `Team Cup #${seq}`,
    date: `2026-11-0${seq}`,
    inBaseline: false,
    sequence: seq,
    teams: [
      ['P0', 'P1', 'P2', 'P3', 'P4'],
      ['P5', 'P6', 'P7', 'P8', 'P9'],
    ],
    leaders: [0, 0],
    // 10 matches where Team 0 wins every match 21-10 (each player plays 4 matches per cup)
    matches: [
      { a: [0, 1], b: [0, 1], sa: 21, sb: 10 },
      { a: [2, 3], b: [2, 3], sa: 21, sb: 10 },
      { a: [0, 4], b: [0, 4], sa: 21, sb: 10 },
      { a: [1, 2], b: [1, 2], sa: 21, sb: 10 },
      { a: [3, 4], b: [3, 4], sa: 21, sb: 10 },
      { a: [0, 2], b: [0, 2], sa: 21, sb: 10 },
      { a: [1, 3], b: [1, 3], sa: 21, sb: 10 },
      { a: [2, 4], b: [2, 4], sa: 21, sb: 10 },
      { a: [0, 3], b: [0, 3], sa: 21, sb: 10 },
      { a: [1, 4], b: [1, 4], sa: 21, sb: 10, final: true },
    ],
  });

  const res = calculateLvSuggestions([teamCup(1), teamCup(2)], players, ident);
  const byId = new Map(res.map(r => [r.playerId, r]));
  assert.equal(byId.get('t0')?.delta, 0.5);
  assert.equal(byId.get('t0')?.suggestedLv, 7.5);
  assert.equal(byId.get('t6')?.delta, -0.5);
  assert.equal(byId.get('t6')?.suggestedLv, 6.5);

  // Everyone already at minLv 0.5: losing team cannot be downgraded below 0.5
  const floorPlayers = players.map(p => ({ ...p, lv: 0.5 }));
  const floorRes = calculateLvSuggestions([teamCup(1), teamCup(2)], floorPlayers, ident);
  const floorById = new Map(floorRes.map(r => [r.playerId, r]));
  assert.equal(floorById.get('t0')?.suggestedLv, 1.0);
  assert.equal(floorById.has('t5'), false);
});

test('API: auth, initial scan, approve updates LV + backup, reject preserves LV, Cup save recomputes', async () => {
  const db = createDb();
  const env = makeEnv(db);
  const cookie = await adminCookie(env);

  const players = [
    { id: 'p1', name: 'Nut', thai: 'นัท', lv: 7.5, gender: 'M' },
    { id: 'p2', name: 'Beau', thai: 'โบว์', lv: 7.0, gender: 'F' },
    { id: 'p3', name: 'Pete', thai: 'พีท', lv: 7.0, gender: 'M' },
    { id: 'p4', name: 'Wit', thai: 'วิทย์', lv: 7.0, gender: 'M' },
    { id: 'p5', name: 'Bua', thai: 'บัว', lv: 7.0, gender: 'F' },
    { id: 'p6', name: 'Arm', thai: 'อาร์ม', lv: 7.0, gender: 'M' },
    { id: 'p7', name: 'Mac', thai: 'แม็ค', lv: 7.0, gender: 'M' },
    { id: 'p8', name: 'Nott', thai: 'น็อต', lv: 7.0, gender: 'M' },
    { id: 'p9', name: 'Tom', thai: 'ทอม', lv: 6.0, gender: 'M' },
    { id: 'p10', name: 'Zong', thai: 'ซง', lv: 6.5, gender: 'M' },
  ];
  seedRoster(db, 'sena', players);
  const teams = [
    ['Nut', 'Beau'],
    ['Pete', 'Wit'],
    ['Bua', 'Arm'],
    ['Mac', 'Nott'],
    ['Tom', 'Zong'],
  ];
  seedCup(db, 'sena', 'cup-1', 1, duoCup('Sena Cup #1', '2026-10-01', teams));
  seedCup(db, 'sena', 'cup-2', 2, duoCup('Sena Cup #2', '2026-11-01', teams));

  // 1. Non-admin blocked
  const unauth = await worker.fetch(new Request('https://sena.test/api/lv-suggestions'), env, {
    waitUntil() {},
  });
  assert.equal(unauth.status, 401);

  // 2. Bad Origin blocked on POST
  const badOrigin = await worker.fetch(
    new Request('https://sena.test/api/lv-suggestions', {
      method: 'POST',
      headers: { Cookie: cookie, Origin: 'https://evil.test', 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'reject', playerId: 'p1', revision: 1 }),
    }),
    env,
    { waitUntil() {} },
  );
  assert.equal(badOrigin.status, 403);

  // 3. Initial scan runs automatically on first admin GET (without changing roster LV!)
  const firstRes = await worker.fetch(
    new Request('https://sena.test/api/lv-suggestions', { headers: { Cookie: cookie } }),
    env,
    { waitUntil() {} },
  );
  assert.equal(firstRes.status, 200);
  const firstData = await firstRes.json();
  assert.equal(firstData.initialized, true);
  assert.equal(firstData.revision, 1);
  assert.equal(firstData.lastCup.title, 'Sena Cup #2');
  assert.ok(firstData.pending.some(p => p.playerId === 'p1' && p.suggestedLv === 8.0));
  assert.ok(firstData.pending.some(p => p.playerId === 'p9' && p.suggestedLv === 5.5));

  // Verify Nut's LV in club_state is still 7.5 before approval
  const beforeState = JSON.parse(
    db.raw.prepare('SELECT payload FROM club_state WHERE id=1').get().payload,
  );
  assert.equal(beforeState.players.find(p => p.id === 'p1').lv, 7.5);

  // 4. Approve Nut (7.5 -> 8.0)
  const approveRes = await worker.fetch(
    new Request('https://sena.test/api/lv-suggestions', {
      method: 'POST',
      headers: { Cookie: cookie, Origin: 'https://sena.test', 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'approve', playerId: 'p1', revision: firstData.revision }),
    }),
    env,
    { waitUntil() {} },
  );
  assert.equal(approveRes.status, 200);
  const approveData = await approveRes.json();
  assert.equal(approveData.updatedPlayer.lv, 8.0);
  assert.equal(approveData.clubRevision, 2);
  assert.equal(
    approveData.state.pending.some(p => p.playerId === 'p1'),
    false,
  );
  assert.equal(approveData.state.history[0].decision, 'approved');

  // Verify club_state updated to 8.0 and backup trigger created a snapshot
  const afterState = JSON.parse(
    db.raw.prepare('SELECT payload FROM club_state WHERE id=1').get().payload,
  );
  assert.equal(afterState.players.find(p => p.id === 'p1').lv, 8.0);
  const backupsCount = db.raw
    .prepare("SELECT COUNT(*) as c FROM backups WHERE club='sena'")
    .get().c;
  assert.ok(backupsCount >= 1);

  // 5. Reject Tom (stays 6.0)
  const rejectRes = await worker.fetch(
    new Request('https://sena.test/api/lv-suggestions', {
      method: 'POST',
      headers: { Cookie: cookie, Origin: 'https://sena.test', 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'reject', playerId: 'p9', revision: approveData.revision }),
    }),
    env,
    { waitUntil() {} },
  );
  assert.equal(rejectRes.status, 200);
  const rejectData = await rejectRes.json();
  assert.equal(rejectData.state.history[0].decision, 'rejected');
  const tomAfter = JSON.parse(
    db.raw.prepare('SELECT payload FROM club_state WHERE id=1').get().payload,
  ).players.find(p => p.id === 'p9');
  assert.equal(tomAfter.lv, 6.0);

  // 6. Stale revision returns 409
  const staleRes = await worker.fetch(
    new Request('https://sena.test/api/lv-suggestions', {
      method: 'POST',
      headers: { Cookie: cookie, Origin: 'https://sena.test', 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'reject', playerId: 'p2', revision: 1 }),
    }),
    env,
    { waitUntil() {} },
  );
  assert.equal(staleRes.status, 409);

  // 7. Saving a new Cup via POST /api/leaderboard triggers automatic recomputation
  // (p1 & p9 have checkpoints at sequence 2, so 1 new cup = 4 games won't re-trigger them yet)
  const saveCupRes = await worker.fetch(
    new Request('https://sena.test/api/leaderboard', {
      method: 'POST',
      headers: { Cookie: cookie, Origin: 'https://sena.test', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: 'cup-3',
        revision: 0,
        cup: duoCup('Sena Cup #3', '2026-12-01', teams),
      }),
    }),
    env,
    { waitUntil() {} },
  );
  assert.equal(saveCupRes.status, 200);
  const saveCupData = await saveCupRes.json();
  assert.equal(typeof saveCupData.lvSuggestionsPending, 'number');

  const afterCupRes = await worker.fetch(
    new Request('https://sena.test/api/lv-suggestions', { headers: { Cookie: cookie } }),
    env,
    { waitUntil() {} },
  );
  const afterCupData = await afterCupRes.json();
  assert.equal(afterCupData.lastCup.title, 'Sena Cup #3');
  assert.equal(
    afterCupData.pending.some(p => p.playerId === 'p1'),
    false,
  );
  assert.equal(
    afterCupData.pending.some(p => p.playerId === 'p9'),
    false,
  );

  // 8. Club 88 is completely isolated
  const club88Res = await worker.fetch(
    new Request('https://sena.test/api/lv-suggestions?club=88', { headers: { Cookie: cookie } }),
    env,
    { waitUntil() {} },
  );
  assert.equal(club88Res.status, 200);
  const club88Data = await club88Res.json();
  assert.deepEqual(club88Data.pending, []);
});
