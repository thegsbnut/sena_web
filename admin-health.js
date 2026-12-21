// Admin Health & Maintenance API (/api/admin/health):
// Summarizes slip storage, stuck AI slip checks, open/stale bills, holiday coverage,
// bindings/secrets/LINE group status, and provides safe maintenance actions.
import { CLUB_LIST } from './clubs.js';
import { HOLIDAY_YEARS } from './booking-holidays.js';
import { prunePaidSlips, slipLimitBytes } from './billing.js';
import { checkSlip, DEFAULT_MODEL, slipAiEnabled } from './slip-check.js';
import { SQL, SLIPS_SQL } from './schema.js';
import { logError } from './log.js';

const DAY_MS = 86400000;
const STUCK_PENDING_MS = 5 * 60 * 1000;
const STALE_BILL_DAYS = 14;
const HOLIDAY_WARN_DAYS = 90;

const json = (data, status = 200) =>
  Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
const fail = (error, status = 400) => json({ error }, status);

const bangkokDate = ms => new Date(ms + 7 * 3600000).toISOString().slice(0, 10);

function daysBetweenDates(fromYmd, toYmd) {
  const a = Date.parse(fromYmd + 'T00:00:00Z');
  const b = Date.parse(toYmd + 'T00:00:00Z');
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.floor((b - a) / DAY_MS);
}

export function holidayHealth(now = Date.now(), years = HOLIDAY_YEARS) {
  const sorted = [...years].sort((a, b) => a - b);
  const minYear = sorted[0] ?? null;
  const maxYear = sorted.at(-1) ?? null;
  const today = bangkokDate(now);
  const daysRemaining = maxYear ? daysBetweenDates(today, `${maxYear}-12-31`) : -1;
  const status = daysRemaining < 0 ? 'expired' : daysRemaining <= HOLIDAY_WARN_DAYS ? 'warn' : 'ok';
  return { years: sorted, minYear, maxYear, daysRemaining, status };
}

async function prepareHealthTables(db, slipsDb) {
  if (db) {
    await db.prepare(SQL.bills).run();
    await db.prepare(SQL.slipChecks).run();
    await db.prepare(SQL.lineGroups).run();
  }
  if (slipsDb) await slipsDb.prepare(SLIPS_SQL.billSlips).run();
}

async function readStorage(env) {
  const limitBytes = slipLimitBytes(env);
  if (!env.SLIPS_DB) return { ready: false, usedBytes: 0, limitBytes, slipCount: 0, pct: 0 };
  const row = await env.SLIPS_DB.prepare(
    'SELECT COUNT(*) AS cnt, COALESCE(SUM(bytes), 0) AS used FROM bill_slips',
  ).first();
  const usedBytes = Number(row?.used || 0);
  const slipCount = Number(row?.cnt || 0);
  const pct = limitBytes > 0 ? Math.round((usedBytes / limitBytes) * 1000) / 10 : 0;
  return { ready: true, usedBytes, limitBytes, slipCount, pct };
}

