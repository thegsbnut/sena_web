import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { adminHealthRoute, holidayHealth } from './admin-health.js';
import { DB_SCHEMA, SLIPS_SCHEMA } from './schema.js';

function makeD1(schema) {
  const db = new DatabaseSync(':memory:');
  for (const sql of schema) db.exec(sql);
  return {
    db,
    prepare(sql) {
      let args = [];
      return {
        bind(...values) {
          args = values;
          return this;
        },
        async first() {
          return db.prepare(sql).get(...args) ?? null;
        },
        async all() {
          return { results: db.prepare(sql).all(...args) };
        },
        async run() {
          const info = db.prepare(sql).run(...args);
          return { meta: { changes: Number(info.changes || 0) } };
        },
      };
    },
  };
}

function makeEnv(overrides = {}) {
  return {
    DB: makeD1(DB_SCHEMA),
    SLIPS_DB: makeD1(SLIPS_SCHEMA),
    AI: {
      async run() {
        return {
          response: JSON.stringify({
            isSlip: true,
            amount: 250,
            date: '2026-12-20',
            ref: '20261220REF123456789',
          }),
        };
      },
    },
    ADMIN_KEY: 'secret-admin-key-123',
    LINE_CHANNEL_SECRET: 'line-secret-xyz',
    LINE_CHANNEL_ACCESS_TOKEN: 'line-token-xyz',
    LINE_LOGIN_ENABLED: 'true',
    LINE_MEMBER_AUTH_ENABLED: 'true',
    SLIP_AI_ENABLED: 'true',
    SLIP_STORAGE_MB: '400',
    ATTENDANCE_START: '2026-11-17',
    ...overrides,
  };
}

const req = (method = 'GET', body = null) =>
  new Request('https://sena-web.thegsbnut.workers.dev/api/admin/health', {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });

test('holidayHealth flags ok, warn (<=90d), and expired (<0d)', () => {
  const ok = holidayHealth(Date.parse('2026-12-20T00:00:00Z'), [2026, 2027]);
  assert.equal(ok.status, 'ok');
  assert.equal(ok.minYear, 2026);
  assert.equal(ok.maxYear, 2027);
  assert.ok(ok.daysRemaining > 300);

  const warn = holidayHealth(Date.parse('2027-11-01T00:00:00Z'), [2026, 2027]);
  assert.equal(warn.status, 'warn');
  assert.ok(warn.daysRemaining <= 90 && warn.daysRemaining >= 0);

  const expired = holidayHealth(Date.parse('2028-01-02T00:00:00Z'), [2026, 2027]);
  assert.equal(expired.status, 'expired');
  assert.ok(expired.daysRemaining < 0);
});

test('adminHealthRoute rejects unauthorized requests and unsupported methods', async () => {
  const env = makeEnv();
  const r401 = await adminHealthRoute(req('GET'), env, false);
  assert.equal(r401.status, 401);

  const r405 = await adminHealthRoute(req('DELETE'), env, true);
  assert.equal(r405.status, 405);
});

