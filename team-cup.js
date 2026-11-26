// Team Cup (two teams, blind draft of pair order): /api/teamcup.
// One row per club in `team_cups`, kept apart from club_state because guestState()
// hands state.cup to anyone; this route filters what each viewer may see.
// Spec: docs/superpowers/specs/2026-11-26-team-cup-design.md
import './public/team-cup-rules.js';
import { clubOf, DEFAULT_CLUB } from './clubs.js';
import { createNotice, noticeClub } from './line-notices.js';
import { logError } from './log.js';
import { SQL } from './schema.js';

const R = globalThis.SenaTeamCup;
const reply = (value, status = 200) =>
  Response.json(value, { status, headers: { 'Cache-Control': 'no-store' } });
class InputError extends Error {}
const fail = message => {
  throw new InputError(message);
};

async function rosterOf(db, club) {
  try {
    const row = await db
      .prepare(`SELECT payload FROM ${clubOf(club).stateTable} WHERE id=1`)
      .first();
    return row ? JSON.parse(row.payload).players : [];
  } catch {
    return [];
  }
}
export async function loadTeamCup(db, club) {
  await db.prepare(SQL.teamCups).run();
  const row = await db
    .prepare('SELECT revision,payload FROM team_cups WHERE club=?')
    .bind(club)
    .first();
  return row ? { revision: row.revision, doc: JSON.parse(row.payload) } : null;
}
// True when `id` is the club's current Team Cup and it was set up as a test (🧪):
// the leaderboard refuses to save it.
export async function isTestTeamCup(db, club, id) {
  const current = await loadTeamCup(db, club);
  return !!(current && current.doc.id === id && current.doc.test);
}
// What anyone may see (Badbot cards): the guest view with today's roster names.
export async function publicTeamCup(db, club) {
  const current = await loadTeamCup(db, club);
  if (!current) return null;
  return { doc: current.doc, view: teamCupView(current.doc, await rosterOf(db, club)) };
}
async function save(db, club, revision, doc) {
  const payload = JSON.stringify(doc),
    now = Date.now();
  const row =
    revision === 0
      ? await db
          .prepare(
            'INSERT OR IGNORE INTO team_cups (club,revision,payload,updated_at) VALUES (?,1,?,?) RETURNING revision',
          )
          .bind(club, payload, now)
          .first()
      : await db
          .prepare(
            'UPDATE team_cups SET payload=?,revision=revision+1,updated_at=? WHERE club=? AND revision=? RETURNING revision',
          )
          .bind(payload, now, club, revision)
          .first();
  return row ? row.revision : null;
}

// Which side (0 = A, 1 = B) the signed-in LINE member leads, or null.
export function leaderSide(doc, member) {
  const id = member?.link?.status === 'approved' ? member.link.player_id : null;
  if (!doc || !id) return null;
  const side = doc.leaders.indexOf(id);
  return side < 0 ? null : side;
}

// What one viewer may see. Before the reveal: a draft order and a leader-chosen Final
// pair only go to that team's leader; the organizer and that leader see who may play
// the Final (and a pair the level rule fixes by itself); levels only to the organizer.
// After the reveal everything but levels is public.
export function teamCupView(doc, players, { admin = false, side = null } = {}) {
  const byId = new Map(players.map(p => [p.id, p]));
  const name = id => byId.get(id)?.name || doc.names?.[id] || '?';
  const revealed = doc.status === 'revealed';
  const view = {
    id: doc.id,
    status: doc.status,
    teams: doc.teams.map(team => team.map(id => ({ id, name: name(id) }))),
    leaders: doc.leaders,
    submitted: (doc.drafts || [null, null]).map(d => !!d),
    role: admin ? 'admin' : side !== null ? 'leader' : 'guest',
    side,
    test: !!doc.test,
  };
  if (admin) view.lv = doc.lv;
  if (revealed) {
    view.finals = doc.finals;
    view.matches = doc.matches;
    return view;
  }
  const options = s => R.finalOptions(doc.teams[s].map(id => doc.lv[id]));
  if (admin) {
    view.finals = doc.finals;
    view.finalOptions = [0, 1].map(options);
  } else if (side !== null) {
    view.finals = doc.finals.map((f, s) => (s === side ? f : null));
    view.finalOptions = [0, 1].map(s => (s === side ? options(s) : null));
  }
  if (side !== null && doc.drafts?.[side]) {
    view.myOrder = doc.drafts[side].order;
    view.myFinal = doc.drafts[side].final;
  }
  return view;
}