async function collectHealth(env, now = Date.now()) {
  const db = env.DB;
  await prepareHealthTables(db, env.SLIPS_DB);

  const [storage, prunable, checkCounts, stuckRows, openBillRows, groupRows] = await Promise.all([
    readStorage(env),
    env.DB && env.SLIPS_DB
      ? prunePaidSlips(env, now, { limit: 500, dryRun: true })
      : Promise.resolve({ slips: 0, bytes: 0 }),
    db
      ? db
          .prepare('SELECT state, COUNT(*) AS cnt FROM slip_checks GROUP BY state')
          .all()
          .then(r => r.results || [])
      : Promise.resolve([]),
    db
      ? db
          .prepare(
            `SELECT sc.slip_key, sc.club, sc.bill_id, sc.payer_id, sc.state, sc.checked_at, b.session_date
             FROM slip_checks sc
             LEFT JOIN bills b ON b.id = sc.bill_id
             WHERE (sc.state = 'pending' AND COALESCE(sc.checked_at, 0) <= ?)
                OR sc.state = 'error'
             ORDER BY sc.checked_at ASC
             LIMIT 30`,
          )
          .bind(now - STUCK_PENDING_MS)
          .all()
          .then(r => r.results || [])
      : Promise.resolve([]),
    db
      ? db
          .prepare(
            `SELECT id, club, session_date, payload
             FROM bills
             WHERE closed_at IS NULL
             ORDER BY session_date ASC
             LIMIT 200`,
          )
          .all()
          .then(r => r.results || [])
      : Promise.resolve([]),
    db
      ? db
          .prepare('SELECT club, group_id FROM line_groups')
          .all()
          .then(r => r.results || [])
      : Promise.resolve([]),
  ]);

  const counts = { done: 0, pending: 0, error: 0 };
  for (const r of checkCounts) {
    if (r.state in counts) counts[r.state] = Number(r.cnt || 0);
  }

  const stuckPending = [];
  const checkErrors = [];
  for (const r of stuckRows) {
    const item = {
      slipKey: r.slip_key,
      club: r.club,
      billId: r.bill_id,
      payerId: r.payer_id,
      state: r.state,
      checkedAt: r.checked_at ?? null,
      ageMinutes: r.checked_at ? Math.max(0, Math.floor((now - r.checked_at) / 60000)) : null,
      billDate: r.session_date ? r.session_date.slice(0, 10) : null,
    };
    if (r.state === 'pending') stuckPending.push(item);
    else checkErrors.push(item);
  }

  const today = bangkokDate(now);
  let activeOpen = 0;
  let cancelledOpen = 0;
  const staleOpen = [];
  for (const row of openBillRows) {
    let payload = {};
    try {
      payload = JSON.parse(row.payload || '{}');
    } catch {}
    if (payload.cancelled) {
      cancelledOpen++;
      continue;
    }
    activeOpen++;
    const billDate = String(row.session_date || '').slice(0, 10);
    const ageDays = daysBetweenDates(billDate, today);
    if (ageDays >= STALE_BILL_DAYS) {
      const payers = Array.isArray(payload.payers) ? payload.payers : [];
      const unpaidCount = payers.filter(p => p.status !== 'paid').length;
      staleOpen.push({
        id: row.id,
        club: row.club,
        sessionDate: billDate,
        title: payload.title || null,
        unpaidCount,
        totalCount: payers.length,
        ageDays,
      });
    }
  }

  const holidays = holidayHealth(now);
  const groupMap = new Map(groupRows.map(r => [r.club, Boolean(r.group_id)]));
  const lineGroups = CLUB_LIST.map(c => ({
    club: c.id,
    label: c.label,
    linked: Boolean(groupMap.get(c.id)),
  }));

  const secrets = {
    adminKey: typeof env.ADMIN_KEY === 'string' && env.ADMIN_KEY.length >= 7,
    lineSecret: Boolean(env.LINE_CHANNEL_SECRET),
    lineToken: Boolean(env.LINE_CHANNEL_ACCESS_TOKEN),
  };
  const bindings = {
    db: Boolean(env.DB),
    slipsDb: Boolean(env.SLIPS_DB),
    ai: Boolean(env.AI),
  };

  const alerts = [];
  if (storage.ready && storage.pct >= 80) {
    alerts.push({
      level: 'warn',
      code: 'slip_storage_high',
      title: `พื้นที่เก็บสลิปใช้ไปแล้ว ${storage.pct}%`,
      detail: 'ควรลบสลิปเก่าหรือเพิ่ม SLIP_STORAGE_MB ก่อนเต็มเพดาน',
    });
  }
  if (stuckPending.length) {
    alerts.push({
      level: 'warn',
      code: 'slip_check_stuck',
      title: `AI ตรวจสลิปค้างสถานะรอตรวจ ${stuckPending.length} รายการ`,
      detail: 'สามารถกดตรวจ AI ใหม่หรือล้างรายการค้างได้ด้านล่าง',
    });
  }
  if (checkErrors.length) {
    alerts.push({
      level: 'warn',
      code: 'slip_check_error',
      title: `AI ตรวจสลิปผิดพลาด ${checkErrors.length} รายการ`,
      detail: 'สามารถกดตรวจ AI ใหม่หรือล้างรายการได้ด้านล่าง',
    });
  }
  if (staleOpen.length) {
    alerts.push({
      level: 'warn',
      code: 'stale_open_bills',
      title: `มีบิลเปิดค้างเกิน ${STALE_BILL_DAYS} วัน จำนวน ${staleOpen.length} ใบ`,
      detail: 'ตรวจดูว่าจ่ายครบแล้วหรือต้องตาม/ยกเลิกบิล',
    });
  }
  if (holidays.status !== 'ok') {
    alerts.push({
      level: 'warn',
      code: 'holiday_calendar',
      title:
        holidays.status === 'expired'
          ? 'ปฏิทินวันหยุดหมดช่วงแล้ว'
          : `ปฏิทินวันหยุดเหลืออีก ${holidays.daysRemaining} วันจะหมดช่วง`,
      detail: `ปัจจุบันรองรับถึงปี ${holidays.maxYear} กรุณาเพิ่มวันหยุดปีถัดไปใน booking-holidays.js`,
    });
  }
  if (!secrets.lineSecret || !secrets.lineToken) {
    alerts.push({
      level: 'warn',
      code: 'missing_line_secrets',
      title: 'ยังตั้งค่า LINE Secret ไม่ครบ',
      detail: 'ตรวจ LINE_CHANNEL_SECRET และ LINE_CHANNEL_ACCESS_TOKEN ใน Cloudflare',
    });
  }

  return {
    checkedAt: now,
    overall: alerts.some(a => a.level === 'warn') ? 'warn' : 'ok',
    alerts,
    storage,
    slipChecks: {
      enabled: slipAiEnabled(env),
      model: env.SLIP_AI_MODEL || DEFAULT_MODEL,
      counts,
      stuckPending,
      errors: checkErrors,
    },
    bills: {
      activeOpen,
      cancelledOpen,
      staleOpenCount: staleOpen.length,
      staleOpen,
    },
    holidays,
    prune: { prunable },
    config: {
      bindings,
      secrets,
      flags: {
        lineLoginEnabled: env.LINE_LOGIN_ENABLED === 'true',
        lineMemberAuthEnabled: env.LINE_MEMBER_AUTH_ENABLED === 'true',
        slipAiEnabled: slipAiEnabled(env),
        slipStorageMb: Math.round(storage.limitBytes / 1e6),
        attendanceStart: env.ATTENDANCE_START || '',
      },
      lineGroups,
    },
  };
}

