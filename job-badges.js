// Job badges: nightly attendance counts and each player's chosen job line.
// Both tables live outside the booking document, so writing them never bumps
// the booking revision (a job change must not make someone else's booking 409).
import './public/job-rules.js';
import './public/engine.js';
import { cupHistoryTable, cupMedals, identityFrom, legacyNames } from './leaderboard.js';
import { SQL, badgeCacheTriggersFor } from './schema.js';
import { logError } from './log.js';

// A night that has a Cup counts as this many plays toward the badge level (normal night = 1).
export const CUP_DAY_PLAYS = 3;
// Only Cup nights on or after this date get the bonus; earlier ones are never recounted.
export const CUP_DAY_SINCE = '2026-11-17';

export async function prepareJobTables(db) {
  await db.prepare(SQL.attendance).run();
  await db.prepare(SQL.playerJobs).run();
  await db.prepare(SQL.playerJobGrants).run();
}

async function prepareBadgeCache(db, club) {
  await prepareJobTables(db);
  await db.prepare(SQL.cupNameIds).run();
  const table = await cupHistoryTable(db, club);
  await db.prepare(SQL.badgeCache).run();
  for (const sql of badgeCacheTriggersFor(club)) await db.prepare(sql).run();
  return table;
}

// Count confirmed roster players (not guests, not waitlist) of every session
// that already happened. Idempotent, so reruns and missed nights are safe.
// `since` (YYYY-MM-DD, optional) is the go-live date: older sessions are never counted,
// so clearing the attendance table once does not let the nightly job refill it.
export async function recordAttendance(db, club, doc, players, today, since = '') {
  await prepareJobTables(db);
  const roster = new Set(players.map(p => p.id));
  const rows = [];
  for (const s of doc.sessions) {
    if (s.skipped || !(s.date < today) || s.date < since) continue;
    for (const r of s.registrations.slice(0, s.capacity))
      if (!r.guest && roster.has(r.playerId)) rows.push([club, s.date, r.playerId]);
  }
  // Workers cap D1 queries per invocation, so insert in multi-row chunks
  // (30 rows × 3 values stays under D1's 100 bound-parameter limit).
  let added = 0;
  for (let i = 0; i < rows.length; i += 30) {
    const chunk = rows.slice(i, i + 30);
    // RETURNING 1 counts only inserted attendance rows (D1 meta.changes also counts triggers).
    const result = await db
      .prepare(
        'INSERT OR IGNORE INTO attendance (club, session_date, player_id) VALUES ' +
          chunk.map(() => '(?,?,?)').join(',') +
          ' RETURNING 1',
      )
      .bind(...chunk.flat())
      .all();
    added += result.results.length;
  }
  return added;
}

// The rows behind the badges. Read from D1 cache when warm, and recomputed on miss
// (triggers invalidate payload whenever attendance, jobs, grants, cups, or legacy ids change).
export async function readBadgeSource(db, club) {
  const table = await prepareBadgeCache(db, club);
  const cached = await db
    .prepare('SELECT version, payload FROM badge_cache WHERE club=?')
    .bind(club)
    .first();
  if (cached?.payload) {
    try {
      const parsed = JSON.parse(cached.payload);
      return {
        plays: parsed.plays || [],
        jobs: parsed.jobs || [],
        grants: parsed.grants || [],
        cups: parsed.cups || [],
        legacy: new Map(parsed.legacy || []),
      };
    } catch (error) {
      logError('badge-cache:parse', error, { club });
    }
  }
  const legacy = await legacyNames(db, club);
  const current = await db
    .prepare('SELECT version FROM badge_cache WHERE club=?')
    .bind(club)
    .first();
  const [plays, jobs, grants, cups] = await Promise.all([
    db.prepare('SELECT player_id, session_date FROM attendance WHERE club=?').bind(club).all(),
    db.prepare('SELECT player_id, line FROM player_jobs WHERE club=?').bind(club).all(),
    db
      .prepare('SELECT player_id, line, granted_at FROM player_job_grants WHERE club=?')
      .bind(club)
      .all(),
    db.prepare(`SELECT sequence, payload FROM ${table}`).all(),
  ]);
  const cupList = cups.results.map(r => ({ sequence: r.sequence, cup: JSON.parse(r.payload) }));
  // Weighted at read time, so a Cup recorded after the nightly job still counts retroactively.
  const cupDates = new Set(cupList.map(r => r.cup?.date).filter(d => d >= CUP_DAY_SINCE));
  const totals = new Map();
  for (const r of plays.results)
    totals.set(
      r.player_id,
      (totals.get(r.player_id) || 0) + (cupDates.has(r.session_date) ? CUP_DAY_PLAYS : 1),
    );
  const source = {
    plays: [...totals].map(([player_id, n]) => ({ player_id, n })),
    jobs: jobs.results,
    grants: grants.results,
    cups: cupList,
    legacy,
  };
  const now = new Date().toISOString();
  const serialized = JSON.stringify({
    plays: source.plays,
    jobs: source.jobs,
    grants: source.grants,
    cups: source.cups,
    legacy: [...legacy],
  });
  try {
    if (!current) {
      await db
        .prepare(
          'INSERT OR IGNORE INTO badge_cache (club, version, payload, updated_at) VALUES (?, 0, ?, ?)',
        )
        .bind(club, serialized, now)
        .run();
    } else {
      await db
        .prepare(
          'UPDATE badge_cache SET payload=?, updated_at=? WHERE club=? AND version=? AND payload IS NULL',
        )
        .bind(serialized, now, club, current.version)
        .run();
    }
  } catch (error) {
    logError('badge-cache:write', error, { club });
  }
  return source;
}

