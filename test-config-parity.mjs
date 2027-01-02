// Phase 1: Config & holiday parity checks between production and env.staging in wrangler.jsonc.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { HOLIDAY_YEARS } from './booking-holidays.js';
import { holidayHealth } from './admin-health.js';

// Strip // and /* */ comments outside JSON strings so wrangler.jsonc parses cleanly.
function parseJsonc(text) {
  let out = '';
  let inStr = false;
  let escape = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];
    if (inStr) {
      out += ch;
      if (escape) escape = false;
      else if (ch === '\\') escape = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') {
      inStr = true;
      out += ch;
      continue;
    }
    if (ch === '/' && next === '/') {
      while (i < text.length && text[i] !== '\n') i++;
      out += '\n';
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i++;
      i++;
      continue;
    }
    out += ch;
  }
  return JSON.parse(out);
}

const wrangler = parseJsonc(readFileSync(new URL('./wrangler.jsonc', import.meta.url), 'utf8'));
const staging = wrangler.env?.staging;

test('wrangler.jsonc has env.staging with matching bindings and isolated D1 databases', () => {
  assert.ok(staging, 'env.staging must exist in wrangler.jsonc');
  assert.notEqual(staging.name, wrangler.name, 'staging worker name must differ from prod');

  // D1 bindings match by binding name, and every database_id is distinct from prod.
  const prodD1 = (wrangler.d1_databases || []).map(d => d.binding).sort();
  const stagingD1 = (staging.d1_databases || []).map(d => d.binding).sort();
  assert.deepEqual(stagingD1, prodD1, 'staging D1 binding names must match prod');

  const prodIds = new Set((wrangler.d1_databases || []).map(d => d.database_id));
  for (const db of staging.d1_databases || []) {
    assert.ok(
      !prodIds.has(db.database_id),
      `staging D1 ${db.binding} must not share database_id with prod`,
    );
  }

  // AI binding and cron triggers must match.
  assert.deepEqual(staging.ai, wrangler.ai, 'staging AI binding must match prod');
  assert.deepEqual(staging.triggers, wrangler.triggers, 'staging cron triggers must match prod');
});

test('wrangler.jsonc vars stay in sync between prod and env.staging', () => {
  // Vars intentionally present only in staging (prod uses default URL in code and never enables test auth).
  const stagingOnlyVars = new Set(['LINE_BOOKING_URL', 'STAGING_TEST_AUTH_ENABLED']);
  // Vars intentionally allowed to have different values between prod and staging.
  const intentionallyDifferent = new Set([
    'LINE_LIFF_ID',
    'ATTENDANCE_START',
    'SLIP_STORAGE_MB',
    'LINE_BOOKING_URL',
    'STAGING_TEST_AUTH_ENABLED',
  ]);

  assert.equal(
    wrangler.vars?.STAGING_TEST_AUTH_ENABLED,
    undefined,
    'STAGING_TEST_AUTH_ENABLED must never be set in production',
  );
  assert.equal(
    staging.vars?.STAGING_TEST_AUTH_ENABLED,
    'true',
    'env.staging should enable STAGING_TEST_AUTH_ENABLED',
  );

  const prodKeys = Object.keys(wrangler.vars || {}).sort();
  const stagingKeys = Object.keys(staging.vars || {})
    .filter(k => !stagingOnlyVars.has(k))
    .sort();
  assert.deepEqual(
    stagingKeys,
    prodKeys,
    'every prod var must also be declared in env.staging (env.staging does not inherit top-level vars)',
  );

  assert.notEqual(
    staging.vars.LINE_LIFF_ID,
    wrangler.vars.LINE_LIFF_ID,
    'staging must use its own LINE_LIFF_ID',
  );

  for (const key of prodKeys) {
    if (intentionallyDifferent.has(key)) continue;
    assert.equal(
      staging.vars[key],
      wrangler.vars[key],
      `var ${key} should match between prod and env.staging`,
    );
  }
});

test('HOLIDAY_YEARS is valid and covers the current year without being near expiry', () => {
  assert.ok(Array.isArray(HOLIDAY_YEARS) && HOLIDAY_YEARS.length > 0);
  for (let i = 1; i < HOLIDAY_YEARS.length; i++) {
    assert.ok(HOLIDAY_YEARS[i] === HOLIDAY_YEARS[i - 1] + 1, 'HOLIDAY_YEARS must be consecutive');
  }
  const health = holidayHealth(Date.now(), HOLIDAY_YEARS);
  assert.equal(
    health.status,
    'ok',
    `HOLIDAY_YEARS (${HOLIDAY_YEARS.join(', ')}) is expiring or expired (${health.daysRemaining} days left) — add next year holidays to booking-holidays.js`,
  );
});
