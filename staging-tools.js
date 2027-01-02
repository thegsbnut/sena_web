import { clubOf, CLUB_IDS } from './clubs.js';
import { redactedMentionPayload } from './line-mentions.js';
import { simulateGroupCommand } from './line-reply.js';
import { loginEnabled, prepareMembers } from './member.js';
import { SQL, stateTableSql } from './schema.js';

// Staging-only test endpoints. Guarded by four layers so production can never
// expose them even if a branch or secret is misconfigured:
// 1. env.STAGING_TEST_AUTH_ENABLED === 'true' (only in wrangler.jsonc env.staging)
// 2. Hostname allowlist (sena-web-staging.thegsbnut.workers.dev or localhost)
// 3. Existing staging ADMIN_KEY (Bearer header, JSON key, or __Host-sena cookie)
//    with constant-time compare + login_attempts rate limiting
// 4. Isolated synthetic test slots (1..9) + short 1-hour member session TTL
const ALLOWED_HOSTS = new Set(['sena-web-staging.thegsbnut.workers.dev', 'localhost', '127.0.0.1']);
const STAGING_SESSION_MS = 3600000;
const DEFAULT_TEST_LV = 6.5;
const enc = new TextEncoder();

export const STAGING_PATHS = new Set([
  '/staging-test',
  '/api/member/staging-login',
  '/api/member/staging-cleanup',
  '/api/line/staging-simulate',
]);

export const stagingSlotUserId = slot => 'U' + '0'.repeat(24) + 'dead000' + slot;
export const stagingSlotPlayerId = slot => 'test:slot' + slot;

export function stagingToolsEnabled(req, env) {
  if (env?.STAGING_TEST_AUTH_ENABLED !== 'true') return false;
  const host = new URL(req.url).hostname.toLowerCase();
  return ALLOWED_HOSTS.has(host);
}

const json = (data, status = 200, headers = {}) =>
  Response.json(data, {
    status,
    headers: { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', ...headers },
  });

const random = () =>
  crypto.randomUUID().replaceAll('-', '') + crypto.randomUUID().replaceAll('-', '');

async function digest(text) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(text)));
}

async function sha256Hex(text) {
  return Array.from(await digest(text), b => b.toString(16).padStart(2, '0')).join('');
}

