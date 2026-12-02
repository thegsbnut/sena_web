import { clubOf, DEFAULT_CLUB } from './clubs.js';
import { prepareBackups } from './backups.js';
import { cupHistoryTable, loadIdentity, slotId } from './leaderboard.js';
import { SQL } from './schema.js';

// Approach B: direct LV1 + LV2 sum compared via logistic expected win.
// Tuned for club LV steps of 0.5 (D=+0.5 => ~61%, D=+1.0 => ~72%).
export const LV_SUGGEST_CONFIG = {
  scale: 2.5,
  step: 0.5,
  minGames: 8,
  overThreshold: 0.14,
  minLv: 0.5,
  maxLv: 100,
  historyLimit: 50,
};

const roundHalf = value => Math.round(value * 2) / 2;
const round2 = value => Math.round(value * 100) / 100;
const round1 = value => Math.round(value * 10) / 10;

function medianLv(players) {
  const lvs = (players || [])
    .map(p => p?.lv)
    .filter(v => Number.isFinite(v))
    .sort((a, b) => a - b);
  if (!lvs.length) return 7;
  const mid = Math.floor(lvs.length / 2);
  return lvs.length % 2 ? lvs[mid] : (lvs[mid - 1] + lvs[mid]) / 2;
}

function cupMatchesWithIds(cup, ident) {
  if (!cup || !Array.isArray(cup.teams) || !Array.isArray(cup.matches)) return [];
  const isTeam = cup.mode === 'team';
  const out = [];
  for (const m of cup.matches) {
    if (
      !m ||
      !Number.isInteger(m.sa) ||
      !Number.isInteger(m.sb) ||
      m.sa < 0 ||
      m.sb < 0 ||
      m.sa === m.sb
    )
      continue;
    let aSlots, bSlots;
    if (isTeam) {
      if (!Array.isArray(m.a) || !Array.isArray(m.b) || m.a.length !== 2 || m.b.length !== 2)
        continue;
      if (!cup.teams[0] || !cup.teams[1]) continue;
      aSlots = m.a.map(k => ({ t: 0, k }));
      bSlots = m.b.map(k => ({ t: 1, k }));
    } else {
      if (
        !Number.isInteger(m.a) ||
        !Number.isInteger(m.b) ||
        m.a === m.b ||
        !cup.teams[m.a] ||
        !cup.teams[m.b] ||
        cup.teams[m.a].length !== 2 ||
        cup.teams[m.b].length !== 2
      )
        continue;
      aSlots = [
        { t: m.a, k: 0 },
        { t: m.a, k: 1 },
      ];
      bSlots = [
        { t: m.b, k: 0 },
        { t: m.b, k: 1 },
      ];
    }
    const aIds = aSlots.map(({ t, k }) => slotId(ident, cup, t, k));
    const bIds = bSlots.map(({ t, k }) => slotId(ident, cup, t, k));
    out.push({ aIds, bIds, sa: m.sa, sb: m.sb });
  }
  return out;
}

/**
 * Pure calculation for LV adjustment suggestions (Approach B: direct LV1 + LV2).
 * Only evaluates cups with sequence > checkpoint.afterSequence for each player.
 */