test('GET /api/admin/health summarizes storage, stuck slips, open/cancelled/stale bills, and config without leaking secrets', async () => {
  const env = makeEnv();
  const now = Date.parse('2026-12-20T12:00:00Z');

  // Seed LINE groups (sena linked, 88 unlinked)
  env.DB.db
    .prepare('INSERT INTO line_groups (club, group_id) VALUES (?, ?)')
    .run('sena', 'Cgroup-sena');

  // Seed bills: 1 active recent, 1 active stale (>14d), 1 cancelled old
  env.DB.db
    .prepare(
      'INSERT INTO bills (id, club, session_date, revision, payload, closed_at) VALUES (?, ?, ?, 1, ?, NULL)',
    )
    .run(
      'bill-recent',
      'sena',
      '2026-12-18',
      JSON.stringify({
        payers: [{ id: 'p1', name: 'A', amount: 25000, status: 'unpaid' }],
      }),
    );
  env.DB.db
    .prepare(
      'INSERT INTO bills (id, club, session_date, revision, payload, closed_at) VALUES (?, ?, ?, 1, ?, NULL)',
    )
    .run(
      'bill-stale',
      '88',
      '2026-12-01',
      JSON.stringify({
        title: 'ค่าข้าว',
        payers: [
          { id: 'p1', name: 'A', amount: 25000, status: 'paid' },
          { id: 'p2', name: 'B', amount: 25000, status: 'unpaid' },
        ],
      }),
    );
  env.DB.db
    .prepare(
      'INSERT INTO bills (id, club, session_date, revision, payload, closed_at) VALUES (?, ?, ?, 1, ?, NULL)',
    )
    .run('bill-cancelled', 'sena', '2026-11-10', JSON.stringify({ cancelled: true, payers: [] }));

  // Seed slip_checks: 1 done, 1 stuck pending (2h old), 1 fresh pending (1m old), 1 error
  const insCheck = env.DB.db.prepare(
    'INSERT INTO slip_checks (slip_key, club, bill_id, payer_id, state, checked_at) VALUES (?, ?, ?, ?, ?, ?)',
  );
  insCheck.run('k-done', 'sena', 'bill-recent', 'p1', 'done', now - 10000);
  insCheck.run('k-stuck', '88', 'bill-stale', 'p1', 'pending', now - 2 * 3600 * 1000);
  insCheck.run('k-fresh', 'sena', 'bill-recent', 'p2', 'pending', now - 60 * 1000);
  insCheck.run('k-err', 'sena', 'bill-recent', 'p3', 'error', now - 10 * 60 * 1000);

  // Seed 1 slip blob
  const blob = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
  env.SLIPS_DB.db
    .prepare(
      'INSERT INTO bill_slips (key, bill_id, content_type, bytes, body) VALUES (?, ?, ?, ?, ?)',
    )
    .run('k-stuck', 'bill-stale', 'image/jpeg', 200000, blob);

  const res = await adminHealthRoute(req('GET'), env, true, now);
  assert.equal(res.status, 200);
  const raw = await res.text();
  assert.ok(!raw.includes('secret-admin-key-123'), 'must never leak ADMIN_KEY');
  assert.ok(!raw.includes('line-secret-xyz'), 'must never leak LINE_CHANNEL_SECRET');
  assert.ok(!raw.includes('line-token-xyz'), 'must never leak LINE_CHANNEL_ACCESS_TOKEN');

  const data = JSON.parse(raw);
  assert.equal(data.overall, 'warn');
  assert.equal(data.storage.slipCount, 1);
  assert.equal(data.storage.usedBytes, 200000);
  assert.equal(data.storage.limitBytes, 400e6);
  assert.equal(data.slipChecks.counts.done, 1);
  assert.equal(data.slipChecks.counts.pending, 2);
  assert.equal(data.slipChecks.counts.error, 1);
  assert.equal(data.slipChecks.stuckPending.length, 1);
  assert.equal(data.slipChecks.stuckPending[0].slipKey, 'k-stuck');
  assert.equal(data.slipChecks.errors.length, 1);
  assert.equal(data.slipChecks.errors[0].slipKey, 'k-err');

  assert.equal(data.bills.activeOpen, 2);
  assert.equal(data.bills.cancelledOpen, 1);
  assert.equal(data.bills.staleOpenCount, 1);
  assert.equal(data.bills.staleOpen[0].id, 'bill-stale');
  assert.equal(data.bills.staleOpen[0].unpaidCount, 1);

  assert.deepEqual(data.config.secrets, { adminKey: true, lineSecret: true, lineToken: true });
  assert.deepEqual(data.config.bindings, { db: true, slipsDb: true, ai: true });
  assert.equal(data.config.lineGroups.find(g => g.club === 'sena')?.linked, true);
  assert.equal(data.config.lineGroups.find(g => g.club === '88')?.linked, false);
});

test('POST dismiss-slip-check deletes stuck pending/error rows but leaves done rows intact', async () => {
  const env = makeEnv();
  const ins = env.DB.db.prepare(
    'INSERT INTO slip_checks (slip_key, club, bill_id, payer_id, state, checked_at) VALUES (?, ?, ?, ?, ?, ?)',
  );
  ins.run('k-pending', '88', 'b1', 'p1', 'pending', Date.now() - 600000);
  ins.run('k-done', '88', 'b1', 'p2', 'done', Date.now());

  const r1 = await adminHealthRoute(
    req('POST', { action: 'dismiss-slip-check', slipKey: 'k-pending' }),
    env,
    true,
  );
  assert.equal(r1.status, 200);
  assert.equal((await r1.json()).deleted, 1);

  const r2 = await adminHealthRoute(
    req('POST', { action: 'dismiss-slip-check', slipKey: 'k-done' }),
    env,
    true,
  );
  assert.equal(r2.status, 200);
  assert.equal((await r2.json()).deleted, 0);

  const remaining = env.DB.db.prepare('SELECT slip_key FROM slip_checks').all();
  assert.deepEqual(
    remaining.map(r => r.slip_key),
    ['k-done'],
  );
});