async function readJsonBody(req) {
  const text = await req.text();
  if (text.length > 8192) return null;
  try {
    return JSON.parse(text || '{}');
  } catch {
    return null;
  }
}

export async function adminHealthRoute(req, env, admin, now = Date.now()) {
  if (!admin) return fail('กรุณาเข้าสู่ระบบผู้จัด', 401);
  if (!env.DB) return fail('ฐานข้อมูลยังไม่พร้อม', 503);

  if (req.method === 'GET') {
    return json(await collectHealth(env, now));
  }
  if (req.method !== 'POST') return fail('Method not allowed', 405);

  const input = await readJsonBody(req);
  if (!input || typeof input !== 'object') return fail('ข้อมูลไม่ถูกต้อง');
  await prepareHealthTables(env.DB, env.SLIPS_DB);

  if (input.action === 'dismiss-slip-check') {
    const slipKey = typeof input.slipKey === 'string' ? input.slipKey.trim() : '';
    if (!slipKey || slipKey.length > 200) return fail('รหัสสลิปไม่ถูกต้อง');
    const res = await env.DB.prepare(
      "DELETE FROM slip_checks WHERE slip_key = ? AND state IN ('pending', 'error')",
    )
      .bind(slipKey)
      .run();
    return json({
      ok: true,
      deleted: Number(res.meta?.changes || 0),
      message: res.meta?.changes ? 'ล้างรายการค้างแล้ว' : 'ไม่พบรายการค้างที่ตรงกัน',
    });
  }

  if (input.action === 'recheck-slip') {
    const slipKey = typeof input.slipKey === 'string' ? input.slipKey.trim() : '';
    if (!slipKey || slipKey.length > 200) return fail('รหัสสลิปไม่ถูกต้อง');
    if (!slipAiEnabled(env)) return fail('ระบบ AI ตรวจสลิปยังไม่ได้เปิดใช้งาน', 503);
    if (!env.SLIPS_DB) return fail('ระบบเก็บสลิปยังไม่พร้อม', 503);

    const row = await env.DB.prepare(
      'SELECT slip_key, club, bill_id, payer_id FROM slip_checks WHERE slip_key = ?',
    )
      .bind(slipKey)
      .first();
    if (!row) return fail('ไม่พบรายการตรวจสลิปนี้', 404);

    const [billRow, slipRow] = await Promise.all([
      env.DB.prepare('SELECT id, club, session_date, payload FROM bills WHERE id = ?')
        .bind(row.bill_id)
        .first(),
      env.SLIPS_DB.prepare('SELECT content_type, body FROM bill_slips WHERE key = ?')
        .bind(slipKey)
        .first(),
    ]);
    if (!billRow || !slipRow?.body) {
      return fail('ไม่พบรูปสลิปหรือบิลต้นทางแล้ว สามารถกดล้างรายการค้างแทนได้', 404);
    }
    let payload;
    try {
      payload = JSON.parse(billRow.payload || '{}');
    } catch {
      return fail('ข้อมูลบิลไม่สมบูรณ์', 500);
    }
    const payer = Array.isArray(payload.payers)
      ? payload.payers.find(p => p.id === row.payer_id)
      : null;
    if (!payer) return fail('ไม่พบรายชื่อผู้จ่ายในบิลแล้ว สามารถกดล้างรายการค้างแทนได้', 404);

    const bytes =
      slipRow.body instanceof Uint8Array
        ? slipRow.body
        : ArrayBuffer.isView(slipRow.body)
          ? new Uint8Array(slipRow.body.buffer, slipRow.body.byteOffset, slipRow.body.byteLength)
          : new Uint8Array(slipRow.body);
    try {
      await checkSlip(env, {
        bill: { id: billRow.id, club: billRow.club, session_date: billRow.session_date },
        payer,
        slipKey,
        bytes,
        contentType: slipRow.content_type || 'image/jpeg',
        now: new Date(now),
      });
    } catch (error) {
      logError('admin-health:recheck-slip', error);
      return fail('สั่งตรวจสลิปใหม่ไม่สำเร็จ', 500);
    }
    const updated = await env.DB.prepare('SELECT state, labels FROM slip_checks WHERE slip_key = ?')
      .bind(slipKey)
      .first();
    return json({
      ok: true,
      state: updated?.state || 'unknown',
      message:
        updated?.state === 'done'
          ? 'ตรวจสลิปด้วย AI ใหม่เรียบร้อยแล้ว'
          : 'สั่งตรวจสลิปใหม่แล้ว แต่ AI ยังตรวจไม่สำเร็จ',
    });
  }

  if (input.action === 'prune-slips') {
    if (!env.SLIPS_DB) return fail('ระบบเก็บสลิปยังไม่พร้อม', 503);
    const dryRun = Boolean(input.dryRun);
    const result = await prunePaidSlips(env, now, { limit: 500, dryRun });
    const storage = await readStorage(env);
    return json({
      ok: true,
      dryRun,
      result,
      storage,
      message: dryRun
        ? result.slips
          ? `จำลองลบ: พบ ${result.slips} รูป (${(result.bytes / 1e6).toFixed(2)} MB) ที่พร้อมลบ`
          : 'จำลองลบ: ยังไม่มีสลิปที่ครบกำหนดลบ'
        : result.slips
          ? `ลบสลิปเก่าแล้ว ${result.slips} รูป (${(result.bytes / 1e6).toFixed(2)} MB)`
          : 'ยังไม่มีสลิปที่ครบกำหนดลบ',
    });
  }

  return fail('ไม่รู้จักคำสั่งที่ร้องขอ');
}