export function calculateLvSuggestions(
  cups,
  players,
  ident,
  checkpoints = {},
  { now = new Date().toISOString(), triggerCupTitle = null, config = LV_SUGGEST_CONFIG } = {},
) {
  const rosterById = new Map();
  for (const p of players || []) {
    if (p && typeof p.id === 'string' && Number.isFinite(p.lv)) rosterById.set(p.id, p);
  }
  if (!rosterById.size) return [];

  const fallbackLv = medianLv(players);
  const lvOf = id => (id && rosterById.has(id) ? rosterById.get(id).lv : fallbackLv);
  const orderedCups = [...(cups || [])].sort((a, b) => (a.sequence || 0) - (b.sequence || 0));

  const totals = new Map();
  const statOf = id => {
    if (!totals.has(id)) totals.set(id, { played: 0, wins: 0, expected: 0, pf: 0, pa: 0 });
    return totals.get(id);
  };

  for (const cup of orderedCups) {
    const seq = cup.sequence || 0;
    for (const m of cupMatchesWithIds(cup, ident)) {
      const lvA = lvOf(m.aIds[0]) + lvOf(m.aIds[1]);
      const lvB = lvOf(m.bIds[0]) + lvOf(m.bIds[1]);
      const expA = 1 / (1 + Math.pow(10, -(lvA - lvB) / config.scale));
      const expB = 1 - expA;
      const winA = m.sa > m.sb ? 1 : 0;
      const winB = 1 - winA;

      for (const [ids, win, exp, pf, pa] of [
        [m.aIds, winA, expA, m.sa, m.sb],
        [m.bIds, winB, expB, m.sb, m.sa],
      ]) {
        for (const id of ids) {
          if (!id || !rosterById.has(id)) continue;
          const cp = checkpoints[id];
          if (cp && Number.isInteger(cp.afterSequence) && seq <= cp.afterSequence) continue;
          const s = statOf(id);
          s.played++;
          s.wins += win;
          s.expected += exp;
          s.pf += pf;
          s.pa += pa;
        }
      }
    }
  }

  const suggestions = [];
  for (const [playerId, s] of totals) {
    if (s.played < config.minGames) continue;
    const player = rosterById.get(playerId);
    const over = s.wins - s.expected;
    const overRate = over / s.played;
    const avgDiff = (s.pf - s.pa) / s.played;

    let delta = 0;
    if (overRate >= config.overThreshold && avgDiff > 0) delta = config.step;
    else if (overRate <= -config.overThreshold && avgDiff < 0) delta = -config.step;
    else continue;

    const suggestedLv = Math.min(
      config.maxLv,
      Math.max(config.minLv, roundHalf(player.lv + delta)),
    );
    if (suggestedLv === player.lv) continue;

    suggestions.push({
      playerId,
      name: player.name,
      currentLv: player.lv,
      suggestedLv,
      delta: roundHalf(suggestedLv - player.lv),
      stats: {
        played: s.played,
        wins: s.wins,
        expected: round2(s.expected),
        over: round2(over),
        overPct: round1(overRate * 100),
        avgDiff: round2(avgDiff),
      },
      cupTitle: triggerCupTitle || null,
      createdAt: now,
    });
  }

  // Upgrades first (strongest over-performance first), then downgrades (strongest under-performance first).
  suggestions.sort((a, b) => {
    if (a.delta !== b.delta) return b.delta - a.delta;
    return a.delta > 0
      ? b.stats.overPct - a.stats.overPct || b.stats.avgDiff - a.stats.avgDiff
      : a.stats.overPct - b.stats.overPct || a.stats.avgDiff - b.stats.avgDiff;
  });
  return suggestions;
}

const emptyState = () => ({
  initialized: false,
  lastCup: null,
  lastComputedAt: null,
  maxSequence: 0,
  checkpoints: {},
  pending: [],
  history: [],
});

async function loadStateRow(db, club) {
  await db.prepare(SQL.lvSuggestions).run();
  const row = await db
    .prepare('SELECT revision,payload,updated_at FROM lv_suggestions WHERE club=?')
    .bind(club)
    .first();
  if (!row) return { revision: 0, state: emptyState(), updatedAt: null };
  return {
    revision: row.revision,
    state: { ...emptyState(), ...JSON.parse(row.payload) },
    updatedAt: row.updated_at,
  };
}

async function saveStateRow(db, club, revision, state, now) {
  const payload = JSON.stringify(state);
  return revision === 0
    ? db
        .prepare(
          'INSERT OR IGNORE INTO lv_suggestions (club,revision,payload,updated_at) VALUES (?,1,?,?) RETURNING revision',
        )
        .bind(club, payload, now)
        .first()
    : db
        .prepare(
          'UPDATE lv_suggestions SET payload=?,revision=revision+1,updated_at=? WHERE club=? AND revision=? RETURNING revision',
        )
        .bind(payload, now, club, revision)
        .first();
}

async function loadClubRoster(db, club) {
  try {
    const row = await db
      .prepare(`SELECT revision,payload FROM ${clubOf(club).stateTable} WHERE id=1`)
      .first();
    if (!row) return { revision: 0, state: null, players: [] };
    const parsed = JSON.parse(row.payload);
    return { revision: row.revision, state: parsed, players: parsed.players || [] };
  } catch {
    return { revision: 0, state: null, players: [] };
  }
}

async function loadClubCups(db, club) {
  const table = await cupHistoryTable(db, club);
  const rows = await db
    .prepare(`SELECT id,revision,sequence,payload FROM ${table} ORDER BY sequence`)
    .all();
  return rows.results.map(r => ({
    ...JSON.parse(r.payload),
    id: r.id,
    revision: r.revision,
    sequence: r.sequence,
  }));
}