async function equal(a, b) {
  const [x, y] = await Promise.all([digest(a), digest(b)]);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

const readCookie = (req, name) =>
  (req.headers.get('Cookie') || '')
    .split(';')
    .map(s => s.trim())
    .find(s => s.startsWith(name + '='))
    ?.slice(name.length + 1) || '';

const stagingSessionCookie = value =>
  '__Host-sena-member=' +
  value +
  '; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=' +
  (value ? STAGING_SESSION_MS / 1000 : 0);

const nameKey = name => name.normalize('NFC').trim().toLowerCase();

function parseSlot(value, fallback = 1) {
  const n = value === undefined ? fallback : value;
  return Number.isInteger(n) && n >= 1 && n <= 9 ? n : null;
}

async function readJsonBody(req, maxBytes, allowEmpty = false) {
  const raw = await req.text();
  if (raw.length > maxBytes) return { error: json({ error: 'ข้อมูลยาวเกินไป' }, 413) };
  if (!raw.trim() && allowEmpty) return { input: {} };
  let input;
  try {
    input = JSON.parse(raw);
  } catch {
    return { error: json({ error: 'ข้อมูลไม่ถูกต้อง' }, 400) };
  }
  if (!input || typeof input !== 'object' || Array.isArray(input))
    return { error: json({ error: 'ข้อมูลไม่ถูกต้อง' }, 400) };
  return { input };
}

function bearerToken(req) {
  const header = req.headers.get('Authorization') || '';
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match ? match[1].trim() : null;
}

async function verifyStagingAccess(req, env, input, isKeyAdmin) {
  if (!env.DB) return json({ error: 'ยังไม่ได้ผูกฐานข้อมูล DB' }, 503);
  if (await isKeyAdmin()) return null;
  if (typeof env.ADMIN_KEY !== 'string' || env.ADMIN_KEY.length < 7)
    return json({ error: 'Worker ยังไม่พบ ADMIN_KEY สำหรับ staging' }, 503);
  const bearer = bearerToken(req);
  const candidate = bearer !== null ? bearer : typeof input.key === 'string' ? input.key : '';
  if (candidate.length > 256) return json({ error: 'ข้อมูลไม่ถูกต้อง' }, 400);
  const ip = Array.from(await digest(req.headers.get('CF-Connecting-IP') || 'unknown')).join(''),
    window = Math.floor(Date.now() / 900000);
  await env.DB.prepare(SQL.loginAttempts).run();
  const attempt = await env.DB.prepare(
    'INSERT INTO login_attempts (ip,window,attempts) VALUES (?,?,1) ON CONFLICT(ip) DO UPDATE SET window=excluded.window, attempts=CASE WHEN login_attempts.window=excluded.window THEN login_attempts.attempts+1 ELSE 1 END RETURNING attempts',
  )
    .bind(ip, window)
    .first();
  if (attempt.attempts > 10)
    return json({ error: 'ลองหลายครั้งเกินไป กรุณารอ 15 นาที' }, 429, { 'Retry-After': '900' });
  if (!candidate || !(await equal(candidate, env.ADMIN_KEY)))
    return json({ error: 'รหัสผู้จัดไม่ถูกต้อง' }, 401);
  return null;
}

async function readClubState(db, club) {
  const table = clubOf(club).stateTable;
  await db.prepare(stateTableSql(table)).run();
  const row = await db.prepare(`SELECT revision,payload FROM ${table} WHERE id=1`).first();
  return {
    club,
    table,
    row,
    state: row
      ? JSON.parse(row.payload)
      : { players: [], selected: [], rounds: 10, locks: [], result: null, cup: null },
  };
}

async function handleStagingLogin(req, env, isKeyAdmin) {
  const parsed = await readJsonBody(req, 4096, true);
  if (parsed.error) return parsed.error;
  const { input } = parsed;
  const denied = await verifyStagingAccess(req, env, input, isKeyAdmin);
  if (denied) return denied;
  if (!loginEnabled(env)) return json({ error: 'ยังไม่ได้เปิด LINE Login' }, 503);

  const slot = parseSlot(input.slot, 1);
  if (!slot) return json({ error: 'slot ต้องเป็นเลข 1-9' }, 400);
  const admin = Boolean(input.admin);
  const unlinked = Boolean(input.unlinked);
  const gender = input.gender === undefined ? 'M' : input.gender;
  if (!['M', 'F'].includes(gender)) return json({ error: 'กรุณาเลือกเพศ M หรือ F' }, 400);
  const lv = input.lv === undefined ? DEFAULT_TEST_LV : Number(input.lv);
  if (!Number.isFinite(lv) || lv < 0 || lv > 100)
    return json({ error: 'ค่า LV ต้องอยู่ระหว่าง 0-100' }, 400);
  const defaultName = admin ? 'Test Admin ' + slot : 'Test Player ' + slot;
  const name = String(input.name === undefined ? defaultName : input.name)
    .normalize('NFC')
    .replace(/\s+/g, ' ')
    .trim();
  if (!name || name.length > 30 || /[\u0000-\u001f<>]/.test(name))
    return json({ error: 'ชื่อทดสอบต้องยาว 1-30 ตัวอักษร' }, 400);

  const userId = stagingSlotUserId(slot);
  const playerId = stagingSlotPlayerId(slot);
  const nowIso = new Date().toISOString();

  await prepareMembers(env.DB);
  await env.DB.prepare(
    'INSERT INTO member_profiles VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET line_name=excluded.line_name',
  )
    .bind(userId, '🧪 ' + name)
    .run();

  if (unlinked) {
    await env.DB.batch([
      env.DB.prepare('DELETE FROM member_links WHERE user_id=?').bind(userId),
      env.DB.prepare('DELETE FROM member_admins WHERE user_id=?').bind(userId),
    ]);
  } else {
    const rosters = [];
    for (const c of CLUB_IDS) {
      const r = await readClubState(env.DB, c);
      const conflict = r.state.players.find(
        p => p.id !== playerId && nameKey(p.name) === nameKey(name),
      );
      if (conflict) return json({ error: 'ชื่อทดสอบซ้ำกับผู้เล่นจริง กรุณาใช้ชื่ออื่น' }, 409);
      rosters.push(r);
    }
    const writes = [];
    for (const r of rosters) {
      const existing = r.state.players.find(p => p.id === playerId);
      let rosterChanged = false;
      if (existing) {
        if (existing.name !== name || existing.gender !== gender || existing.lv !== lv) {
          existing.name = name;
          existing.gender = gender;
          existing.lv = lv;
          rosterChanged = true;
        }
      } else {
        if (r.state.players.length >= 200)
          return json({ error: 'รายชื่อผู้เล่นเต็ม ไม่สามารถเพิ่มบัญชีทดสอบได้' }, 409);
        r.state.players.push({ id: playerId, name, thai: '', lv, gender });
        rosterChanged = true;
      }
      if (rosterChanged) {
        const payload = JSON.stringify(r.state);
        writes.push(
          r.row
            ? env.DB.prepare(
                `UPDATE ${r.table} SET payload=?,revision=revision+1,updated_at=? WHERE id=1 AND revision=?`,
              ).bind(payload, nowIso, r.row.revision)
            : env.DB.prepare(`INSERT INTO ${r.table} VALUES(1,1,?,?)`).bind(payload, nowIso),
        );
      }
      writes.push(
        env.DB.prepare(
          "INSERT INTO member_links VALUES(?,?,?,?,?,'approved',?) ON CONFLICT(user_id,club) DO UPDATE SET player_id=excluded.player_id,name=excluded.name,kind=excluded.kind,status=excluded.status,created_at=excluded.created_at",
        ).bind(userId, r.club, playerId, name, 'existing', nowIso),
      );
    }
    if (admin)
      writes.push(
        env.DB.prepare('INSERT OR IGNORE INTO member_admins VALUES(?,?)').bind(userId, nowIso),
      );
    else writes.push(env.DB.prepare('DELETE FROM member_admins WHERE user_id=?').bind(userId));
    await env.DB.batch(writes);
  }

  const old = readCookie(req, '__Host-sena-member');
  if (/^[a-f0-9]{64}$/.test(old))
    await env.DB.prepare('DELETE FROM member_sessions WHERE token_hash=?')
      .bind(await sha256Hex(old))
      .run();
  await env.DB.prepare('DELETE FROM member_sessions WHERE expires_at<=?').bind(Date.now()).run();
  const token = random();
  await env.DB.prepare('INSERT INTO member_sessions VALUES(?,?,?)')
    .bind(await sha256Hex(token), userId, Date.now() + STAGING_SESSION_MS)
    .run();

  return json(
    {
      ok: true,
      slot,
      userId,
      playerId: unlinked ? null : playerId,
      name,
      admin: !unlinked && admin,
      unlinked,
      expiresInSeconds: STAGING_SESSION_MS / 1000,
    },
    200,
    { 'Set-Cookie': stagingSessionCookie(token) },
  );
}

async function handleStagingCleanup(req, env, isKeyAdmin) {
  const parsed = await readJsonBody(req, 4096, true);
  if (parsed.error) return parsed.error;
  const { input } = parsed;
  const denied = await verifyStagingAccess(req, env, input, isKeyAdmin);
  if (denied) return denied;

  let slots = [1, 2, 3, 4, 5, 6, 7, 8, 9];
  if (input.slots !== undefined) {
    if (!Array.isArray(input.slots) || !input.slots.length || input.slots.length > 9)
      return json({ error: 'slots ต้องเป็นรายการเลข 1-9' }, 400);
    const unique = [];
    for (const s of input.slots) {
      const n = parseSlot(s, null);
      if (!n) return json({ error: 'slots ต้องเป็นรายการเลข 1-9' }, 400);
      if (!unique.includes(n)) unique.push(n);
    }
    slots = unique;
  }
  const removeFromRoster = Boolean(input.removeFromRoster);
  await prepareMembers(env.DB);
  const writes = [];
  for (const s of slots) {
    const uid = stagingSlotUserId(s);
    writes.push(
      env.DB.prepare('DELETE FROM member_sessions WHERE user_id=?').bind(uid),
      env.DB.prepare('DELETE FROM member_admins WHERE user_id=?').bind(uid),
      env.DB.prepare('DELETE FROM member_links WHERE user_id=?').bind(uid),
      env.DB.prepare('DELETE FROM member_profiles WHERE user_id=?').bind(uid),
    );
  }
  await env.DB.batch(writes);

  const removedFromRoster = [];
  if (removeFromRoster) {
    const targetIds = new Set(slots.map(stagingSlotPlayerId));
    const nowIso = new Date().toISOString();
    for (const c of CLUB_IDS) {
      const r = await readClubState(env.DB, c);
      if (!r.row) continue;
      const inResult = new Set();
      if (r.state.result) {
        for (const m of r.state.result.schedule || [])
          for (const id of m.ids || []) inResult.add(id);
        for (const id of Object.keys(r.state.result.counts || {})) inResult.add(id);
      }
      const removable = new Set([...targetIds].filter(id => !inResult.has(id)));
      const before = r.state.players.length;
      r.state.players = r.state.players.filter(p => !removable.has(p.id));
      if (r.state.players.length === before) continue;
      r.state.selected = (r.state.selected || []).filter(id => !removable.has(id));
      r.state.locks = (r.state.locks || []).filter(
        l => !(Array.isArray(l?.ids) && l.ids.some(id => removable.has(id))),
      );
      await env.DB.prepare(
        `UPDATE ${r.table} SET payload=?,revision=revision+1,updated_at=? WHERE id=1 AND revision=?`,
      )
        .bind(JSON.stringify(r.state), nowIso, r.row.revision)
        .run();
      removedFromRoster.push(c);
    }
  }

  const headers = {};
  const current = readCookie(req, '__Host-sena-member');
  if (/^[a-f0-9]{64}$/.test(current)) {
    const alive = await env.DB.prepare('SELECT 1 FROM member_sessions WHERE token_hash=?')
      .bind(await sha256Hex(current))
      .first();
    if (!alive) headers['Set-Cookie'] = stagingSessionCookie('');
  }
  return json({ ok: true, cleanedSlots: slots, removedFromRoster }, 200, headers);
}

async function handleStagingSimulate(req, env, club, isKeyAdmin) {
  const parsed = await readJsonBody(req, 8192, false);
  if (parsed.error) return parsed.error;
  const { input } = parsed;
  const denied = await verifyStagingAccess(req, env, input, isKeyAdmin);
  if (denied) return denied;

  const hasText = typeof input.text === 'string' && input.text.trim().length > 0;
  const hasPostback = typeof input.postback === 'string' && input.postback.trim().length > 0;
  if (!hasText && !hasPostback)
    return json({ error: 'กรุณาระบุ text หรือ postback สำหรับจำลองคำสั่ง Badbot' }, 400);
  if (hasText && input.text.length > 2000) return json({ error: 'ข้อความยาวเกินไป' }, 400);
  if (hasPostback && input.postback.length > 300) return json({ error: 'postback ยาวเกินไป' }, 400);

  const slot = parseSlot(input.slot, 1);
  if (!slot) return json({ error: 'slot ต้องเป็นเลข 1-9' }, 400);

  let groupId = null;
  if (input.groupId !== undefined) {
    if (typeof input.groupId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(input.groupId))
      return json({ error: 'groupId ไม่ถูกต้อง' }, 400);
    groupId = input.groupId;
  } else {
    await env.DB.prepare(SQL.lineGroups).run();
    const row =
      (await env.DB.prepare(
        'SELECT group_id FROM line_groups WHERE club=? AND group_id IS NOT NULL',
      )
        .bind(club)
        .first()) ||
      (await env.DB.prepare(
        'SELECT group_id FROM line_groups WHERE group_id IS NOT NULL LIMIT 1',
      ).first());
    groupId = row?.group_id || 'C_staging_sim_group';
  }

  const event = {
    type: hasPostback ? 'postback' : 'message',
    replyToken: 'staging-sim-' + crypto.randomUUID(),
    timestamp: Date.now(),
    source: { type: 'group', groupId, userId: stagingSlotUserId(slot) },
    ...(hasPostback
      ? { postback: { data: input.postback } }
      : { message: { id: 'sim-' + crypto.randomUUID(), type: 'text', text: input.text } }),
  };

  const sim = await simulateGroupCommand(event, env, {
    consumeNotice: Boolean(input.consumeNotice),
    allowUnpaired: true,
  });

  let validation = null;
  if (input.validate) {
    if (!env.LINE_CHANNEL_ACCESS_TOKEN)
      validation = { skipped: true, reason: 'missing_access_token' };
    else if (!sim.messages.length) validation = { skipped: true, reason: 'no_messages' };
    else {
      try {
        const res = await fetch('https://api.line.me/v2/bot/message/validate/reply', {
          method: 'POST',
          headers: {
            Authorization: 'Bearer ' + env.LINE_CHANNEL_ACCESS_TOKEN,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ messages: sim.messages }),
          signal: AbortSignal.timeout(10000),
        });
        validation = { ok: res.ok, status: res.status };
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          if (data.message) validation.message = String(data.message).slice(0, 240);
          if (Array.isArray(data.details)) validation.details = data.details.slice(0, 10);
        }
      } catch {
        validation = { ok: false, status: 0, message: 'ติดต่อ LINE Validate API ไม่สำเร็จ' };
      }
    }
  }

  const mentionCount = sim.messages.reduce(
    (n, m) => n + Object.values(m.substitution || {}).filter(v => v.type === 'mention').length,
    0,
  );
  // Redact any real member LINE userIds before returning simulation output.
  const safeMessages = sim.messages.length ? redactedMentionPayload(sim.messages).messages : [];

  return json({
    ok: true,
    matched: sim.matched,
    handled: Boolean(sim.handled),
    pairedGroup: sim.pairedGroup,
    action: sim.action,
    notice: sim.notice,
    messageTypes: sim.messages.map(m => m.type),
    mentionCount,
    messages: safeMessages,
    mentionDiagnostics: sim.mentionDiagnostics,
    ...(validation ? { validation } : {}),
  });
}