function cleanSetup(input, players) {
  const byId = new Map(players.map(p => [p.id, p]));
  const teams = input.teams;
  if (
    !Array.isArray(teams) ||
    teams.length !== 2 ||
    !teams.every(t => Array.isArray(t) && t.every(id => typeof id === 'string'))
  )
    fail('ต้องมี 2 ทีม');
  if (teams[0].length !== teams[1].length || !R.SIZES.includes(teams[0].length))
    fail('ต้องมีทีมละ 5 หรือ 6 คนเท่ากัน (รวม 10 หรือ 12 คน)');
  const all = teams.flat();
  if (new Set(all).size !== all.length) fail('ผู้เล่นซ้ำกัน');
  if (!all.every(id => byId.has(id))) fail('มีชื่อที่ไม่อยู่ในรายชื่อก๊วน กรุณาโหลดใหม่');
  const leaders = input.leaders;
  if (
    !Array.isArray(leaders) ||
    leaders.length !== 2 ||
    !leaders.every((id, s) => teams[s].includes(id))
  )
    fail('เลือกหัวหน้าทีมละ 1 คนจากในทีม');
  const lv = Object.fromEntries(all.map(id => [id, Number(byId.get(id).lv) || 0]));
  return {
    teams: teams.map(t => [...t]),
    leaders: [...leaders],
    // The level rule fixes the pair by itself, or the leader picks it in the draft (null).
    finals: teams.map(t => R.autoFinal(t.map(id => lv[id]))),
    lv,
    names: Object.fromEntries(all.map(id => [id, byId.get(id).name])),
  };
}

async function notice(env, club, kind, text, payload) {
  try {
    return {
      text: text + ' #' + (await createNotice(env.DB, { club, kind, payload })),
      liffId: env.LINE_LIFF_ID || '',
    };
  } catch (error) {
    logError('teamcup:notice-code', error);
    return { text, liffId: env.LINE_LIFF_ID || '' };
  }
}
const cupLabel = club => 'TEAM CUP ' + noticeClub(club);

// Applies one action to the stored document. Returns { doc, notice? } or throws InputError.
export function applyAction(doc, input, { admin, side, players }) {
  const action = input.action;
  const needAdmin = () => admin || fail('สำหรับผู้จัดเท่านั้น');
  const needStatus = status =>
    doc?.status === status || fail('ขั้นตอนนี้ทำไม่ได้แล้ว กรุณาโหลดใหม่');
  if (action === 'setup') {
    needAdmin();
    if (doc && doc.status !== 'setup') fail('ดราฟเริ่มแล้ว กด “เริ่มดราฟใหม่” ก่อนแก้ทีม');
    return {
      doc: {
        id: doc?.id || crypto.randomUUID(),
        status: 'draft',
        ...cleanSetup(input, players),
        drafts: [null, null],
        ...(input.test === true ? { test: true } : {}),
      },
      notice: 'ready',
    };
  }
  if (action === 'draft') {
    needStatus('draft');
    const s = input.side;
    if (s !== 0 && s !== 1) fail('ข้อมูลไม่ถูกต้อง');
    const asLeader = side === s;
    if (!asLeader && !(admin && !doc.drafts[s]))
      fail(
        admin ? 'ทีมนี้ส่งแล้ว ผู้จัดกรอกแทนได้เฉพาะทีมที่ยังไม่ส่ง' : 'สำหรับหัวหน้าทีมเท่านั้น',
      );
    let final = doc.finals[s];
    if (!final) {
      final = Array.isArray(input.final) ? [...input.final].sort((a, b) => a - b) : null;
      if (
        !R.validFinal(
          doc.teams[s].map(id => doc.lv[id]),
          final || [],
        )
      )
        fail('เลือกคู่ Final จากคนที่มีสิทธิ์ให้ครบ');
    }
    if (!R.validOrder(doc.teams[s].length, final, input.order))
      fail('ต้องเรียงทุกคู่ (ยกเว้น Final) ครบ คู่ละครั้ง');
    const drafts = [...doc.drafts];
    drafts[s] = {
      order: input.order.map(p => [...p]),
      final,
      submittedAt: Date.now(),
      by: asLeader ? 'leader' : 'admin',
    };
    return { doc: { ...doc, drafts } };
  }
  if (action === 'redraft') {
    needAdmin();
    needStatus('draft');
    return { doc: { ...doc, status: 'setup', drafts: [null, null] } };
  }
  if (action === 'reveal') {
    needAdmin();
    needStatus('draft');
    if (!doc.drafts.every(Boolean)) fail('รอให้ทั้งสองทีมส่งลำดับก่อน');
    const finals = doc.drafts.map((d, s) => doc.finals[s] || d.final);
    return {
      doc: {
        ...doc,
        status: 'revealed',
        finals,
        matches: R.buildMatches(
          finals,
          doc.drafts.map(d => d.order),
        ),
      },
      notice: 'reveal',
    };
  }
  if (action === 'score') {
    needAdmin();
    needStatus('revealed');
    const k = input.match;
    if (!Number.isInteger(k) || !doc.matches[k]) fail('ข้อมูลไม่ถูกต้อง');
    const ok = v => v === '' || (Number.isInteger(v) && v >= 0 && v <= 999);
    if (!ok(input.sa) || !ok(input.sb)) fail('คะแนนต้องเป็นจำนวนเต็ม 0–999');
    const matches = doc.matches.map((m, i) => (i === k ? { ...m, sa: input.sa, sb: input.sb } : m));
    return { doc: { ...doc, matches } };
  }
  if (action === 'sub') {
    needAdmin();
    needStatus('revealed');
    const { match: k, team, slot, player } = input;
    const m = doc.matches[k];
    if (!Number.isInteger(k) || !m || !['a', 'b'].includes(team) || ![0, 1].includes(slot))
      fail('ข้อมูลไม่ถูกต้อง');
    if (m.sa !== '' || m.sb !== '') fail('match นี้มีผลแล้ว เปลี่ยนตัวไม่ได้');
    const s = team === 'a' ? 0 : 1,
      members = doc.teams[s];
    if (!Number.isInteger(player) || player < 0 || player >= members.length)
      fail('เลือกคนในทีมเดียวกัน');
    const out = m[team][slot];
    if (m[team].includes(player)) fail('คนนี้ลง match นี้อยู่แล้ว');
    const pair = [...m[team]];
    pair[slot] = player;
    if (m.final) {
      // The Final keeps the top-level rule among whoever is left (the one going out not counted).
      const left = members.map((_, i) => i).filter(i => i !== out);
      const levels = left.map(i => doc.lv[members[i]]);
      if (
        !R.validFinal(
          levels,
          pair.map(i => left.indexOf(i)),
        )
      )
        fail('Final ต้องเป็นคน LV สูงสุดที่เหลือในทีม');
    }
    const subs = { a: [false, false], b: [false, false], ...m.subs };
    subs[team] = [...subs[team]];
    subs[team][slot] = true;
    const matches = doc.matches.map((x, i) => (i === k ? { ...m, [team]: pair, subs } : x));
    return { doc: { ...doc, matches } };
  }
  fail('ไม่รู้จักคำสั่งนี้');
}