/**
 * Recompute pending LV suggestions for a club (called on initial scan and after every Cup finishes).
 */
export async function recomputeLvSuggestions(db, club = DEFAULT_CLUB, triggerCup = null) {
  const now = new Date().toISOString();
  const [current, roster, cups, ident] = await Promise.all([
    loadStateRow(db, club),
    loadClubRoster(db, club),
    loadClubCups(db, club),
    loadIdentity(db, club),
  ]);
  const maxSequence = cups.reduce((max, c) => Math.max(max, c.sequence || 0), 0);
  const latest = cups.length ? cups[cups.length - 1] : null;
  const lastCup = triggerCup
    ? {
        id: triggerCup.id || latest?.id || null,
        title: triggerCup.title || latest?.title || null,
        date: triggerCup.date || latest?.date || null,
        sequence: maxSequence,
      }
    : latest
      ? { id: latest.id, title: latest.title, date: latest.date, sequence: latest.sequence }
      : current.state.lastCup;

  const pending = calculateLvSuggestions(cups, roster.players, ident, current.state.checkpoints, {
    now,
    triggerCupTitle: lastCup?.title || null,
  });

  const nextState = {
    ...current.state,
    initialized: true,
    lastCup,
    lastComputedAt: now,
    maxSequence,
    pending,
  };

  // Upsert (retry once if concurrent init raced)
  let written = await saveStateRow(db, club, current.revision, nextState, now);
  if (!written) {
    const fresh = await loadStateRow(db, club);
    const merged = {
      ...fresh.state,
      initialized: true,
      lastCup,
      lastComputedAt: now,
      maxSequence,
      pending: calculateLvSuggestions(cups, roster.players, ident, fresh.state.checkpoints, {
        now,
        triggerCupTitle: lastCup?.title || null,
      }),
    };
    written = await saveStateRow(db, club, fresh.revision, merged, now);
    return { state: merged, revision: written?.revision ?? fresh.revision };
  }
  return { state: nextState, revision: written.revision };
}

function syncPendingWithRoster(pending, players) {
  const byId = new Map((players || []).map(p => [p.id, p]));
  const synced = [];
  for (const item of pending || []) {
    const p = byId.get(item.playerId);
    if (!p || !Number.isFinite(p.lv)) continue;
    // Drop if admin already manually adjusted LV to or past the suggested level.
    if (item.delta > 0 && p.lv >= item.suggestedLv) continue;
    if (item.delta < 0 && p.lv <= item.suggestedLv) continue;
    synced.push({
      ...item,
      name: p.name,
      currentLv: p.lv,
      delta: roundHalf(item.suggestedLv - p.lv),
    });
  }
  return synced;
}