test('POST recheck-slip re-runs AI on stored slip blob and handles missing slip cleanly', async () => {
  const env = makeEnv();
  const now = Date.parse('2026-12-20T12:00:00Z');
  env.DB.db
    .prepare(
      'INSERT INTO bills (id, club, session_date, revision, payload, closed_at) VALUES (?, ?, ?, 1, ?, NULL)',
    )
    .run(
      'b1',
      '88',
      '2026-12-20',
      JSON.stringify({
        payers: [{ id: 'p1', name: 'Nut', amount: 25000, status: 'paid', submittedAt: now }],
      }),
    );
  env.DB.db
    .prepare(
      'INSERT INTO slip_checks (slip_key, club, bill_id, payer_id, state, checked_at) VALUES (?, ?, ?, ?, ?, ?)',
    )
    .run('b1/p1/s1', '88', 'b1', 'p1', 'pending', now - 600000);

  // Missing blob returns 404 with Thai guidance
  const missing = await adminHealthRoute(
    req('POST', { action: 'recheck-slip', slipKey: 'b1/p1/s1' }),
    env,
    true,
    now,
  );
  assert.equal(missing.status, 404);

  // Insert slip blob and recheck
  env.SLIPS_DB.db
    .prepare(
      'INSERT INTO bill_slips (key, bill_id, content_type, bytes, body) VALUES (?, ?, ?, ?, ?)',
    )
    .run('b1/p1/s1', 'b1', 'image/jpeg', 4, new Uint8Array([0xff, 0xd8, 0xff, 0xd9]));

  const ok = await adminHealthRoute(
    req('POST', { action: 'recheck-slip', slipKey: 'b1/p1/s1' }),
    env,
    true,
    now,
  );
  assert.equal(ok.status, 200);
  const body = await ok.json();
  assert.equal(body.ok, true);
  assert.equal(body.state, 'done');

  const row = env.DB.db.prepare('SELECT state FROM slip_checks WHERE slip_key=?').get('b1/p1/s1');
  assert.equal(row.state, 'done');
});

test('POST prune-slips supports dryRun and actual prune', async () => {
  const env = makeEnv();
  const now = Date.parse('2026-12-20T12:00:00Z');
  const oldClosed = now - 40 * 86400000;
  env.DB.db
    .prepare(
      'INSERT INTO bills (id, club, session_date, revision, payload, closed_at) VALUES (?, ?, ?, 1, ?, ?)',
    )
    .run(
      'b-old',
      'sena',
      '2026-11-01',
      JSON.stringify({
        payers: [{ id: 'p1', name: 'A', amount: 25000, status: 'paid', slipKey: 'b-old/p1/s1' }],
      }),
      oldClosed,
    );
  env.SLIPS_DB.db
    .prepare(
      'INSERT INTO bill_slips (key, bill_id, content_type, bytes, body) VALUES (?, ?, ?, ?, ?)',
    )
    .run('b-old/p1/s1', 'b-old', 'image/jpeg', 123456, new Uint8Array([1, 2, 3]));

  const dry = await adminHealthRoute(
    req('POST', { action: 'prune-slips', dryRun: true }),
    env,
    true,
    now,
  );
  assert.equal(dry.status, 200);
  const dryData = await dry.json();
  assert.equal(dryData.result.slips, 1);
  assert.equal(dryData.storage.slipCount, 1);

  const real = await adminHealthRoute(
    req('POST', { action: 'prune-slips', dryRun: false }),
    env,
    true,
    now,
  );
  assert.equal(real.status, 200);
  const realData = await real.json();
  assert.equal(realData.result.slips, 1);
  assert.equal(realData.storage.slipCount, 0);
});
