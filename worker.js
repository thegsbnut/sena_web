import { noticeReport } from './line-notices.js';
import { syncLinkedPlayers } from './roster-sync.js';
import { clubOf, isClub, DEFAULT_CLUB } from './clubs.js';
import { memberRoute, memberFor, memberMode, memberIsAdmin } from './member.js';
import { billingRoute, prunePaidSlips, billIdFromCode } from './billing.js';
import { pruneSlipChecks } from './slip-check.js';
import { pruneLineRows } from './line-nudge.js';
import { lineAdmin, lineWebhook } from './line.js';
import { bookingRoute, scheduledBookings } from './booking.js';
import { backupsRoute, prepareBackups } from './backups.js';
import { leaderboardRoute } from './leaderboard.js';
import { lvSuggestionsRoute } from './lv-suggest.js';
import { teamCupRoute } from './team-cup.js';
import { queueRoute } from './court-queue.js';
import { adminHealthRoute } from './admin-health.js';
import { STAGING_PATHS, stagingToolsRoute } from './staging-tools.js';
import './public/engine.js';
import seed from './seed.json' with { type: 'json' };
import { logError } from './log.js';
import { withSchemaCache } from './schema-cache.js';
import { DB_SCHEMA, SLIPS_SCHEMA, SQL, stateTableSql } from './schema.js';

const cachedEnv = env => ({
  ...env,
  DB: withSchemaCache(env.DB, DB_SCHEMA),
  SLIPS_DB: withSchemaCache(env.SLIPS_DB, SLIPS_SCHEMA),
});
const enc = new TextEncoder();
const json = (data, status = 200, headers = {}) =>
  Response.json(data, { status, headers: { 'Cache-Control': 'no-store', ...headers } });
const ready = env => typeof env.ADMIN_KEY === 'string' && env.ADMIN_KEY.length >= 7;
async function digest(s) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s)));
}
async function equal(a, b) {
  const [x, y] = await Promise.all([digest(a), digest(b)]);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}