export async function lvSuggestionsRoute(req, env, isAdmin, club = DEFAULT_CLUB) {
  const reply = (value, status = 200) =>
    Response.json(value, { status, headers: { 'Cache-Control': 'no-store' } });
  if (!isAdmin) return reply({ error: 'กรุณาเข้าสู่ระบบผู้จัด' }, 401);
  if (!env.DB) return reply({ error: 'ยังไม่ได้ตั้งค่าฐานข้อมูล' }, 503);

  if (req.method === 'GET') {
    const row = await loadStateRow(env.DB, club);
    if (!row.state.initialized) {
      const computed = await recomputeLvSuggestions(env.DB, club);
      return reply({ ...computed.state, revision: computed.revision });
    }
    const roster = await loadClubRoster(env.DB, club);
    const synced = syncPendingWithRoster(row.state.pending, roster.players);
    return reply({ ...row.state, pending: synced, revision: row.revision });
  }

  if (req.method !== 'POST') return reply({ error: 'Method not allowed' }, 405);

  let input;
  try {
    const text = await req.text();
    if (text.length > 10000) throw Error('ข้อมูลใหญ่เกินไป');
    input = JSON.parse(text);
  } catch {
    return reply({ error: 'ข้อมูลไม่ถูกต้อง' }, 400);
  }

  if (input.action === 'recompute') {
    const computed = await recomputeLvSuggestions(env.DB, club);
    return reply({ ok: true, state: computed.state, revision: computed.revision });
  }

  if (!['approve', 'reject'].includes(input.action))
    return reply({ error: 'คำสั่งไม่ถูกต้อง' }, 400);
  if (
    typeof input.playerId !== 'string' ||
    !input.playerId ||
    !Number.isInteger(input.revision) ||
    input.revision < 1
  )
    return reply({ error: 'ข้อมูลไม่ถูกต้อง' }, 400);

  const current = await loadStateRow(env.DB, club);
  if (current.revision !== input.revision)
    return reply({ error: 'รายการมีการเปลี่ยนแปลงแล้ว กรุณาโหลดใหม่' }, 409);

  const idx = current.state.pending.findIndex(item => item.playerId === input.playerId);
  if (idx === -1) return reply({ error: 'ไม่พบคำแนะนำนี้ (อาจถูกจัดการไปแล้ว)' }, 404);
  const item = current.state.pending[idx];
  const now = new Date().toISOString();

  let clubRevision = null;
  let updatedPlayer = null;
  let appliedFromLv = item.currentLv;
  let appliedToLv = item.suggestedLv;

  if (input.action === 'approve') {
    const roster = await loadClubRoster(env.DB, club);
    if (!roster.state) return reply({ error: 'ยังไม่มีข้อมูลรายชื่อของก๊วนนี้' }, 404);
    const pIdx = roster.state.players.findIndex(p => p.id === item.playerId);
    if (pIdx === -1) return reply({ error: 'ไม่พบผู้เล่นในรายชื่อ' }, 404);

    const player = roster.state.players[pIdx];
    if (player.lv !== item.currentLv)
      return reply({ error: 'LV ของผู้เล่นนี้ถูกเปลี่ยนไปแล้ว กรุณาโหลดรายการใหม่' }, 409);
    appliedFromLv = player.lv;
    appliedToLv = Math.min(
      LV_SUGGEST_CONFIG.maxLv,
      Math.max(LV_SUGGEST_CONFIG.minLv, roundHalf(player.lv + item.delta)),
    );
    const nextClubState = {
      ...roster.state,
      players: roster.state.players.map((p, i) => (i === pIdx ? { ...p, lv: appliedToLv } : p)),
    };
    await prepareBackups(env.DB, club);
    const stateTable = clubOf(club).stateTable;
    const clubWrite = await env.DB.prepare(
      `UPDATE ${stateTable} SET payload=?,revision=revision+1,updated_at=? WHERE id=1 AND revision=? RETURNING revision`,
    )
      .bind(JSON.stringify(nextClubState), now, roster.revision)
      .first();
    if (!clubWrite)
      return reply(
        { error: 'รายชื่อถูกแก้ไขจากอีกเครื่อง กรุณาโหลดข้อมูลกลางใหม่แล้วลองอีกครั้ง' },
        409,
      );
    clubRevision = clubWrite.revision;
    updatedPlayer = { id: player.id, name: player.name, lv: appliedToLv };
  }

  const nextPending = current.state.pending.filter((_, i) => i !== idx);
  const afterSequence = current.state.maxSequence || 0;
  const nextCheckpoints = {
    ...current.state.checkpoints,
    [item.playerId]: {
      afterSequence,
      action: input.action === 'approve' ? 'approved' : 'rejected',
      at: now,
    },
  };
  const entry = {
    playerId: item.playerId,
    name: updatedPlayer?.name || item.name,
    fromLv: appliedFromLv,
    toLv: input.action === 'approve' ? appliedToLv : appliedFromLv,
    suggestedLv: item.suggestedLv,
    delta: item.delta,
    decision: input.action === 'approve' ? 'approved' : 'rejected',
    stats: item.stats,
    cupTitle: item.cupTitle || current.state.lastCup?.title || null,
    decidedAt: now,
  };
  const nextHistory = [entry, ...(current.state.history || [])].slice(
    0,
    LV_SUGGEST_CONFIG.historyLimit,
  );
  const nextState = {
    ...current.state,
    pending: nextPending,
    checkpoints: nextCheckpoints,
    history: nextHistory,
  };
  const written = await saveStateRow(env.DB, club, current.revision, nextState, now);
  if (!written) return reply({ error: 'รายการมีการเปลี่ยนแปลงแล้ว กรุณาโหลดใหม่' }, 409);

  return reply({
    ok: true,
    state: nextState,
    revision: written.revision,
    ...(clubRevision !== null ? { clubRevision, updatedPlayer } : {}),
  });
}