export async function teamCupRoute(req, env, isAdmin, club = DEFAULT_CLUB, member = null) {
  if (!env.DB) return reply({ error: 'ยังไม่ได้ตั้งค่าฐานข้อมูล' }, 503);
  const players = await rosterOf(env.DB, club);
  const current = await loadTeamCup(env.DB, club);
  if (req.method === 'GET') {
    if (!current) return reply({ cup: null, revision: 0, canEdit: isAdmin });
    const side = leaderSide(current.doc, member);
    return reply({
      cup: teamCupView(current.doc, players, { admin: isAdmin, side }),
      revision: current.revision,
      canEdit: isAdmin,
    });
  }
  if (req.method !== 'POST') return reply({ error: 'Method not allowed' }, 405);
  let input;
  try {
    const text = await req.text();
    if (text.length > 20000) throw Error();
    input = JSON.parse(text);
  } catch {
    return reply({ error: 'ข้อมูลไม่ถูกต้อง' }, 400);
  }
  if (!Number.isInteger(input?.revision) || input.revision < 0)
    return reply({ error: 'ข้อมูลไม่ถูกต้อง' }, 400);
  if ((current?.revision || 0) !== input.revision)
    return reply({ error: 'มีการแก้จากอีกเครื่อง กรุณาโหลดใหม่' }, 409);
  const side = leaderSide(current?.doc, member);
  if (input.action === 'reset') {
    if (!isAdmin) return reply({ error: 'สำหรับผู้จัดเท่านั้น' }, 401);
    if (current)
      await env.DB.prepare('DELETE FROM team_cups WHERE club=? AND revision=?')
        .bind(club, input.revision)
        .run();
    return reply({ ok: true, cup: null, revision: 0 });
  }
  if (!isAdmin && side === null) return reply({ error: 'สำหรับผู้จัดหรือหัวหน้าทีมเท่านั้น' }, 401);
  let result;
  try {
    result = applyAction(current?.doc || null, input, { admin: isAdmin, side, players });
  } catch (error) {
    if (error instanceof InputError) return reply({ error: error.message }, 400);
    throw error;
  }
  const revision = await save(env.DB, club, current?.revision || 0, result.doc);
  if (!revision) return reply({ error: 'มีการแก้จากอีกเครื่อง กรุณาโหลดใหม่' }, 409);
  // A test cup (🧪) never posts into the LINE group.
  let note = null;
  if (result.doc.test) result.notice = null;
  if (result.notice === 'ready')
    note = await notice(env, club, 'teamCupReady', '⚔️ จัดทีม ' + cupLabel(club) + ' แล้ว', {
      id: result.doc.id,
    });
  if (result.notice === 'reveal')
    note = await notice(env, club, 'teamCupReveal', '🎬 เปิดผลดราฟ ' + cupLabel(club), {
      id: result.doc.id,
    });
  return reply({
    ok: true,
    cup: teamCupView(result.doc, players, {
      admin: isAdmin,
      side: leaderSide(result.doc, member),
    }),
    revision,
    ...(note ? { notice: note } : {}),
  });
}