async function sign(value, key) {
  const k = await crypto.subtle.importKey(
    'raw',
    enc.encode(key),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  return Array.from(new Uint8Array(await crypto.subtle.sign('HMAC', k, enc.encode(value))))
    .map(x => x.toString(16).padStart(2, '0'))
    .join('');
}
async function sessionSignature(exp, env, initialize = false) {
  if (initialize) {
    await env.DB.prepare(SQL.sessionSigning).run();
    await env.DB.prepare(
      'INSERT OR IGNORE INTO session_signing (id,secret) VALUES (1,lower(hex(randomblob(32))))',
    ).run();
  }
  const row = await env.DB.prepare('SELECT secret FROM session_signing WHERE id=1').first();
  if (!row?.secret) throw Error('Missing session signing key');
  return sign(JSON.stringify([exp, env.ADMIN_KEY]), row.secret);
}
// Organizer rights: the ADMIN_KEY session cookie, or a LINE member the organizer
// marked as admin. Cached per request because several routes ask more than once.
const authCache = new WeakMap();
export function authorized(req, env) {
  if (!authCache.has(req))
    authCache.set(
      req,
      (async () => (await keySession(req, env)) || (await memberIsAdmin(req, env)))(),
    );
  return authCache.get(req);
}
async function keySession(req, env) {
  if (!ready(env) || !env.DB) return false;
  const token = (req.headers.get('Cookie') || '')
    .split(';')
    .map(s => s.trim())
    .find(s => s.startsWith('__Host-sena='))
    ?.slice(12);
  if (!token) return false;
  const [exp, sig] = token.split('.');
  if (!/^\d+$/.test(exp) || Number(exp) <= Date.now() || Number(exp) > Date.now() + 28800000)
    return false;
  if (!/^[0-9a-f]{64}$/.test(sig || '')) return false;
  try {
    return await equal(sig, await sessionSignature(exp, env));
  } catch (error) {
    logError('admin-session', error);
    return false;
  }
}
const cookie = value =>
  '__Host-sena=' + value + '; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=28800';
const originOK = req => req.headers.get('Origin') === new URL(req.url).origin;
export function valid(s) {
  if (
    !s ||
    !Array.isArray(s.players) ||
    s.players.length > 200 ||
    !s.players.every(
      p =>
        p &&
        typeof p.id === 'string' &&
        typeof p.name === 'string' &&
        p.name.trim() &&
        p.name.length <= 100 &&
        typeof p.thai === 'string' &&
        Number.isFinite(p.lv) &&
        p.lv >= 0 &&
        p.lv <= 100 &&
        ['M', 'F'].includes(p.gender),
    )
  )
    return false;
  const ids = new Set(s.players.map(p => p.id));
  if (
    ids.size !== s.players.length ||
    !Array.isArray(s.selected) ||
    !s.selected.every(id => ids.has(id)) ||
    !Number.isInteger(s.rounds) ||
    s.rounds < 1 ||
    s.rounds > 30 ||
    !Array.isArray(s.locks)
  )
    return false;
  if (
    s.result &&
    (!Array.isArray(s.result.schedule) ||
      !s.result.schedule.every(
        m => Array.isArray(m.ids) && m.ids.length === 4 && m.ids.every(id => ids.has(id)),
      ) ||
      !s.result.counts ||
      !Object.keys(s.result.counts).every(id => ids.has(id)))
  )
    return false;
  if (
    s.cup &&
    (!Array.isArray(s.cup.teams) ||
      s.cup.teams.length > 20 ||
      !s.cup.teams.every(
        t =>
          Array.isArray(t) &&
          t.length === 2 &&
          t.every(n => typeof n === 'string' && n.length <= 100),
      ) ||
      !Array.isArray(s.cup.matches) ||
      !s.cup.matches.every(
        m =>
          Number.isInteger(m.a) &&
          m.a >= 0 &&
          m.a < s.cup.teams.length &&
          Number.isInteger(m.b) &&
          m.b >= 0 &&
          m.b < s.cup.teams.length &&
          ['sa', 'sb'].every(
            k => m[k] === '' || (Number.isInteger(m[k]) && m[k] >= 0 && m[k] <= 999),
          ),
      ))
  )
    return false;
  return true;
}
// Malformed or oversized client input: answered with 400 and not logged as a server fault.
class RequestError extends Error {}
async function body(req, max) {
  const text = await req.text();
  if (text.length > max) throw new RequestError('body too large');
  try {
    return JSON.parse(text);
  } catch {
    throw new RequestError('invalid JSON');
  }
}
export function guestState(state) {
  return {
    players: state.players.map(({ id, name, thai, gender }) => ({ id, name, thai, gender })),
    selected: state.selected,
    rounds: state.rounds,
    locks: state.locks,
    result: state.result ? guestResult(state.result) : null,
    cup: state.cup,
  };
}
function guestResult(result) {
  return {
    schedule: result.schedule.map(({ round, ids, locked }) => ({ round, ids, locked })),
    counts: result.counts,
  };
}
export default {
  async scheduled(event, env, ctx) {
    env = cachedEnv(env);
    if (event.cron === '0 18 * * *') {
      ctx.waitUntil(scheduledBookings(env).catch(error => logError('cron:bookings', error)));
      ctx.waitUntil(prunePaidSlips(env).catch(error => logError('cron:prune-slips', error)));
      ctx.waitUntil(pruneSlipChecks(env).catch(error => logError('cron:prune-slip-checks', error)));
      ctx.waitUntil(pruneLineRows(env).catch(error => logError('cron:prune-line-rows', error)));
    }
  },
  async fetch(req, env, ctx) {
    env = cachedEnv(env);
    const url = new URL(req.url),
      path = url.pathname;
    try {
      // Preserve the exact LIFF endpoint; Assets normally redirects .html to /liff.
      if (path === '/liff.html') {
        const target = new URL(req.url);
        target.pathname = '/liff';
        return env.ASSETS.fetch(new Request(target, req));
      }
      // If the LIFF endpoint is the site root (so LIFF also works on /court for
      // group notices), LIFF links arrive as /?club=…&page=… or /?liff.state=….
      if (path === '/' && (url.searchParams.has('page') || url.searchParams.has('liff.state')))
        return Response.redirect(url.origin + '/liff.html' + url.search, 302);
      if (path.startsWith('/b/')) {
        if (!['GET', 'HEAD'].includes(req.method))
          return json({ error: 'Method not allowed' }, 405);
        const id = billIdFromCode(path.slice(3));
        if (!id) return json({ error: 'ไม่พบลิงก์บิล' }, 404);
        return Response.redirect(new URL('/billing.html?bill=' + id, url.origin).href, 302);
      }
      const club = url.searchParams.get('club') || DEFAULT_CLUB;
      if (!isClub(club)) return json({ error: 'ไม่พบก๊วนที่เลือก' }, 400);
      const stateTable = clubOf(club).stateTable;
      // The default club's table comes from schema.sql; every other club's is created on demand.
      if (club !== DEFAULT_CLUB && env.DB && ['/api/state', '/api/generate'].includes(path))
        await env.DB.prepare(stateTableSql(stateTable)).run();
      if (path === '/') return Response.redirect(url.origin + '/court.html', 302);
      if (path === '/api/line/webhook') return await lineWebhook(req, env, ctx);
      if (path.startsWith('/api/') && req.method !== 'GET' && !originOK(req))
        return json({ error: 'Origin ไม่ถูกต้อง' }, 403);
      if (path === '/api/line/notice-report' && req.method === 'POST')
        return await noticeReport(req);
      if (path === '/api/session') {
        if (req.method !== 'GET') return json({ error: 'Method not allowed' }, 405);
        const key = await keySession(req, env),
          line = !key && (await memberIsAdmin(req, env));
        return json({ canEdit: key || line, via: key ? 'key' : line ? 'line' : null });
      }
      if (STAGING_PATHS.has(path))
        return await stagingToolsRoute(req, env, club, () => keySession(req, env));
      if (path === '/api/line') return await lineAdmin(req, env, await authorized(req, env), club);
      if (path === '/api/billing')
        return await billingRoute(req, env, await authorized(req, env), club, ctx);
      if (path === '/api/member' || path.startsWith('/api/member/'))
        return await memberRoute(req, env, await authorized(req, env), club);
      if (path === '/api/booking')
        return await bookingRoute(
          req,
          env,
          await authorized(req, env),
          club,
          await memberFor(req, env, club),
        );
      if (path === '/api/teamcup')
        return await teamCupRoute(
          req,
          env,
          await authorized(req, env),
          club,
          await memberFor(req, env, club),
        );
      if (path === '/api/queue')
        return await queueRoute(req, env, await authorized(req, env), club);
      if (path === '/api/backups')
        return await backupsRoute(req, env, await authorized(req, env), club, valid);
      if (path === '/api/leaderboard') {
        const admin = await authorized(req, env);
        if (admin && env.DB && req.method === 'POST') await prepareBackups(env.DB, club);
        const member = req.method === 'GET' ? await memberFor(req, env, club) : null;
        return await leaderboardRoute(req, env, admin, club, member);
      }
      if (path === '/api/lv-suggestions')
        return await lvSuggestionsRoute(req, env, await authorized(req, env), club);
      if (path === '/api/admin/health')
        return await adminHealthRoute(req, env, await authorized(req, env));
      if (path === '/api/login' && req.method === 'POST') {
        if (!env.DB)
          return json({ error: 'กรุณาผูกฐานข้อมูล D1 ชื่อ DB กับ Worker ใน Production' }, 503);
        if (typeof env.ADMIN_KEY !== 'string' || !env.ADMIN_KEY)
          return json(
            {
              error:
                'Worker ยังไม่พบ ADMIN_KEY ใน Production ตรวจชื่อ Secret ให้เป็นตัวใหญ่ แล้วกด Deploy',
            },
            503,
          );
        if (!ready(env))
          return json(
            {
              error:
                'ADMIN_KEY ที่ตั้งใน Cloudflare สั้นเกินไป กรุณาตั้งรหัสอย่างน้อย 7 ตัวอักษร แล้วกด Deploy',
            },
            503,
          );
        const input = await body(req, 1024);
        if (typeof input.key !== 'string' || input.key.length > 256)
          return json({ error: 'ข้อมูลไม่ถูกต้อง' }, 400);
        const ip = Array.from(await digest(req.headers.get('CF-Connecting-IP') || 'unknown')).join(
            '',
          ),
          window = Math.floor(Date.now() / 900000);
        await env.DB.prepare(SQL.loginAttempts).run();
        const attempt = await env.DB.prepare(
          'INSERT INTO login_attempts (ip,window,attempts) VALUES (?,?,1) ON CONFLICT(ip) DO UPDATE SET window=excluded.window, attempts=CASE WHEN login_attempts.window=excluded.window THEN login_attempts.attempts+1 ELSE 1 END RETURNING attempts',
        )
          .bind(ip, window)
          .first();
        if (attempt.attempts > 10)
          return json({ error: 'ลองหลายครั้งเกินไป กรุณารอ 15 นาที' }, 429, {
            'Retry-After': '900',
          });
        if (!(await equal(input.key, env.ADMIN_KEY)))
          return json({ error: 'รหัสผู้จัดไม่ถูกต้อง' }, 401);
        const exp = String(Date.now() + 28800000);
        return json({ ok: true }, 200, {
          'Set-Cookie': cookie(exp + '.' + (await sessionSignature(exp, env, true))),
        });
      }
      if (path === '/api/logout' && req.method === 'POST')
        return json({ ok: true }, 200, {
          'Set-Cookie': '__Host-sena=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0',
        });
      if (path === '/api/generate' && req.method === 'POST') {
        if (
          memberMode(env) &&
          !(await authorized(req, env)) &&
          (await memberFor(req, env, club))?.link?.status !== 'approved'
        )
          return json({ error: 'กรุณาเข้าสู่ระบบ LINE และผูกชื่อก่อน' }, 401);
        if (!env.DB) return json({ error: 'ยังไม่ได้ตั้งค่าฐานข้อมูล' }, 503);
        const input = await body(req, 10000);
        if (
          !Array.isArray(input.selected) ||
          input.selected.length > 24 ||
          new Set(input.selected).size !== input.selected.length ||
          !Number.isInteger(input.rounds) ||
          input.rounds < 1 ||
          input.rounds > 30 ||
          !Array.isArray(input.locks) ||
          input.locks.length > 30 ||
          !input.locks.every(
            l => l && Number.isInteger(l.round) && Array.isArray(l.ids) && l.ids.length === 4,
          )
        )
          return json({ error: 'ข้อมูลจัดคู่ไม่ถูกต้อง' }, 400);
        const row = await env.DB.prepare(`SELECT payload FROM ${stateTable} WHERE id=1`).first();
        const roster = row ? JSON.parse(row.payload) : seed;
        const players = roster.players.filter(p => input.selected.includes(p.id));
        if (players.length !== input.selected.length)
          return json({ error: 'รายชื่อเปลี่ยนแล้ว กรุณาโหลดข้อมูลกลางใหม่' }, 409);
        try {
          return json({
            result: guestResult(
              globalThis.Sena.generate(players, input.rounds, input.locks, 3, 60),
            ),
          });
        } catch {
          return json({ error: 'จัดคู่ตามเงื่อนไขนี้ไม่ได้ กรุณาตรวจจำนวนคนและคู่ล็อก' }, 400);
        }
      }
      if (path === '/api/state') {
        const canEdit = await authorized(req, env);
        if (req.method === 'GET') {
          if (!env.DB)
            return json({
              state: guestState(seed),
              revision: 0,
              updatedAt: null,
              canEdit: false,
              setupRequired: true,
            });
          const row = await env.DB.prepare(
            `SELECT revision,payload,updated_at FROM ${stateTable} WHERE id=1`,
          ).first();
          return json({
            state: canEdit
              ? row
                ? JSON.parse(row.payload)
                : seed
              : guestState(row ? JSON.parse(row.payload) : seed),
            revision: row?.revision || 0,
            updatedAt: row?.updated_at || null,
            canEdit,
          });
        }
        if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
        if (!canEdit) return json({ error: 'กรุณาเข้าสู่ระบบผู้จัด' }, 401);
        if (!env.DB) return json({ error: 'ยังไม่ได้ผูก DB' }, 503);
        const input = await body(req, 500000);
        if (!valid(input.state) || !Number.isInteger(input.revision) || input.revision < 0)
          return json({ error: 'ข้อมูลไม่ถูกต้อง' }, 400);
        await prepareBackups(env.DB, club);
        const previous = await env.DB.prepare(
          `SELECT payload FROM ${stateTable} WHERE id=1 AND revision=?`,
        )
          .bind(input.revision)
          .first();
        const now = new Date().toISOString(),
          payload = JSON.stringify(input.state);
        // RETURNING yields a row only if this write happened. meta.changes is not
        // usable here: D1 also counts the row the backup trigger inserts.
        const written =
          input.revision === 0
            ? await env.DB.prepare(
                `INSERT OR IGNORE INTO ${stateTable} (id,revision,payload,updated_at) VALUES (1,1,?,?) RETURNING revision`,
              )
                .bind(payload, now)
                .first()
            : await env.DB.prepare(
                `UPDATE ${stateTable} SET payload=?,revision=revision+1,updated_at=? WHERE id=1 AND revision=? RETURNING revision`,
              )
                .bind(payload, now, input.revision)
                .first();
        if (!written)
          return json(
            { error: 'มีข้อมูลใหม่จากอีกเครื่อง กรุณาสำรองข้อมูลแล้วโหลดข้อมูลกลางใหม่' },
            409,
          );
        // Copy edits of LINE-linked players to their entry in the other club.
        let sync = { synced: 0, skipped: [] };
        if (previous)
          try {
            sync = await syncLinkedPlayers(
              env.DB,
              club,
              JSON.parse(previous.payload).players,
              input.state.players,
            );
          } catch (error) {
            logError('roster-sync', error, { club });
            sync = { synced: 0, skipped: [{ reason: 'error' }] };
          }
        return json({ revision: input.revision + 1, updatedAt: now, ...sync });
      }
      if (path.startsWith('/api/')) return json({ error: 'Not found' }, 404);
      return env.ASSETS.fetch(req);
    } catch (error) {
      if (error instanceof RequestError) return json({ error: 'ข้อมูลไม่ถูกต้อง' }, 400);
      logError('request', error, { method: req.method, path });
      return json(
        {
          error:
            'ยังใช้บริการนี้ไม่ได้ ตรวจการตั้งค่า D1 และรัน schema.sql ก่อน หรือทดลองใหม่อีกครั้ง',
        },
        503,
      );
    }
  },
};