// Same pick as leaderboard.js latestCup (newest date, then newest sequence),
// taken from rows already read so the booking route skips a second query.
export function latestCupOf(source) {
  let best = null;
  for (const row of source.cups) {
    const date = typeof row.cup?.date === 'string' ? row.cup.date : '';
    if (!best || date > best.date || (date === best.date && row.sequence > best.sequence))
      best = { date, sequence: row.sequence, cup: row.cup };
  }
  return best ? best.cup : null;
}

// Everything the booking card needs to draw each roster player's badge. Titles and the
// latest-champion flag follow the player's roster id, so a renamed player keeps them.
// `latestAwards` is cupMedals() of the latest cup (keys 'id:<player id>').
export function badgesFrom(source, club, players, latestAwards = new Map()) {
  const playCount = new Map(source.plays.map(r => [r.player_id, r.n]));
  const chosen = new Map(source.jobs.map(r => [r.player_id, r.line]));
  const ident = identityFrom(players, club, source.legacy ?? new Map());
  const titles = new Map();
  for (const { cup } of source.cups)
    for (const [slot, award] of cupMedals(cup, ident))
      if (award === '🥇') titles.set(slot, (titles.get(slot) || 0) + 1);
  const { LINES, isExclusive, defaultLine } = globalThis.SenaJobRules;
  // Exclusive lines held per player: { [line]: granted_at }.
  const held = new Map();
  for (const g of source.grants ?? [])
    if (isExclusive(g.line))
      held.set(g.player_id, { ...held.get(g.player_id), [g.line]: g.granted_at });
  return new Map(
    players.map(p => {
      const line = chosen.get(p.id);
      const grants = held.get(p.id);
      // An exclusive line counts only while its grant exists, so revoking needs no other write.
      const usable = LINES.includes(line) && (!isExclusive(line) || Boolean(grants?.[line]));
      return [
        p.id,
        {
          plays: playCount.get(p.id) || 0,
          line: usable ? line : defaultLine(p.id),
          chosen: usable,
          titles: titles.get('id:' + p.id) || 0,
          latestChamp: latestAwards.get('id:' + p.id) === '🥇',
          ...(grants ? { grants } : {}),
        },
      ];
    }),
  );
}

export async function badgeData(db, club, players, latestAwards = new Map()) {
  return badgesFrom(await readBadgeSource(db, club), club, players, latestAwards);
}

export async function setJobLine(db, club, playerId, line) {
  await prepareJobTables(db);
  await db
    .prepare(
      'INSERT INTO player_jobs (club, player_id, line, updated_at) VALUES (?,?,?,?) ON CONFLICT (club, player_id) DO UPDATE SET line=excluded.line, updated_at=excluded.updated_at',
    )
    .bind(club, playerId, line, new Date().toISOString())
    .run();
}

export async function hasJobGrant(db, club, playerId, line) {
  await prepareJobTables(db);
  return Boolean(
    await db
      .prepare('SELECT 1 FROM player_job_grants WHERE club=? AND player_id=? AND line=?')
      .bind(club, playerId, line)
      .first(),
  );
}

// Grant wears the line at once; revoke only drops the grant (badgesFrom then falls back).
export async function setJobGrant(db, club, playerId, line, granted, by = '') {
  await prepareJobTables(db);
  if (!granted) {
    await db
      .prepare('DELETE FROM player_job_grants WHERE club=? AND player_id=? AND line=?')
      .bind(club, playerId, line)
      .run();
    return;
  }
  await db
    .prepare(
      'INSERT OR IGNORE INTO player_job_grants (club, player_id, line, granted_at, granted_by) VALUES (?,?,?,?,?)',
    )
    .bind(club, playerId, line, new Date().toISOString(), by || null)
    .run();
  await setJobLine(db, club, playerId, line);
}