const STAGING_TEST_HTML = `<!doctype html>
<html lang="th">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="theme-color" content="#153b32">
<title>Staging Test Panel — SENA Court</title>
<script src="/env-badge.js"></script>
<style>
  body { font-family: system-ui, -apple-system, sans-serif; margin: 0; padding: 16px; background: #f6f7f9; color: #1f2937; }
  main { max-width: 560px; margin: 0 auto; display: grid; gap: 14px; }
  section { background: #fff; border: 1px solid #e5e7eb; border-radius: 12px; padding: 14px; display: grid; gap: 10px; }
  h1 { font-size: 1.2rem; margin: 0; }
  h2 { font-size: 1rem; margin: 0; }
  label { display: grid; gap: 4px; font-size: .9rem; }
  .row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
  .row label { display: inline-flex; align-items: center; gap: 6px; }
  input, select, button { font: inherit; padding: 8px 10px; border-radius: 8px; border: 1px solid #cbd5e1; }
  button { background: #153b32; color: #fff; border-color: #153b32; cursor: pointer; font-weight: 600; }
  button.secondary { background: #fff; color: #153b32; }
  button.danger { background: #b91c1c; border-color: #b91c1c; }
  pre { margin: 0; padding: 10px; background: #0f172a; color: #e2e8f0; border-radius: 8px; overflow: auto; font-size: 12px; max-height: 300px; }
  a.link-btn { display: inline-block; padding: 8px 12px; border-radius: 8px; background: #ecfdf5; color: #065f46; text-decoration: none; font-weight: 600; border: 1px solid #a7f3d0; }
  .muted { color: #64748b; font-size: .85rem; }
</style>
</head>
<body>
<main>
  <h1>🧪 Staging Test Panel</h1>
  <section>
    <h2>สถานะปัจจุบัน</h2>
    <div id="statusText" class="muted">กำลังตรวจสถานะ...</div>
    <div class="row">
      <a class="link-btn" href="/court.html">เปิดหน้าก๊วน (/court.html)</a>
      <a class="link-btn" href="/billing.html">เปิดหน้าบิล (/billing.html)</a>
      <a class="link-btn" href="/liff.html">เปิดหน้า LIFF (/liff.html)</a>
    </div>
    <label>รหัส ADMIN_KEY ของ staging (เว้นว่างได้ถ้าล็อกอินผู้จัดไว้แล้ว)
      <input id="adminKey" type="password" autocomplete="off" placeholder="กรอก ADMIN_KEY ของ staging">
    </label>
  </section>

  <section>
    <h2>1. ล็อกอินบัญชีทดสอบ (Slot 1–9)</h2>
    <div class="row">
      <button type="button" id="quickAdmin">เข้าเป็น Test Admin 1</button>
      <button type="button" id="quickPlayer" class="secondary">เข้าเป็น Test Player 2</button>
      <button type="button" id="quickUnlinked" class="secondary">เข้าแบบยังไม่ผูกชื่อ (Slot 3)</button>
    </div>
    <div class="row">
      <label>Slot <select id="slot"><option>1</option><option>2</option><option>3</option><option>4</option><option>5</option><option>6</option><option>7</option><option>8</option><option>9</option></select></label>
      <label>เพศ <select id="gender"><option value="M">M</option><option value="F">F</option></select></label>
    </div>
    <label>ชื่อทดสอบ (เว้นว่างใช้ค่าเริ่มต้น)
      <input id="testName" type="text" maxlength="30" placeholder="เช่น Test Player 2">
    </label>
    <div class="row">
      <label><input id="isAdmin" type="checkbox"> สิทธิ์ผู้จัด (admin)</label>
      <label><input id="isUnlinked" type="checkbox"> ยังไม่ผูกชื่อ (unlinked)</label>
    </div>
    <button type="button" id="customLogin">ล็อกอินตามค่าที่กรอก</button>
    <pre id="loginOut">{}</pre>
  </section>

  <section>
    <h2>2. จำลองคำสั่ง Badbot</h2>
    <label>ข้อความ (เช่น badbot, badbot bill หรือ notice ที่มี #xxxxx)
      <input id="simText" type="text" value="badbot">
    </label>
    <label>หรือ Postback (เช่น badbot:roster:sena)
      <input id="simPostback" type="text" placeholder="เว้นว่างถ้าใช้ข้อความด้านบน">
    </label>
    <div class="row">
      <label><input id="simConsume" type="checkbox"> ใช้รหัส #xxxxx ให้หมด (consumeNotice)</label>
      <label><input id="simValidate" type="checkbox"> ตรวจกับ LINE Validate API</label>
    </div>
    <button type="button" id="runSim">จำลองคำสั่ง Badbot</button>
    <pre id="simOut">{}</pre>
  </section>

  <section>
    <h2>3. ล้างบัญชีทดสอบ</h2>
    <div class="row">
      <label><input id="removeRoster" type="checkbox" checked> ลบชื่อ test:slot* ออกจากรายชื่อด้วย</label>
    </div>
    <button type="button" id="runCleanup" class="danger">ล้างบัญชีทดสอบ (Slot 1–9)</button>
    <pre id="cleanupOut">{}</pre>
  </section>
</main>
<script>
const $ = id => document.getElementById(id);
const keyBody = () => {
  const k = $('adminKey').value.trim();
  return k ? { key: k } : {};
};
async function refreshStatus() {
  const [m, s] = await Promise.all([
    fetch('/api/member').then(r => r.json()).catch(() => ({})),
    fetch('/api/session').then(r => r.json()).catch(() => ({})),
  ]);
  $('statusText').textContent =
    'Member: ' + (m.loggedIn ? (m.link ? m.link.name + ' (' + m.link.player_id + ')' : 'ล็อกอินแล้ว (ยังไม่ผูกชื่อ)') : 'ยังไม่ล็อกอิน') +
    ' · Admin: ' + (s.canEdit ? 'ใช่ (' + s.via + ')' : 'ไม่ใช่');
}
async function postJson(url, payload, outEl) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...keyBody(), ...payload }),
  });
  const data = await res.json().catch(() => ({}));
  outEl.textContent = 'HTTP ' + res.status + '\\n' + JSON.stringify(data, null, 2);
  await refreshStatus();
  return { status: res.status, data };
}
$('quickAdmin').onclick = () => postJson('/api/member/staging-login', { slot: 1, name: 'Test Admin 1', admin: true }, $('loginOut'));
$('quickPlayer').onclick = () => postJson('/api/member/staging-login', { slot: 2, name: 'Test Player 2', gender: 'F', admin: false }, $('loginOut'));
$('quickUnlinked').onclick = () => postJson('/api/member/staging-login', { slot: 3, unlinked: true }, $('loginOut'));
$('customLogin').onclick = () => {
  const name = $('testName').value.trim();
  postJson('/api/member/staging-login', {
    slot: Number($('slot').value),
    gender: $('gender').value,
    admin: $('isAdmin').checked,
    unlinked: $('isUnlinked').checked,
    ...(name ? { name } : {}),
  }, $('loginOut'));
};
$('runSim').onclick = () => {
  const postback = $('simPostback').value.trim();
  const text = $('simText').value.trim();
  postJson('/api/line/staging-simulate', {
    ...(postback ? { postback } : { text }),
    consumeNotice: $('simConsume').checked,
    validate: $('simValidate').checked,
  }, $('simOut'));
};
$('runCleanup').onclick = () => postJson('/api/member/staging-cleanup', { removeFromRoster: $('removeRoster').checked }, $('cleanupOut'));
refreshStatus();
</script>
</body>
</html>`;

export async function stagingToolsRoute(req, env, club, isKeyAdmin) {
  if (!stagingToolsEnabled(req, env)) return json({ error: 'Not found' }, 404);
  const path = new URL(req.url).pathname;
  if (path === '/staging-test') {
    if (req.method !== 'GET') return json({ error: 'Method not allowed' }, 405);
    return new Response(STAGING_TEST_HTML, {
      status: 200,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
        'X-Robots-Tag': 'noindex, nofollow',
      },
    });
  }
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  if (path === '/api/member/staging-login') return handleStagingLogin(req, env, isKeyAdmin);
  if (path === '/api/member/staging-cleanup') return handleStagingCleanup(req, env, isKeyAdmin);
  if (path === '/api/line/staging-simulate')
    return handleStagingSimulate(req, env, club, isKeyAdmin);
  return json({ error: 'Not found' }, 404);
}
