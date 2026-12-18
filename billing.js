import { clubOf, CLUB_IDS } from './clubs.js';
import { createNotice, noticeClub, noticeDay } from './line-notices.js';
import { logError } from './log.js';
import {
  groupMentionTarget,
  mentionNameRisk,
  planMentionMessages,
  mentionGroupMessage,
} from './line-mentions.js';
import { memberMode, memberFor, liffUrl, prepareMembers, approvedMembers } from './member.js';
import qrcode from 'qrcode-generator';
import { slipAiEnabled, checkSlip, checkSlipBatch, slipChecksFor } from './slip-check.js';
import { owedMessage } from './line-bill-card.js';
import './public/custom-split.js';
import { SLIPS_SQL, SQL } from './schema.js';

const day = 86400000;
const maxSlipBytes = 1024 * 1024;
// Slip storage cap in MB (env SLIP_STORAGE_MB). The default leaves room under the
// 500 MB per-database limit of Cloudflare's free D1 plan for indexes and overhead.
const DEFAULT_SLIP_STORAGE_MB = 400;
export const slipLimitBytes = env => {
  const mb = Number(env?.SLIP_STORAGE_MB);
  return (Number.isInteger(mb) && mb >= 1 && mb <= 10000 ? mb : DEFAULT_SLIP_STORAGE_MB) * 1e6;
};
// How long slips are kept: a paid-in-full or cancelled bill keeps them 30 days; a
// cancelled bill from before `cancelledAt` was recorded counts from its date (60 days);
// in a bill still open because someone never paid, a paid row keeps its slip 60 days.
const KEEP_CLOSED_DAYS = 30,
  KEEP_CANCELLED_DAYS = 30,
  KEEP_OLD_CANCELLED_DAYS = 60,
  KEEP_PAID_ROW_DAYS = 60;
const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const idPattern = /^[a-f0-9]{32}$/;
const tokenPattern = /^[a-f0-9]{64}$/;
const promptPayPattern = /^0[0-9]{9}$|^[0-9]{13}$/;
const clubName = club => clubOf(club).label;
const money = cents => (cents / 100).toLocaleString('th-TH', { maximumFractionDigits: 2 });
const clean = value => (typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '');
const json = (value, status = 200) =>
  Response.json(value, {
    status,
    headers: { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' },
  });
const fail = (message, status = 400) => json({ error: message }, status);
const randomId = () => crypto.randomUUID().replaceAll('-', '');
const token = () => randomId() + randomId();
// Encode all 128 bits of the existing bill ID; no lookup table or truncation.
const billCode = id =>
  btoa(String.fromCharCode(...id.match(/../g).map(byte => parseInt(byte, 16))))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');
const billLink = (origin, bill) => new URL('/b/' + billCode(bill.id), origin).href;
export function billIdFromCode(code) {
  if (!/^[A-Za-z0-9_-]{22}$/.test(code)) return null;
  const id = Array.from(atob(code.replaceAll('-', '+').replaceAll('_', '/') + '=='), byte =>
    byte.charCodeAt(0).toString(16).padStart(2, '0'),
  ).join('');
  return billCode(id) === code ? id : null;
}
// Keep the first bill's date key intact; supplemental bills append a unique suffix.
const billDate = bill => bill.session_date.slice(0, 10);
// The short tag after a bill's date: a custom bill shows its own title, a second
// badminton bill on the same day shows "บิลเพิ่มเติม", the first bill shows nothing.
const billTag = bill =>
  bill.kind === 'custom' ? bill.title : bill.session_date.length > 10 ? 'บิลเพิ่มเติม' : '';
const tagSuffix = bill => (billTag(bill) ? ' · ' + billTag(bill) : '');
const displayDate = date =>
  new Intl.DateTimeFormat('th-TH', {
    dateStyle: 'medium',
    timeZone: 'Asia/Bangkok',
  }).format(new Date(date + 'T12:00:00+07:00'));

export function promptPayPayload(number, amount) {
  if (!/^(?:0[0-9]{9}|[0-9]{13})$/.test(number) || !Number.isSafeInteger(amount) || amount <= 0)
    return null;
  const field = (id, value) => id + String(value.length).padStart(2, '0') + value;
  const account =
    field('00', 'A000000677010111') +
    (number.length === 10 ? field('01', '0066' + number.slice(1)) : field('02', number));
  const payload =
    field('00', '01') +
    field('01', '12') +
    field('29', account) +
    field('53', '764') +
    field('54', (amount / 100).toFixed(2)) +
    field('58', 'TH') +
    '6304';
  let crc = 0xffff;
  for (const c of payload) {
    crc ^= c.charCodeAt(0) << 8;
    for (let bit = 0; bit < 8; bit++) crc = ((crc << 1) ^ (crc & 0x8000 ? 0x1021 : 0)) & 0xffff;
  }
  return payload + crc.toString(16).padStart(4, '0').toUpperCase();
}

async function prepare(db) {
  await db.prepare(SQL.bills).run();
  // Bills are never deleted, so these keep the hot reads from growing with history:
  // the organizer list (same ORDER BY expressions, no full sort) and the open-bill
  // lookups behind LINE replies (closed bills are skipped instead of scanned).
  // Only a speed-up: if one cannot be built the queries still work, so log and go on.
  for (const sql of [SQL.billsListIndex, SQL.billsOpenIndex])
    try {
      await db.prepare(sql).run();
    } catch (error) {
      logError('billing:index', error);
    }
}
export { prepare as prepareBills };
async function prepareSlips(db) {
  await db.prepare(SLIPS_SQL.billSlips).run();
  await db.prepare(SLIPS_SQL.billSlipsBillIndex).run();
}
async function readBill(db, id) {
  const row = await db.prepare('SELECT * FROM bills WHERE id=?').bind(id).first();
  return row ? { ...row, ...JSON.parse(row.payload) } : null;
}
async function promptPaySettings(db) {
  await db.prepare(SQL.billingSettings).run();
  return await db.prepare('SELECT promptpay FROM billing_settings WHERE id=1').first();
}
async function prepareMemberPromptPay(db) {
  await db.prepare(SQL.memberPromptPay).run();
}
async function getMemberPromptPay(db, userId) {
  if (!userId) return '';
  await prepareMemberPromptPay(db);
  const row = await db
    .prepare('SELECT promptpay FROM member_promptpay WHERE user_id=?')
    .bind(userId)
    .first();
  return row?.promptpay || '';
}
async function saveMemberPromptPay(db, userId, promptpay) {
  if (!userId || !promptPayPattern.test(promptpay || '')) return;
  await prepareMemberPromptPay(db);
  await db
    .prepare(
      'INSERT INTO member_promptpay (user_id, promptpay, updated_at) VALUES (?,?,?) ON CONFLICT(user_id) DO UPDATE SET promptpay=excluded.promptpay, updated_at=excluded.updated_at',
    )
    .bind(userId, promptpay, new Date().toISOString())
    .run();
}
async function updateBill(db, bill, payload) {
  const result = await db
    .prepare(
      'UPDATE bills SET payload=?, revision=revision+1, closed_at=? WHERE id=? AND revision=?',
    )
    .bind(
      JSON.stringify(payload),
      payload.payers.every(p => p.status === 'paid') ? (bill.closed_at ?? Date.now()) : null,
      bill.id,
      bill.revision,
    )
    .run();
  return Boolean(result.meta.changes);
}
const paidCount = bill => bill.payers.filter(p => p.status === 'paid').length;
// Has anyone really paid or submitted? The organizer's own row on a custom bill is
// recorded as paid from the start (method 'owner') and never counts.
const started = p => p.method !== 'owner' && Boolean(p.submittedAt || p.status === 'paid');
// A bill line can cover several people (a guest or friend paid with the host), so
// LINE messages count people, not lines: "11/12 คน" matches who actually played.
const peopleIn = payers =>
  payers.reduce((n, p) => n + Math.max(1, Array.isArray(p.shares) ? p.shares.length : 1), 0);
const paidPeople = bill => peopleIn(bill.payers.filter(p => p.status === 'paid'));
const outstanding = bill =>
  bill.payers.reduce((total, p) => total + (p.status === 'paid' ? 0 : p.amount), 0);
function summary(bill) {
  return {
    id: bill.id,
    club: bill.club,
    date: billDate(bill),
    total: bill.total,
    additional: bill.kind !== 'custom' && bill.session_date.length > 10,
    ...(bill.kind === 'custom' ? { kind: 'custom', title: bill.title } : {}),
    collection: bill.payers.reduce((total, p) => total + p.amount, 0),
    count: bill.payers.length,
    paid: paidCount(bill),
    outstanding: outstanding(bill),
    cancelled: Boolean(bill.cancelled),
  };
}
function paymentView(p, privateView, admin, slipsRemoved) {
  const { id, name, amount, status, shares, note, paidAt, slipKey } = p;
  return {
    id,
    name,
    amount,
    status,
    shares: shares.length,
    ...(p.method ? { method: p.method } : {}),
    ...(privateView
      ? {
          names: shares.map(x => x.name),
          note,
          paidAt,
          hasSlip: Boolean(slipKey) && !slipsRemoved && !p.slipGone,
          ...(p.bundle ? { bundle: { count: p.bundle.count, total: p.bundle.total } } : {}),
          ...(slipKey && (slipsRemoved || p.slipGone) ? { slipExpired: true } : {}),
        }
      : {}),
    ...(admin
      ? {
          token: p.token,
          payerKey: p.payerKey,
          receiptId: p.slipKey?.split('/').at(-1),
          withdrawals: shares
            .filter(s => s.withdrawnAt)
            .map(({ name, withdrawnAt, lateCancellation }) => ({
              name,
              withdrawnAt,
              lateCancellation,
            })),
        }
      : {}),
  };
}
function billView(bill, admin, payer) {
  return {
    ...summary(bill),
    // Payment terms have their own revision so other payers' updates do not invalidate this QR.
    paymentRevision: bill.paymentRevision ?? 0,
    court: bill.court,
    shuttle: bill.shuttle,
    people: bill.people,
    ...(bill.kind === 'custom'
      ? { mode: bill.mode, items: bill.items, receiver: bill.receiver }
      : bill.receiver
        ? { receiver: bill.receiver }
        : {}),
    ...(admin || (!bill.cancelled && (payer || promptPayPattern.test(bill.transfer)))
      ? { transfer: bill.transfer }
      : {}),
    ...(admin
      ? {
          revision: bill.revision,
          editable: !bill.cancelled && !bill.payers.some(started),
          canUndoCash: !bill.cancelled && !bill.slips_removed,
          ...(bill.kind === 'custom' ? { draft: bill.draft } : {}),
        }
      : {}),
    payers: (payer ? [payer] : bill.payers).map(p =>
      paymentView(p, admin || Boolean(payer), admin, bill.slips_removed),
    ),
  };
}
const paymentRevisionMatches = (url, bill) =>
  url.searchParams.get('paymentRevision') === String(bill.paymentRevision ?? 0);
function validDate(date) {
  if (typeof date !== 'string' || !datePattern.test(date)) return false;
  const parsed = new Date(date + 'T00:00:00Z');
  return Number.isFinite(+parsed) && parsed.toISOString().slice(0, 10) === date;
}
function readDraft(input) {
  const { date, court, shuttle, attendees } = input;
  const transfer = typeof input.transfer === 'string' ? input.transfer.trim() : '';
  if (
    !validDate(date) ||
    ![court, shuttle].every(n => Number.isSafeInteger(n) && n >= 0 && n <= 100000000) ||
    court + shuttle < 1 ||
    !promptPayPattern.test(transfer) ||
    !Array.isArray(attendees) ||
    !attendees.length ||
    attendees.length > 200 ||
    court + shuttle < attendees.length
  )
    return null;
  const people = [];
  const keys = new Set();
  for (const item of attendees) {
    const name = clean(item?.name),
      payer = clean(item?.payer),
      payerKey = clean(item?.payerKey);
    if (
      !name ||
      !payer ||
      !payerKey ||
      name.length > 100 ||
      payer.length > 100 ||
      payerKey.length > 220
    )
      return null;
    const key = payerKey + '\n' + name.normalize('NFC').toLowerCase();
    if (keys.has(key)) return null;
    keys.add(key);
    if (
      item.withdrawnAt !== undefined &&
      (typeof item.withdrawnAt !== 'string' ||
        !Number.isFinite(Date.parse(item.withdrawnAt)) ||
        typeof item.lateCancellation !== 'boolean')
    )
      return null;
    people.push({
      name,
      payer,
      payerKey,
      ...(item.withdrawnAt
        ? {
            withdrawnAt: new Date(item.withdrawnAt).toISOString(),
            lateCancellation: item.lateCancellation,
          }
        : {}),
    });
  }
  return { date, court, shuttle, transfer, people };
}
function splitBill(draft, existing = [], receiver = null) {
  const total = draft.court + draft.shuttle;
  const each = Math.floor(total / draft.people.length),
    remainder = total % draft.people.length;
  const byPayer = new Map();
  const previous = new Map(existing.map(p => [p.payerKey, p]));
  for (const [i, person] of draft.people.entries()) {
    let p = byPayer.get(person.payerKey);
    if (!p) {
      const old = previous.get(person.payerKey);
      const isOwner = Boolean(receiver) && person.payerKey === receiver;
      p = {
        id: old?.id ?? randomId(),
        token: old?.token ?? token(),
        payerKey: person.payerKey,
        name: person.payer,
        shares: [],
        amount: 0,
        ...(isOwner
          ? { status: 'paid', method: 'owner', paidAt: new Date().toISOString() }
          : { status: 'unpaid' }),
      };
      byPayer.set(person.payerKey, p);
    }
    const amount = each + Number(i < remainder);
    p.shares.push({
      name: person.name,
      amount,
      ...(person.withdrawnAt
        ? { withdrawnAt: person.withdrawnAt, lateCancellation: person.lateCancellation }
        : {}),
    });
  }
  for (const p of byPayer.values())
    p.amount = Math.ceil((total * p.shares.length) / (100 * draft.people.length)) * 100;
  return {
    court: draft.court,
    shuttle: draft.shuttle,
    total,
    transfer: draft.transfer,
    people: draft.people.length,
    ...(receiver ? { receiver } : {}),
    payers: [...byPayer.values()],
  };
}
async function recentSessions(db, club) {
  const table = clubOf(club).stateTable;
  // Both existence checks in one read, then both documents together.
  const tables = new Set(
    (
      await db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('booking_clubs', ?)",
        )
        .bind(table)
        .all()
    ).results.map(r => r.name),
  );
  if (!tables.has('booking_clubs')) return [];
  const [doc, roster] = await Promise.all([
    db.prepare('SELECT payload FROM booking_clubs WHERE club=?').bind(club).first(),
    tables.has(table) ? db.prepare(`SELECT payload FROM ${table} WHERE id=1`).first() : null,
  ]);
  if (!doc) return [];
  const players = new Map(
    (roster ? JSON.parse(roster.payload).players : []).map(p => [p.id, p.name]),
  );
  return JSON.parse(doc.payload)
    .sessions.filter(s => !s.skipped && (s.registrations.length || s.withdrawals?.length))
    .sort((a, b) => b.date.localeCompare(a.date))
    .map(s => {
      const attendees = s.registrations
        .map((r, i) => {
          const host = r.guest?.hostId || r.invitedBy || r.playerId,
            payer = players.get(host);
          return payer
            ? {
                name: r.guest?.name || players.get(r.playerId) || payer,
                payer,
                payerKey: 'member:' + host,
                guest: Boolean(r.guest),
                friend: Boolean(r.invitedBy),
                attended: i < s.capacity,
              }
            : null;
        })
        .filter(Boolean);
      const key = p => p.payerKey + '\n' + p.name.normalize('NFC').toLowerCase();
      const active = new Set(attendees.map(key)),
        activeMembers = new Set(s.registrations.filter(r => !r.guest).map(r => r.playerId)),
        activeGuests = new Set(
          s.registrations
            .filter(r => r.guest)
            .map(
              r => 'member:' + r.guest.hostId + '\n' + r.guest.name.normalize('NFC').toLowerCase(),
            ),
        ),
        withdrawals = new Map();
      for (const r of s.withdrawals ?? []) {
        const person = {
          name: r.name,
          payer: players.get(r.payerKey.slice('member:'.length)) || r.payer,
          payerKey: r.payerKey,
          guest: r.guest,
          friend: Boolean(r.invitedBy),
          attended: false,
          withdrawnAt: r.cancelledAt,
          lateCancellation: r.lateCancellation,
        };
        const identity = r.guest ? key(person) : r.playerId;
        if (
          !active.has(key(person)) &&
          !(r.guest ? activeGuests.has(key(person)) : activeMembers.has(r.playerId))
        )
          withdrawals.set(identity, person);
      }
      return {
        date: s.date,
        time: s.start + '–' + s.end,
        attendees,
        withdrawals: [...withdrawals.values()],
      };
    });
}
async function readLimitedJson(req) {
  const bytes = await readLimited(req, 128 * 1024);
  if (!bytes) return null;
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
}
async function readLimited(req, max) {
  if (!req.body || Number(req.headers.get('Content-Length')) > max) return null;
  const reader = req.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > max) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}
function imageType(bytes) {
  if (bytes.length < 12) return null;
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'image/jpeg';
  if ([137, 80, 78, 71, 13, 10, 26, 10].every((n, i) => bytes[i] === n)) return 'image/png';
  const text = new TextDecoder();
  if (text.decode(bytes.subarray(0, 4)) === 'RIFF' && text.decode(bytes.subarray(8, 12)) === 'WEBP')
    return 'image/webp';
  return null;
}

// Slip checks are best-effort extras: run them after the response when the
// runtime offers waitUntil, and never let them fail the request.
const background = (ctx, work) => (ctx?.waitUntil ? ctx.waitUntil(work) : void work);

// ---- custom bills (not tied to a badminton session) ----
const MAX_OPEN_CUSTOM = 5;
const thaiDay = (offsetDays = 0) =>
  new Date(Date.now() + 7 * 3600000 + offsetDays * day).toISOString().slice(0, 10);
// Everything the form may send is re-derived here: member names come from the roster,
// never from the client, and every member must be an approved LINE member of this club.
function readCustomInput(input, members, { editing = false } = {}) {
  const bad = message => ({ error: message });
  if (!input || typeof input !== 'object') return bad('ข้อมูลบิลไม่ถูกต้อง');
  const title = clean(input.title),
    transfer = typeof input.transfer === 'string' ? input.transfer.trim() : '';
  if (!title || title.length > 40) return bad('ชื่อบิลต้องยาว 1–40 ตัวอักษร');
  if (
    !validDate(input.date) ||
    (!editing && (input.date < thaiDay(-30) || input.date > thaiDay(1)))
  )
    return bad('วันที่ต้องอยู่ในช่วง 30 วันที่ผ่านมาถึงพรุ่งนี้');
  if (!promptPayPattern.test(transfer))
    return bad(
      'กรุณาใส่พร้อมเพย์เท่านั้น: เบอร์โทร 10 หลัก (ขึ้นต้น 0) หรือเลขบัตรประชาชน 13 หลัก ไม่รับเลขบัญชีธนาคาร',
    );
  if (!Array.isArray(input.people) || input.people.length > 40)
    return bad('รายชื่อผู้ร่วมจ่ายไม่ถูกต้อง');
  const byKey = new Map(members.map(m => [`member:${m.playerId}`, m]));
  const people = [],
    seenMembers = new Set(),
    seenNames = new Set();
  const seeName = name => {
    const key = name.normalize('NFC').toLowerCase();
    if (seenNames.has(key)) return false;
    seenNames.add(key);
    return true;
  };
  for (const item of input.people) {
    if (item?.guestOf !== undefined) continue;
    const member = typeof item?.payerKey === 'string' ? byKey.get(item.payerKey) : null;
    if (!member || seenMembers.has(item.payerKey))
      return bad('มีผู้ร่วมจ่ายที่ไม่ใช่สมาชิกที่ผูก LINE หรือเลือกซ้ำ');
    seenMembers.add(item.payerKey);
    if (!seeName(member.name)) return bad('ชื่อซ้ำกันในบิล: ' + member.name);
  }
  // Keep the client's order (it decides who gets the odd satang), members and guests alike.
  seenNames.clear();
  for (const item of input.people) {
    if (item?.guestOf !== undefined) {
      const name = clean(item.name);
      if (!name || name.length > 40) return bad('ชื่อ guest ต้องยาว 1–40 ตัวอักษร');
      if (typeof item.guestOf !== 'string' || !seenMembers.has(item.guestOf))
        return bad('guest "' + name + '" ต้องมากับสมาชิกที่ร่วมจ่ายในบิล');
      if (!seeName(name)) return bad('ชื่อซ้ำกันในบิล: ' + name);
      people.push({ name, payerKey: item.guestOf, guest: true });
    } else {
      const member = byKey.get(item.payerKey);
      seeName(member.name);
      people.push({ name: member.name, payerKey: item.payerKey });
    }
  }
  const draft = { mode: input.mode, people, receiver: input.receiver };
  if (input.mode === 'even') draft.total = input.total;
  else if (input.mode === 'manual') draft.amounts = input.amounts;
  else if (input.mode === 'items')
    draft.items = Array.isArray(input.items)
      ? input.items.map(i => ({ name: clean(i?.name), price: i?.price, people: i?.people }))
      : input.items;
  const split = globalThis.SenaCustomSplit.split(draft);
  if (split.error) return bad(split.error);
  return { title, transfer, date: input.date, draft, split };
}
function customPayers(split, existing = []) {
  const previous = new Map(existing.map(p => [p.payerKey, p]));
  return split.payers.map(row => {
    const old = previous.get(row.payerKey);
    return {
      id: old?.id ?? randomId(),
      token: old?.token ?? token(),
      payerKey: row.payerKey,
      name: row.name,
      shares: row.shares,
      amount: row.amount,
      ...(row.owner
        ? { status: 'paid', method: 'owner', paidAt: new Date().toISOString() }
        : { status: 'unpaid' }),
    };
  });
}
const customItems = draft =>
  draft.mode === 'items'
    ? draft.items.map(i => ({
        name: i.name,
        price: i.price,
        names: i.people.map(index => draft.people[index].name),
      }))
    : undefined;
// Recalculate an unpaid custom bill from the same form fields; payer ids and pay links
// stay the same for anyone still in the bill. Only the title and PromptPay may change
// besides the split: the date and the creator are fixed.
async function editCustom(env, bill, payload, input, member = null) {
  if (input?.revision !== bill.revision) return fail('ข้อมูลบิลเปลี่ยนแล้ว กรุณาโหลดใหม่', 409);
  const read = readCustomInput(
    { ...input, date: billDate(bill) },
    await approvedMembers(env.DB, bill.club),
    { editing: true },
  );
  if (read.error) return fail(read.error);
  const { items: _old, ...rest } = payload;
  const next = {
    ...rest,
    paymentRevision: bill.revision + 1,
    title: read.title,
    mode: read.draft.mode,
    total: read.split.total,
    transfer: read.transfer,
    people: read.draft.people.length,
    receiver: read.draft.receiver,
    draft: read.draft,
    ...(customItems(read.draft) ? { items: customItems(read.draft) } : {}),
    payers: customPayers(read.split, bill.payers),
  };
  if (!(await updateBill(env.DB, bill, next))) return fail('บิลเปลี่ยนแล้ว กรุณาโหลดใหม่', 409);
  if (
    member?.userId &&
    member?.link?.status === 'approved' &&
    read.draft.receiver === 'member:' + member.link.player_id
  )
    await saveMemberPromptPay(env.DB, member.userId, read.transfer);
  return json({
    ok: true,
    notice: await codedNotice(
      env,
      `✏️ บิล ${billLabel({ ...bill, title: next.title })} แก้ยอดแล้ว · ${peopleIn(next.payers)} คน · รวม ${money(next.payers.reduce((total, p) => total + p.amount, 0))} บ.`,
      bill.club,
      'bill',
      { billId: bill.id },
    ),
  });
}
async function customRoute(req, env, admin, club, action) {
  const db = env.DB;
  const member = memberMode(env) ? await memberFor(req, env, club) : null;
  const approved = member?.link?.status === 'approved';
  if (!admin && !approved) return fail('กรุณาเข้าสู่ระบบ LINE ที่ผูกชื่อแล้ว', 401);
  // The member's own PromptPay (profile sheet): read it, or save a new one.
  if (action === 'mypromptpay') {
    if (!approved) return fail('กรุณาเข้าสู่ระบบ LINE ที่ผูกชื่อแล้ว', 401);
    if (req.method === 'GET')
      return json({ promptpay: await getMemberPromptPay(db, member.userId) });
    if (req.method !== 'POST') return fail('Method not allowed', 405);
    const input = await readLimitedJson(req);
    const promptpay = String(input?.promptpay ?? '').replace(/[\s-]/g, '');
    if (!promptPayPattern.test(promptpay))
      return fail(
        'กรุณาใส่พร้อมเพย์เท่านั้น: เบอร์โทร 10 หลัก (ขึ้นต้น 0) หรือเลขบัตรประชาชน 13 หลัก ไม่รับเลขบัญชีธนาคาร',
      );
    await saveMemberPromptPay(db, member.userId, promptpay);
    return json({ ok: true, promptpay });
  }
  if (action === 'people') {
    if (req.method !== 'GET') return fail('Method not allowed', 405);
    await prepareMembers(db);
    const [members, myPromptpay, bookingDoc] = await Promise.all([
      approvedMembers(db, club),
      getMemberPromptPay(db, member?.userId),
      Promise.resolve()
        .then(() => db.prepare('SELECT payload FROM booking_clubs WHERE club=?').bind(club).first())
        .catch(() => null),
    ]);
    const memberIds = new Set(members.map(m => m.playerId));
    const sessions = bookingDoc
      ? (JSON.parse(bookingDoc.payload).sessions || [])
          .filter(s => !s.skipped && s.registrations?.length)
          .sort((a, b) => b.date.localeCompare(a.date))
      : [];
    const today = thaiDay(0);
    const picked = sessions.find(s => s.date <= today) || sessions[0] || null;
    const recentKeys = picked
      ? [
          ...new Set(
            picked.registrations
              .slice(0, picked.capacity)
              .map(r => r.guest?.hostId || r.invitedBy || r.playerId)
              .filter(id => memberIds.has(id))
              .map(id => 'member:' + id),
          ),
        ]
      : [];
    return json({
      members: members
        .map(m => ({ payerKey: 'member:' + m.playerId, name: m.name }))
        .sort((a, b) => a.name.localeCompare(b.name, 'th')),
      me: approved ? 'member:' + member.link.player_id : null,
      myPromptpay,
      recentSession: recentKeys.length
        ? { date: picked.date, time: picked.start + '–' + picked.end, payerKeys: recentKeys }
        : null,
    });
  }
  await prepareMembers(db);
  const members = await approvedMembers(db, club);
  if (req.method !== 'POST') return fail('Method not allowed', 405);
  if (!env.SLIPS_DB) return fail('ยังไม่พร้อมรับสลิป กรุณาติดต่อผู้จัดระบบ', 503);
  const read = readCustomInput(await readLimitedJson(req), members);
  if (read.error) return fail(read.error);
  const createdBy = {
    userId: member?.userId ?? null,
    name: members.find(m => m.userId === member?.userId)?.name ?? 'ผู้จัด',
  };
  if (!admin) {
    const open = await db
      .prepare(
        "SELECT COUNT(*) AS n FROM bills WHERE closed_at IS NULL AND COALESCE(json_extract(payload,'$.cancelled'),0)=0 AND json_extract(payload,'$.kind')='custom' AND club=? AND json_extract(payload,'$.createdBy.userId')=?",
      )
      .bind(club, createdBy.userId)
      .first();
    if (open.n >= MAX_OPEN_CUSTOM)
      return fail(
        'มีบิลที่ยังเก็บเงินไม่ครบ ' + MAX_OPEN_CUSTOM + ' ใบแล้ว กรุณาปิดบิลเดิมก่อน',
        409,
      );
  }
  const billId = randomId(),
    dateKey = read.date + '/' + randomId();
  const payload = {
    kind: 'custom',
    title: read.title,
    mode: read.draft.mode,
    total: read.split.total,
    transfer: read.transfer,
    people: read.draft.people.length,
    receiver: read.draft.receiver,
    createdBy,
    draft: read.draft,
    ...(customItems(read.draft) ? { items: customItems(read.draft) } : {}),
    payers: customPayers(read.split),
  };
  const closedAt = payload.payers.every(p => p.status === 'paid') ? Date.now() : null;
  await db
    .prepare(
      'INSERT INTO bills (id,club,session_date,revision,payload,closed_at) VALUES (?,?,?,0,?,?)',
    )
    .bind(billId, club, dateKey, JSON.stringify(payload), closedAt)
    .run();
  if (member?.userId && approved && read.draft.receiver === 'member:' + member.link.player_id)
    await saveMemberPromptPay(db, member.userId, read.transfer);
  return json({
    id: billId,
    existing: false,
    notice: await openedNotice(env, club, dateKey, billId),
  });
}

const MAX_BATCH_BILLS = 20;
function parseBatchItems(raw) {
  if (typeof raw !== 'string' || !raw) return null;
  const parts = raw.split(',');
  if (parts.length < 2 || parts.length > MAX_BATCH_BILLS) return null;
  const items = [];
  const seen = new Set();
  for (const part of parts) {
    const [billId, payerId, amountText, revText, extra] = part.split(':');
    if (
      extra !== undefined ||
      !idPattern.test(billId || '') ||
      !idPattern.test(payerId || '') ||
      !/^\d+$/.test(amountText || '') ||
      !/^\d+$/.test(revText || '') ||
      seen.has(billId)
    )
      return null;
    seen.add(billId);
    items.push({
      billId,
      payerId,
      amount: Number(amountText),
      paymentRevision: Number(revText),
    });
  }
  return items;
}

// Combined PromptPay QR and single-slip upload across 2+ bills sharing the same PromptPay number.
async function batchRoute(req, env, club, action, ctx) {
  const db = env.DB;
  const url = new URL(req.url);
  const member = await memberFor(req, env, club);
  if (member?.link?.status !== 'approved') return fail('กรุณาเข้าสู่ระบบ LINE ที่ผูกชื่อแล้ว', 401);
  const myKey = 'member:' + member.link.player_id;
  if (action === 'qr-batch' && req.method !== 'GET') return fail('Method not allowed', 405);
  if (action === 'upload-batch' && req.method !== 'POST') return fail('Method not allowed', 405);
  const specs = parseBatchItems(url.searchParams.get('items'));
  if (!specs) return fail('รายการบิลที่เลือกไม่ถูกต้อง');
  const entries = [];
  let transfer = null;
  for (const spec of specs) {
    const bill = await readBill(db, spec.billId);
    if (!bill || bill.club !== club) return fail('ไม่พบบิลที่เลือก', 404);
    if (bill.cancelled) return fail('มีบิลที่ถูกยกเลิกแล้ว กรุณาโหลดใหม่', 409);
    const payload = JSON.parse(bill.payload);
    const target = payload.payers.find(p => p.id === spec.payerId);
    if (!target || target.payerKey !== myKey)
      return fail('รวมจ่ายได้เฉพาะบิลของตัวเอง กรุณาโหลดใหม่', 403);
    if (!['unpaid', 'rejected'].includes(target.status))
      return fail('มีบิลที่ชำระไปแล้ว กรุณาโหลดใหม่', 409);
    if (target.amount !== spec.amount || (bill.paymentRevision ?? 0) !== spec.paymentRevision)
      return fail('ข้อมูลการชำระเปลี่ยนแล้ว กรุณาอัปเดตบิลและตรวจสลิปก่อนส่งอีกครั้ง', 409);
    if (!promptPayPattern.test(bill.transfer || ''))
      return fail('มีบิลที่ไม่มีเลขพร้อมเพย์ จึงไม่สามารถรวมจ่ายได้');
    if (transfer === null) transfer = bill.transfer;
    else if (bill.transfer !== transfer)
      return fail('รวมจ่ายได้เฉพาะบิลที่ใช้เลขพร้อมเพย์เดียวกัน');
    entries.push({
      bill,
      payload,
      originalPayload: bill.payload,
      originalClosedAt: bill.closed_at,
      target,
      oldKey: target.slipKey || null,
    });
  }
  const totalAmount = entries.reduce((sum, e) => sum + e.target.amount, 0);
  if (action === 'qr-batch') {
    const qrPayload = promptPayPayload(transfer, totalAmount);
    if (!qrPayload) return fail('สร้าง QR ไม่ได้ กรุณาตรวจเลขพร้อมเพย์กับผู้จัด');
    const qr = qrcode(0, 'M');
    qr.addData(qrPayload);
    qr.make();
    return new Response(qr.createSvgTag(8, 32), {
      headers: {
        'Content-Type': 'image/svg+xml',
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  }
  const slips = env.SLIPS_DB;
  if (!slips) return fail('ระบบรับสลิปยังไม่พร้อม', 503);
  const bytes = await readLimited(req, maxSlipBytes);
  const type = bytes && imageType(bytes);
  if (!type) return fail('ใช้รูป JPG, PNG หรือ WebP ขนาดไม่เกิน 1 MB');
  await prepareSlips(slips);
  const bundleId = randomId();
  const now = Date.now();
  const insertedKeys = [];
  const limit = slipLimitBytes(env);
  for (const entry of entries) {
    const key = entry.bill.id + '/' + entry.target.id + '/' + randomId();
    const stored = await slips
      .prepare(
        `INSERT INTO bill_slips (key, bill_id, content_type, bytes, body)
   SELECT ?, ?, ?, ?, ? WHERE (SELECT COALESCE(SUM(bytes), 0) FROM bill_slips) + ? <= ?`,
      )
      .bind(key, entry.bill.id, type, bytes.length, bytes.buffer, bytes.length, limit)
      .run();
    if (!stored.meta.changes) {
      if (insertedKeys.length)
        await slips
          .prepare('DELETE FROM bill_slips WHERE key IN (' + marksFor(insertedKeys) + ')')
          .bind(...insertedKeys)
          .run()
          .catch(error => logError('billing:batch-rollback-slips', error));
      return fail('พื้นที่เก็บสลิปเต็ม กรุณาแจ้งผู้จัด', 507);
    }
    entry.key = key;
    insertedKeys.push(key);
  }
  const slipKeys = entries.map(e => e.key);
  for (const entry of entries) {
    delete entry.target.slipGone;
    Object.assign(entry.target, {
      status: 'paid',
      method: 'transfer',
      slipKey: entry.key,
      bundle: { id: bundleId, total: totalAmount, count: entries.length, slipKeys },
      note: '',
      submittedAt: now,
      paidAt: now,
    });
  }
  const updated = [];
  let conflict = false;
  for (const entry of entries) {
    if (await updateBill(db, entry.bill, entry.payload)) updated.push(entry);
    else {
      conflict = true;
      break;
    }
  }
  if (conflict) {
    for (const entry of updated) {
      await db
        .prepare(
          'UPDATE bills SET revision=revision+1,payload=?,closed_at=? WHERE id=? AND revision=?',
        )
        .bind(entry.originalPayload, entry.originalClosedAt, entry.bill.id, entry.bill.revision + 1)
        .run()
        .catch(error => logError('billing:batch-rollback-bill', error));
    }
    await slips
      .prepare('DELETE FROM bill_slips WHERE key IN (' + marksFor(insertedKeys) + ')')
      .bind(...insertedKeys)
      .run()
      .catch(error => logError('billing:batch-rollback-slips', error));
    return fail('บิลมีการเปลี่ยนแปลง กรุณาโหลดใหม่แล้วลองอีกครั้ง', 409);
  }
  if (slipAiEnabled(env)) {
    background(
      ctx,
      checkSlipBatch(env, {
        items: entries.map(e => ({ bill: e.bill, payer: e.target, slipKey: e.key })),
        bytes,
        contentType: type,
      }),
    );
    for (const entry of entries) {
      if (entry.oldKey)
        await db
          .prepare('DELETE FROM slip_checks WHERE slip_key=?')
          .bind(entry.oldKey)
          .run()
          .catch(error => logError('billing:delete-old-slip-check', error));
    }
  }
  for (const entry of entries) {
    if (entry.oldKey)
      await slips
        .prepare('DELETE FROM bill_slips WHERE key=?')
        .bind(entry.oldKey)
        .run()
        .catch(error => logError('billing:delete-old-slip', error));
  }
  return json({
    ok: true,
    count: entries.length,
    total: totalAmount,
    notice: await batchPaymentNotice(env, club, entries, totalAmount),
  });
}

export async function billingRoute(req, env, admin, club, ctx) {
  if (!env.DB) return fail('ระบบบิลยังไม่พร้อม', 503);
  const url = new URL(req.url),
    db = env.DB;
  const id = url.searchParams.get('bill');
  const action = url.searchParams.get('action');
  const supplied = req.headers.get('X-Bill-Token') || '';
  if (id && !idPattern.test(id)) return fail('ไม่พบบิล', 404);
  await prepare(db);
  if (!id && ['people', 'custom', 'mypromptpay'].includes(action))
    return await customRoute(req, env, admin, club, action);
  if (!id && ['qr-batch', 'upload-batch'].includes(action))
    return await batchRoute(req, env, club, action, ctx);
  if (!id) {
    if (!admin) return fail('กรุณาเข้าสู่ระบบผู้จัด', 401);
    const member = memberMode(env) ? await memberFor(req, env, club) : null;
    const creatorKey =
      member?.link?.status === 'approved' ? 'member:' + member.link.player_id : null;
    if (req.method === 'GET') {
      const [setting, myPromptpay] = await Promise.all([
        promptPaySettings(db),
        getMemberPromptPay(db, member?.userId),
      ]);
      const promptpay = myPromptpay || setting?.promptpay || env.BILL_PROMPTPAY || '';
      // Preview of the "clear old slips now" button: what the rules would remove today.
      if (action === 'slip-storage')
        return json({
          ...(await slipStorage(env)),
          prunable: await prunePaidSlips(env, Date.now(), { limit: 500, dryRun: true }),
        });
      if (action === 'sessions') {
        const date = url.searchParams.get('date');
        const existing = validDate(date)
          ? await db
              .prepare('SELECT id FROM bills WHERE club=? AND session_date=?')
              .bind(club, date)
              .first()
          : null;
        return json({
          existing: existing?.id,
          sessions: await recentSessions(db, club),
          storageReady: Boolean(env.SLIPS_DB),
          promptpay,
          me: creatorKey,
        });
      }
      const rows = await db
        .prepare(
          "SELECT * FROM bills WHERE club=? ORDER BY COALESCE(json_extract(payload, '$.cancelled'), 0), closed_at IS NOT NULL, session_date DESC LIMIT 200",
        )
        .bind(club)
        .all();
      const parsed = rows.results.map(r => ({ ...r, ...JSON.parse(r.payload) }));
      // AI slip checks for the bills still open (bounded), so the home list can flag them.
      const checks = new Map();
      if (slipAiEnabled(env)) {
        try {
          const keys = parsed
            .filter(b => !b.cancelled && !b.closed_at && !b.slips_removed)
            .flatMap(b =>
              b.payers
                .filter(p => !p.slipGone)
                .map(p => p.slipKey)
                .filter(Boolean),
            )
            .slice(0, 150);
          for (const [key, value] of await slipChecksFor(db, keys)) checks.set(key, value);
        } catch (error) {
          logError('billing:slip-checks', error);
        }
      }
      return json({
        bills: parsed.map(bill => {
          return {
            ...summary(bill),
            court: bill.court,
            shuttle: bill.shuttle,
            revision: bill.revision,
            payers: bill.payers.map(p => ({
              ...(p.slipKey && checks.has(p.slipKey) ? { aiCheck: checks.get(p.slipKey) } : {}),
              id: p.id,
              ...(p.slipKey ? { receiptId: p.slipKey.split('/').at(-1) } : {}),
              name: p.name,
              amount: p.amount,
              status: p.status,
              ...(p.method ? { method: p.method } : {}),
              ...(p.bundle ? { bundle: { count: p.bundle.count, total: p.bundle.total } } : {}),
              hasSlip: Boolean(p.slipKey) && !p.slipGone,
            })),
          };
        }),
        storageReady: Boolean(env.SLIPS_DB),
        slipStorage: await slipStorage(env),
        promptpay,
      });
    }
    if (req.method !== 'POST') return fail('Method not allowed', 405);
    // The organizer's "clear old slips now": the nightly rules, run at once.
    if (action === 'slip-prune') {
      if (!env.SLIPS_DB) return fail('ระบบรับสลิปยังไม่พร้อม', 503);
      const removed = await prunePaidSlips(env, Date.now(), { limit: 500 });
      return json({ ok: true, removed, ...(await slipStorage(env)) });
    }
    const input = await readLimitedJson(req);
    if (action === 'promptpay') {
      if (!promptPayPattern.test(input?.promptpay || ''))
        return fail(
          'กรุณาใส่พร้อมเพย์เท่านั้น: เบอร์โทร 10 หลัก (ขึ้นต้น 0) หรือเลขบัตรประชาชน 13 หลัก ไม่รับเลขบัญชีธนาคาร',
        );
      await promptPaySettings(db);
      await db
        .prepare(
          'INSERT INTO billing_settings (id,promptpay) VALUES (1,?) ON CONFLICT(id) DO UPDATE SET promptpay=excluded.promptpay',
        )
        .bind(input.promptpay)
        .run();
      return json({ ok: true });
    }
    const draft = input && readDraft(input);
    if (!draft) return fail('กรุณาตรวจวันที่ ค่าใช้จ่าย บัญชีรับเงิน และรายชื่อผู้ตี');
    if (!env.SLIPS_DB) return fail('ยังไม่พร้อมรับสลิป กรุณาติดต่อผู้จัดระบบ', 503);
    const extra = input.additional;
    if (extra !== undefined) {
      if (typeof extra !== 'string' || !idPattern.test(extra))
        return fail('รหัสบิลเพิ่มเติมไม่ถูกต้อง');
      const first = await db
        .prepare('SELECT id FROM bills WHERE club=? AND session_date=?')
        .bind(club, draft.date)
        .first();
      if (!first) return fail('ยังไม่มีบิลเดิมในวันนี้ กรุณาเปิดบิลปกติ', 409);
    }
    const dateKey = extra ? draft.date + '/' + extra : draft.date;
    const billId = randomId();
    const built = splitBill(draft, [], creatorKey);
    const closedAt = built.payers.every(p => p.status === 'paid') ? Date.now() : null;
    await db
      .prepare(
        'INSERT OR IGNORE INTO bills (id,club,session_date,revision,payload,closed_at) VALUES (?,?,?,0,?,?)',
      )
      .bind(billId, club, dateKey, JSON.stringify(built), closedAt)
      .run();
    const existing = await db
      .prepare('SELECT id FROM bills WHERE club=? AND session_date=?')
      .bind(club, dateKey)
      .first();
    if (existing.id !== billId) return json({ id: existing.id, existing: true });
    if (member?.userId) await saveMemberPromptPay(db, member.userId, draft.transfer);
    return json({
      id: billId,
      existing: false,
      notice: await openedNotice(env, club, dateKey, billId),
    });
  }
  const bill = await readBill(db, id);
  if (!bill) return fail('ไม่พบบิล', 404);
  const member = memberMode(env) ? await memberFor(req, env, bill.club) : null;
  const owns = p =>
    member?.link?.status === 'approved' && p.payerKey === 'member:' + member.link.player_id;
  // The organizer manages every bill; whoever created a custom bill manages that one.
  const manager =
    admin ||
    (bill.kind === 'custom' && Boolean(member) && bill.createdBy?.userId === member.userId);
  const payer = tokenPattern.test(supplied) ? bill.payers.find(p => p.token === supplied) : null;
  if (memberMode(env) && !admin && payer && !owns(payer))
    return fail('กรุณาเข้าสู่ระบบ LINE ของเจ้าของบิล', 403);
  if (supplied && !payer) return fail('ลิงก์ชำระเงินไม่ถูกต้อง', 403);
  if (req.method === 'GET') {
    if (action === 'qr') {
      const target = bill.payers.find(p => p.id === url.searchParams.get('payer'));
      if (!target || (payer && payer.id !== target.id)) return fail('ไม่พบชื่อผู้จ่าย', 404);
      if (bill.cancelled || !['unpaid', 'rejected'].includes(target.status))
        return fail('รายการนี้ไม่เปิดให้ชำระแล้ว', 409);
      if (
        url.searchParams.get('amount') !== String(target.amount) ||
        (url.searchParams.has('paymentRevision') && !paymentRevisionMatches(url, bill))
      )
        return fail('ยอดเปลี่ยนแล้ว กรุณาอัปเดตบิล', 409);
      const payload = promptPayPayload(bill.transfer, target.amount);
      if (!payload) return fail('สร้าง QR ไม่ได้ กรุณาตรวจเลขพร้อมเพย์กับผู้จัด');
      const qr = qrcode(0, 'M');
      qr.addData(payload);
      qr.make();
      return new Response(qr.createSvgTag(8, 32), {
        headers: {
          'Content-Type': 'image/svg+xml',
          'Cache-Control': 'private, no-store',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    }
    if (action !== 'slip') {
      if (bill.cancelled && !manager) return json({ cancelled: true });
      const view = billView(bill, manager && !payer, payer);
      if (manager && !payer) view.viewer = admin ? 'admin' : 'creator';
      if (admin && !payer && !bill.slips_removed && slipAiEnabled(env)) {
        try {
          const checks = await slipChecksFor(db, bill.payers.map(p => p.slipKey).filter(Boolean));
          for (const p of view.payers) {
            const found = checks.get(bill.payers.find(x => x.id === p.id)?.slipKey);
            if (found) p.aiCheck = found;
          }
        } catch (error) {
          logError('billing:slip-checks', error);
        }
      }
      return json(view);
    }
    const target =
      payer || (manager ? bill.payers.find(p => p.id === url.searchParams.get('payer')) : null);
    if (!target) return fail('ไม่มีสิทธิ์ดูสลิป', 403);
    if (bill.slips_removed || target.slipGone) return fail('สลิปนี้ถูกลบตามอายุการเก็บแล้ว', 404);
    if (!target.slipKey || !env.SLIPS_DB) return fail('ไม่พบสลิป', 404);
    const slip = await env.SLIPS_DB.prepare('SELECT content_type, body FROM bill_slips WHERE key=?')
      .bind(target.slipKey)
      .first();
    if (!slip) return fail('ไม่พบสลิป', 404);
    const type = slip.content_type;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(type))
      return fail('รูปแบบสลิปไม่ถูกต้อง', 415);
    return new Response(new Uint8Array(slip.body), {
      headers: {
        'Content-Type': type,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
      },
    });
  }
  if (req.method !== 'POST') return fail('Method not allowed', 405);
  const payload = JSON.parse(bill.payload);
  // A payer says they will pay in cash. Nothing is marked paid: the row waits
  // ("review", method cash, no slip) until the organizer confirms receipt.
  if (action === 'cash-request' || action === 'cash-cancel') {
    if (bill.cancelled) return fail('บิลนี้ถูกยกเลิกแล้ว', 409);
    const target = payload.payers.find(p => p.id === payer?.id);
    if (!target) return fail('กรุณาเปิดบิลจากลิงก์ชำระเงินของคุณ', 403);
    if (memberMode(env) && !admin && !owns(target))
      return fail('แจ้งจ่ายเงินสดได้เฉพาะบิลของตัวเอง กรุณาเข้าสู่ระบบ LINE', 403);
    if (action === 'cash-request') {
      if (!['unpaid', 'rejected'].includes(target.status) || target.slipKey)
        return fail('รายการนี้เปลี่ยนสถานะแล้ว กรุณาโหลดใหม่ หรือติดต่อผู้จัด', 409);
      Object.assign(target, {
        status: 'review',
        method: 'cash',
        note: '',
        submittedAt: Date.now(),
      });
    } else {
      if (target.status !== 'review' || target.method !== 'cash' || target.slipKey)
        return fail('รายการนี้เปลี่ยนสถานะแล้ว กรุณาโหลดใหม่', 409);
      Object.assign(target, { status: 'unpaid', method: null, submittedAt: null });
    }
    return (await updateBill(db, bill, payload))
      ? json({ ok: true })
      : fail('บิลเปลี่ยนแล้ว กรุณาโหลดใหม่', 409);
  }
  if (action === 'upload') {
    if (bill.cancelled) return fail('บิลนี้ถูกยกเลิกแล้ว', 409);
    const target = payload.payers.find(p => p.id === (payer?.id || url.searchParams.get('payer')));
    if (!target || (!payer && !promptPayPattern.test(bill.transfer)))
      return fail('กรุณาเลือกชื่อผู้จ่ายจากหน้าบิล', 403);
    if (memberMode(env) && !admin && !owns(target))
      return fail('แนบสลิปได้เฉพาะบิลของตัวเอง กรุณาเข้าสู่ระบบ LINE', 403);
    if (
      url.searchParams.get('amount') !== String(target.amount) ||
      !paymentRevisionMatches(url, bill)
    )
      return fail('ข้อมูลการชำระเปลี่ยนแล้ว กรุณาอัปเดตบิลและตรวจสลิปก่อนส่งอีกครั้ง', 409);
    const slips = env.SLIPS_DB;
    if (!slips) return fail('ระบบรับสลิปยังไม่พร้อม', 503);
    if (!['unpaid', 'rejected'].includes(target.status)) return fail('รายการนี้ส่งสลิปแล้ว', 409);
    const bytes = await readLimited(req, maxSlipBytes);
    const type = bytes && imageType(bytes);
    if (!type) return fail('ใช้รูป JPG, PNG หรือ WebP ขนาดไม่เกิน 1 MB');
    const key = id + '/' + target.id + '/' + randomId();
    await prepareSlips(slips);
    const stored = await slips
      .prepare(
        `INSERT INTO bill_slips (key, bill_id, content_type, bytes, body)
   SELECT ?, ?, ?, ?, ? WHERE (SELECT COALESCE(SUM(bytes), 0) FROM bill_slips) + ? <= ?`,
      )
      .bind(key, id, type, bytes.length, bytes.buffer, bytes.length, slipLimitBytes(env))
      .run();
    if (!stored.meta.changes) return fail('พื้นที่เก็บสลิปเต็ม กรุณาแจ้งผู้จัด', 507);
    const oldKey = target.slipKey,
      now = Date.now();
    delete target.slipGone;
    delete target.bundle;
    Object.assign(target, {
      status: 'paid',
      method: 'transfer',
      slipKey: key,
      note: '',
      submittedAt: now,
      paidAt: now,
    });
    // A storage/DB error can be ambiguous. Only remove the new object after a
    // definite conflict, so a successfully attached receipt is never erased.
    if (!(await updateBill(db, bill, payload))) {
      await slips.prepare('DELETE FROM bill_slips WHERE key=?').bind(key).run();
      return fail('บิลมีการเปลี่ยนแปลง กรุณาโหลดใหม่แล้วลองอีกครั้ง', 409);
    }
    if (slipAiEnabled(env)) {
      background(
        ctx,
        checkSlip(env, { bill, payer: target, slipKey: key, bytes, contentType: type }),
      );
      if (oldKey)
        await env.DB.prepare('DELETE FROM slip_checks WHERE slip_key=?')
          .bind(oldKey)
          .run()
          .catch(error => logError('billing:delete-old-slip-check', error));
    }
    if (oldKey)
      await slips
        .prepare('DELETE FROM bill_slips WHERE key=?')
        .bind(oldKey)
        .run()
        .catch(error => logError('billing:delete-old-slip', error));
    return json({ ok: true, notice: await paymentNotice(env, bill, payload, target) });
  }
  if (!manager) return fail('กรุณาเข้าสู่ระบบผู้จัด', 401);
  const input = await readLimitedJson(req);
  if (action === 'slip-check') {
    // AI results are for the organizer only; a creator who is just a player never sees them.
    if (!admin) return fail('กรุณาเข้าสู่ระบบผู้จัด', 401);
    if (!slipAiEnabled(env)) return fail('ยังไม่เปิดใช้การตรวจสลิปด้วย AI', 503);
    const target = payload.payers.find(p => p.id === input?.payer);
    const stored =
      target?.slipKey && !target.slipGone && !bill.slips_removed && env.SLIPS_DB
        ? await env.SLIPS_DB.prepare('SELECT content_type, body FROM bill_slips WHERE key=?')
            .bind(target.slipKey)
            .first()
        : null;
    if (!stored) return fail('ไม่พบสลิป', 404);
    await checkSlip(env, {
      bill,
      payer: target,
      slipKey: target.slipKey,
      bytes: new Uint8Array(stored.body),
      contentType: stored.content_type,
    });
    return json({ ok: true });
  }
  if (action === 'cancel' || action === 'restore') {
    if (input?.revision !== bill.revision) return fail('บิลเปลี่ยนแล้ว กรุณาโหลดใหม่', 409);
    payload.cancelled = action === 'cancel';
    // When it was cancelled: its slips are removed 30 days later (prunePaidSlips).
    if (payload.cancelled) payload.cancelledAt = Date.now();
    else delete payload.cancelledAt;
    payload.paymentRevision = bill.revision + 1;
    if (!(await updateBill(db, bill, payload))) return fail('บิลเปลี่ยนแล้ว กรุณาโหลดใหม่', 409);
    const label = billLabel(bill),
      owing = payload.payers.filter(p => p.status !== 'paid').length;
    return json({
      ok: true,
      notice:
        action === 'cancel'
          ? plainNotice(env, `🚫 บิล ${label} ถูกยกเลิก ไม่ต้องโอน`)
          : owing
            ? await codedNotice(
                env,
                `♻️ บิล ${label} เปิดใหม่อีกครั้ง · ค้าง ${owing} คน`,
                bill.club,
                'bill',
                { billId: bill.id },
              )
            : plainNotice(env, `♻️ บิล ${label} เปิดใหม่อีกครั้ง · จ่ายครบแล้ว`),
    });
  }
  if (bill.cancelled) return fail('กรุณาเปิดบิลอีกครั้งก่อนแก้ไข', 409);
  if (action === 'cash') {
    const target = payload.payers.find(p => p.id === input?.payer);
    if (!target || input.revision !== bill.revision || typeof input.received !== 'boolean')
      return fail('ข้อมูลบิลเปลี่ยนแล้ว กรุณาโหลดใหม่', 409);
    const declaredCash = target.status === 'review' && target.method === 'cash' && !target.slipKey;
    let undoneCash = false;
    if (input.received && (['unpaid', 'rejected'].includes(target.status) || declaredCash)) {
      Object.assign(target, { status: 'paid', method: 'cash', paidAt: Date.now() });
    } else if (!input.received && declaredCash) {
      Object.assign(target, { status: 'unpaid', method: null, submittedAt: null });
    } else if (
      !input.received &&
      !bill.slips_removed &&
      target.status === 'paid' &&
      target.method === 'cash'
    ) {
      Object.assign(target, {
        status: target.slipKey ? 'rejected' : 'unpaid',
        method: null,
        paidAt: null,
      });
      undoneCash = true;
    } else return fail('สถานะการชำระเปลี่ยนแล้ว กรุณาโหลดใหม่', 409);
    if (!(await updateBill(db, bill, payload))) return fail('บิลเปลี่ยนแล้ว กรุณาโหลดใหม่', 409);
    return json({
      ok: true,
      ...(input.received
        ? { notice: await paymentNotice(env, bill, payload, target) }
        : undoneCash
          ? {
              notice: plainNotice(
                env,
                `↩️ ยกเลิกรับเงินสดของ ${target.name} · บิล ${billLabel(bill)} จ่ายแล้ว ${paidPeople(payload)}/${peopleIn(payload.payers)}`,
              ),
            }
          : {}),
    });
  }
  if (action === 'edit') {
    if (bill.kind === 'custom' && !bill.payers.some(started))
      return await editCustom(env, bill, payload, input, member);
    const memberKey =
      member?.link?.status === 'approved' ? 'member:' + member.link.player_id : null;
    if (bill.payers.some(started)) {
      if (input?.revision !== bill.revision || !promptPayPattern.test(input?.transfer || ''))
        return fail('กรุณาตรวจเลขพร้อมเพย์และโหลดบิลใหม่', 409);
      if ('court' in input || 'shuttle' in input || 'attendees' in input || 'people' in input)
        return fail('มีการชำระแล้ว จึงแก้ได้เฉพาะเลขพร้อมเพย์', 409);
      const accountChanged = payload.transfer !== input.transfer;
      payload.transfer = input.transfer;
      if (accountChanged) payload.paymentRevision = bill.revision + 1;
      if (!(await updateBill(db, bill, payload))) return fail('บิลเปลี่ยนแล้ว กรุณาโหลดใหม่', 409);
      if (member?.userId && bill.receiver && bill.receiver === memberKey)
        await saveMemberPromptPay(db, member.userId, input.transfer);
      return json({
        ok: true,
        ...(accountChanged
          ? {
              notice: plainNotice(
                env,
                `✏️ บิล ${billLabel(bill)} เปลี่ยนบัญชีรับเงิน · ใครยังไม่โอนให้เปิดบิลเพื่อดู QR ใหม่`,
              ),
            }
          : {}),
      });
    }
    const draft = input && readDraft({ ...input, date: billDate(bill) });
    if (!draft || input.revision !== bill.revision)
      return fail('ข้อมูลบิลไม่ถูกต้องหรือเปลี่ยนแล้ว กรุณาโหลดใหม่', 409);
    const next = splitBill(draft, bill.payers, bill.receiver);
    next.paymentRevision = bill.revision + 1;
    if (!(await updateBill(db, bill, next))) return fail('บิลเปลี่ยนแล้ว กรุณาโหลดใหม่', 409);
    if (member?.userId && bill.receiver && bill.receiver === memberKey)
      await saveMemberPromptPay(db, member.userId, draft.transfer);
    return json({
      ok: true,
      notice: await codedNotice(
        env,
        `✏️ บิล ${billLabel(bill)} แก้ยอดแล้ว · ${peopleIn(next.payers)} คน · รวม ${money(next.payers.reduce((total, p) => total + p.amount, 0))} บ.`,
        bill.club,
        'bill',
        { billId: bill.id },
      ),
    });
  }
  if (action === 'review') {
    const target = payload.payers.find(p => p.id === input?.payer);
    if (
      !target ||
      (target.status !== 'review' &&
        !(target.status === 'paid' && target.method !== 'cash' && input.status === 'rejected')) ||
      bill.slips_removed ||
      target.slipGone ||
      !target.slipKey ||
      target.slipKey.split('/').at(-1) !== input.receiptId
    )
      return fail('สลิปนี้เปลี่ยนแล้ว กรุณาโหลดใหม่', 409);
    if (!['paid', 'rejected'].includes(input.status)) return fail('สถานะไม่ถูกต้อง');
    const note = clean(input.note);
    if (input.status === 'rejected' && (!note || note.length > 240))
      return fail('กรุณาใส่เหตุผลไม่เกิน 240 ตัวอักษร');
    target.status = input.status;
    target.method = input.status === 'paid' ? 'transfer' : null;
    target.note = input.status === 'rejected' ? note : '';
    target.paidAt = input.status === 'paid' ? Date.now() : null;
    if (!(await updateBill(db, bill, payload))) return fail('บิลเปลี่ยนแล้ว กรุณาโหลดใหม่', 409);
    // The group is told to resend, never why: the reason is for that payer only.
    return json({
      ok: true,
      ...(input.status === 'rejected'
        ? {
            notice: await codedNotice(
              env,
              `⚠️ สลิปของ ${target.name} ใช้ไม่ได้ · ให้ส่งใหม่ · บิล ${billLabel(bill)}`,
              bill.club,
              'resubmit',
              { billId: bill.id, payerId: target.id },
            ),
          }
        : {}),
    });
  }
  return fail('ไม่พบคำสั่ง');
}

const plainNotice = (env, text) => ({ text, liffId: env.LINE_LIFF_ID || '' });
// Text plus " #code" so Badbot answers it; if no code can be made the text still goes out.
async function codedNotice(env, text, club, kind, payload) {
  try {
    text += ' #' + (await createNotice(env.DB, { club, kind, payload }));
  } catch (error) {
    logError('billing:notice', error);
  }
  return plainNotice(env, text);
}
const billLabel = bill => noticeClub(bill.club) + ' ' + noticeDay(billDate(bill)) + tagSuffix(bill);
// Text the LIFF page posts into the LINE group after a payment is recorded.
// The payment that completes the bill gets a code so Badbot replies with a summary.
async function paymentNotice(env, bill, payload, target) {
  const paid = paidPeople(payload),
    count = peopleIn(payload.payers);
  let text =
    (target.method === 'cash' ? '💵 ' : '💸 ') +
    target.name +
    ' จ่ายบิล ' +
    billLabel(bill) +
    ' ' +
    money(target.amount) +
    ' บ. สำเร็จ' +
    (target.method === 'cash' ? ' (เงินสด)' : '') +
    ' · จ่ายแล้ว ' +
    paid +
    '/' +
    count;
  return paidCount(payload) === payload.payers.length
    ? await codedNotice(env, text, bill.club, 'paid', { billId: bill.id })
    : plainNotice(env, text);
}
async function batchPaymentNotice(env, club, entries, totalAmount) {
  const labels = entries.map(e => billLabel(e.bill)).join(' · ');
  const text = `💸 ${entries[0].target.name} จ่ายรวม ${entries.length} บิล ${money(totalAmount)} บ. สำเร็จ (${labels})`;
  const completed = entries
    .filter(e => paidCount(e.payload) === e.payload.payers.length)
    .map(e => e.bill.id);
  if (!completed.length) return plainNotice(env, text);
  return await codedNotice(
    env,
    text,
    club,
    'paid',
    completed.length === 1 ? { billId: completed[0] } : { billIds: completed },
  );
}
// Posted by the organizer's LIFF page when a bill opens; Badbot answers the code
// with who still owes on that court (the same reply as "badbot bill <club>").
async function openedNotice(env, club, dateKey, billId) {
  const bill = await readBill(env.DB, billId);
  let text =
    '🧾 เปิดบิล ' +
    billLabel(bill) +
    ' · ' +
    peopleIn(bill.payers) +
    ' คน · รวม ' +
    money(bill.payers.reduce((total, p) => total + p.amount, 0)) +
    ' บ.';
  return await codedNotice(env, text, club, 'bill', { billId });
}
// Badbot's reply to a resend-slip notice: tag that payer (or name them if they
// cannot be tagged) with their pay link. Nothing if they have already resent.
export async function resubmitMessages(env, groupId, { billId, payerId }) {
  await prepare(env.DB);
  const bill = await readBill(env.DB, billId),
    payer = bill?.payers.find(p => p.id === payerId);
  if (!bill || bill.cancelled || payer?.status !== 'rejected') return null;
  await prepareMembers(env.DB);
  const playerId = payer.payerKey?.startsWith('member:') ? payer.payerKey.slice(7) : null,
    link = playerId
      ? await env.DB.prepare(
          "SELECT user_id FROM member_links WHERE status='approved' AND club=? AND player_id=?",
        )
          .bind(bill.club, playerId)
          .first()
      : null,
    target = link ? await groupMentionTarget(env, groupId, link.user_id) : null,
    suffix =
      'กรุณาส่งสลิปใหม่' +
      (memberMode(env) && env.LINE_LIFF_ID
        ? 'ที่ ' + liffUrl(env, bill.club, 'pay', bill.id)
        : ' ในหน้าบิล');
  return target?.reason === 'mention_ready'
    ? [
        mentionGroupMessage(
          [{ userId: target.userId, risk: mentionNameRisk(target.displayName) }],
          '⚠️ ',
          suffix,
        ),
      ]
    : [{ type: 'text', text: '⚠️ ' + payer.name + ' ' + suffix }];
}
// Badbot's reply to a paid-in-full notice: read the bill as it is now.
// The facts behind the "paid" summary, shared by the plain-text and Flex replies.
// Amounts are satang; `paid` is in the order people paid, `owing` is everyone else.
export async function paidSummary(env, billId) {
  await prepare(env.DB);
  const bill = await readBill(env.DB, billId);
  if (!bill || bill.cancelled) return null;
  const paid = bill.payers
      .filter(p => p.status === 'paid')
      .sort((a, b) => (a.paidAt || 0) - (b.paidAt || 0)),
    sum = list => list.reduce((total, p) => total + p.amount, 0);
  const isCash = p => p.method === 'cash';
  // On a custom bill the person who paid the restaurant is "paid" from the start; that
  // row is listed but is not money anyone received.
  const received = paid.filter(p => p.method !== 'owner');
  return {
    id: bill.id,
    club: bill.club,
    label: billLabel(bill),
    full: paid.length === bill.payers.length,
    total: bill.payers.length,
    paidPeople: peopleIn(paid),
    totalPeople: peopleIn(bill.payers),
    paid,
    owing: bill.payers.filter(p => p.status !== 'paid'),
    paidSum: sum(received),
    cash: { count: received.filter(isCash).length, sum: sum(received.filter(isCash)) },
    transfer: {
      count: received.filter(p => !isCash(p)).length,
      sum: sum(received.filter(p => !isCash(p))),
    },
  };
}

export async function billingLineText(env, scope, origin) {
  if (!env.DB) return 'ระบบบิลยังไม่พร้อม';
  await prepare(env.DB);
  const query =
    "SELECT * FROM bills WHERE closed_at IS NULL AND COALESCE(json_extract(payload, '$.cancelled'), 0)=0";
  const clubs = scope === 'all' ? CLUB_IDS : [scope];
  const limit = scope === 'all' ? 3 : 5;
  const groups = await Promise.all(
    clubs.map(club =>
      env.DB.prepare(query + ' AND club=? ORDER BY session_date LIMIT ?')
        .bind(club, limit + 1)
        .all(),
    ),
  );
  const rows = groups
    .flatMap(({ results }) => results.slice(0, limit))
    .sort((a, b) => a.session_date.localeCompare(b.session_date));
  const label = scope === 'all' ? 'ทุกสนาม' : clubName(scope);
  if (!rows.length) return '✅ ไม่มีบิลค้าง · ' + label;
  const blocks = rows.map(row => {
    const bill = { ...row, ...JSON.parse(row.payload) };
    const pending = bill.payers.filter(p => p.status !== 'paid');
    const unpaid = pending.filter(p => p.status !== 'review');
    const reviewing = pending.filter(p => p.status === 'review');
    const entries = unpaid.slice(0, 8).map(p => '• ' + p.name + ' ' + money(p.amount) + ' บ.');
    return [
      clubName(bill.club) +
        ' · ' +
        displayDate(billDate(bill)) +
        tagSuffix(bill) +
        ' · ค้าง ' +
        money(outstanding(bill)) +
        ' บ.',
      ...entries,
      ...(unpaid.length > 8 ? ['… ยังไม่จ่ายอีก ' + peopleIn(unpaid.slice(8)) + ' คน'] : []),
      ...(reviewing.length ? ['รอตรวจสลิป/เงินสด ' + peopleIn(reviewing) + ' คน'] : []),
      'ชำระเงินผ่านลิงก์ด้านล่าง 👇',
      billLink(origin, bill),
    ].join('\n');
  });
  const more = groups.some(({ results }) => results.length > limit);
  return [
    '💸 บิลค้าง · ' + label,
    ...blocks,
    ...(more ? [`แสดง ${limit} บิลเก่าสุดต่อสนาม · ดูบิลอื่นกับผู้จัด`] : []),
  ].join('\n\n');
}

// Slip storage in use (bytes) and its cap, for the organizer's bills page.
async function slipStorage(env) {
  if (!env.SLIPS_DB) return null;
  await prepareSlips(env.SLIPS_DB);
  const row = await env.SLIPS_DB.prepare(
    'SELECT COALESCE(SUM(bytes),0) AS used FROM bill_slips',
  ).first();
  return { used: row.used, limit: slipLimitBytes(env) };
}
const marksFor = list => list.map(() => '?').join(',');
// Removes slips past their keeping time (see KEEP_* above), at most `limit` bills per
// call: whole bills (paid in full, or cancelled), then single paid rows of bills still
// open. Returns { slips, bytes } removed, or what would be removed with `dryRun`.
export async function prunePaidSlips(env, now = Date.now(), { limit = 30, dryRun = false } = {}) {
  const total = { slips: 0, bytes: 0 };
  if (!env.DB || !env.SLIPS_DB) return total;
  await prepare(env.DB);
  await prepareSlips(env.SLIPS_DB);
  const count = async (where, values) => {
    const row = await env.SLIPS_DB.prepare(
      'SELECT COUNT(*) AS n, COALESCE(SUM(bytes),0) AS bytes FROM bill_slips WHERE ' + where,
    )
      .bind(...values)
      .first();
    total.slips += row.n;
    total.bytes += row.bytes;
  };
  const oldCancelledBefore = new Date(now + 7 * 3600000 - KEEP_OLD_CANCELLED_DAYS * day)
    .toISOString()
    .slice(0, 10);
  const { results: whole } = await env.DB.prepare(
    `SELECT id, revision, slips_removed FROM bills WHERE slips_removed<>1 AND (closed_at<=? OR (
       COALESCE(json_extract(payload,'$.cancelled'),0)=1 AND COALESCE(json_extract(payload,'$.cancelledAt'),
         CASE WHEN substr(session_date,1,10)<? THEN 0 END)<=?)) ORDER BY COALESCE(closed_at,0) LIMIT ?`,
  )
    .bind(now - KEEP_CLOSED_DAYS * day, oldCancelledBefore, now - KEEP_CANCELLED_DAYS * day, limit)
    .all();
  for (const { id, revision, slips_removed } of whole) {
    if (dryRun) {
      await count('bill_id=?', [id]);
      continue;
    }
    if (!slips_removed) {
      const claim = await env.DB.prepare(
        'UPDATE bills SET slips_removed=2, revision=revision+1 WHERE id=? AND revision=? AND slips_removed=0',
      )
        .bind(id, revision)
        .run();
      if (!claim.meta.changes) continue;
    }
    await count('bill_id=?', [id]);
    await env.SLIPS_DB.prepare('DELETE FROM bill_slips WHERE bill_id=?').bind(id).run();
    await env.DB.prepare('UPDATE bills SET slips_removed=1 WHERE id=? AND slips_removed=2')
      .bind(id)
      .run();
  }
  const { results: rows } = await env.DB.prepare(
    `SELECT b.id, json_extract(p.value,'$.slipKey') AS slip_key FROM bills b, json_each(b.payload,'$.payers') p
     WHERE b.closed_at IS NULL AND b.slips_removed=0 AND COALESCE(json_extract(b.payload,'$.cancelled'),0)=0
       AND json_extract(p.value,'$.status')='paid' AND json_extract(p.value,'$.slipKey') IS NOT NULL
       AND COALESCE(json_extract(p.value,'$.slipGone'),0)=0 AND json_extract(p.value,'$.paidAt')<=?
     LIMIT ?`,
  )
    .bind(now - KEEP_PAID_ROW_DAYS * day, limit * 20)
    .all();
  const byBill = new Map();
  for (const r of rows) byBill.set(r.id, [...(byBill.get(r.id) ?? []), r.slip_key]);
  for (const [id, keys] of [...byBill].slice(0, limit)) {
    await count('key IN (' + marksFor(keys) + ')', keys);
    if (dryRun) continue;
    // Slips first, then the marks: a mark lost to a conflict is retried on the next run
    // (deleting an already deleted slip is a no-op), and no stored image is left behind.
    await env.SLIPS_DB.prepare('DELETE FROM bill_slips WHERE key IN (' + marksFor(keys) + ')')
      .bind(...keys)
      .run();
    for (let attempt = 0; attempt < 3; attempt++) {
      const bill = await readBill(env.DB, id);
      if (!bill) break;
      const payload = JSON.parse(bill.payload);
      for (const p of payload.payers) if (keys.includes(p.slipKey)) p.slipGone = true;
      if (await updateBill(env.DB, bill, payload)) break;
    }
  }
  return total;
}

// No private payer tokens are placed in group messages. The LIFF destination
// resolves the signed-in account to its own payer after authentication.
export async function billingLineMessages(
  env,
  scope,
  origin,
  groupId,
  diagnostics = [],
  { tagsFrom = null, rosterOf, quietIfEmpty = false } = {},
) {
  if (!memberMode(env) || !env.LINE_LIFF_ID) return null;
  await prepare(env.DB);
  await prepareMembers(env.DB);
  const clubs = scope === 'all' ? CLUB_IDS : [scope],
    limit = scope === 'all' ? 3 : 5;
  const groups = await Promise.all(
    clubs.map(club =>
      env.DB.prepare(
        "SELECT * FROM bills WHERE closed_at IS NULL AND COALESCE(json_extract(payload,'$.cancelled'),0)=0 AND club=? ORDER BY session_date LIMIT ?",
      )
        .bind(club, limit + 1)
        .all(),
    ),
  );
  const rows = groups
    .flatMap(g => g.results.slice(0, limit))
    .sort((a, b) => a.session_date.localeCompare(b.session_date));
  if (!rows.length)
    return quietIfEmpty
      ? []
      : [
          {
            type: 'text',
            text: '✅ ไม่มีบิลค้าง · ' + (scope === 'all' ? 'ทุกสนาม' : clubName(scope)),
          },
        ];
  // The summary lists everyone (a Flex card, or plain text when the card would not
  // fit). Tags follow in grouped text messages (see planMentionMessages); what
  // does not fit in the 5-message reply is offered as a "tag the rest" button.
  const messages = [],
    membership = new Map(),
    owed = new Map();
  let text = '';
  const flush = () => {
    if (text) messages.push({ type: 'text', text });
    text = '';
  };
  const append = line => {
    if (text && text.length + line.length + 1 > 4500) flush();
    text += (text ? '\n' : '') + line;
  };
  append('💸 บิลค้าง · ' + (scope === 'all' ? 'ทุกสนาม' : clubName(scope)));
  const open = rows.map(row => {
    const bill = { ...row, ...JSON.parse(row.payload) },
      pending = bill.payers.filter(p => p.status !== 'paid');
    return { bill, pending, unpaid: pending.filter(p => p.status !== 'review') };
  });
  // One read for every payer's LINE account (was one query per unpaid payer).
  const billClubs = [...new Set(rows.map(r => r.club))];
  const links = await env.DB.prepare(
    "SELECT club,player_id,user_id FROM member_links WHERE status='approved' AND club IN (" +
      billClubs.map(() => '?').join(',') +
      ')',
  )
    .bind(...billClubs)
    .all();
  const linkOf = new Map(links.results.map(r => [r.club + '\n' + r.player_id, r.user_id]));
  const userOf = (bill, p) =>
    p.payerKey?.startsWith('member:')
      ? linkOf.get(bill.club + '\n' + p.payerKey.slice(7))
      : undefined;
  // Ask LINE about every tagged account at once: the reply token is short-lived,
  // and asking bill by bill made the reply wait for each round in turn.
  for (const { bill, unpaid } of open)
    for (const p of unpaid) {
      const userId = userOf(bill, p);
      if (userId && !membership.has(userId))
        membership.set(userId, groupMentionTarget(env, groupId, userId));
    }
  const targets = new Map(
    await Promise.all([...membership].map(async ([userId, target]) => [userId, await target])),
  );
  // Job badges and 🥇/💩 for the cards come from the public booking roster; if it
  // cannot be read the cards still go out, just with a round initial instead.
  const rosters = new Map(
    await Promise.all(
      billClubs.map(async club => {
        try {
          const list = (await rosterOf?.(club)) || [];
          return [club, new Map(list.map(player => [player.id, player]))];
        } catch {
          return [club, new Map()];
        }
      }),
    ),
  );
  const cards = [];
  const tagFailure = reason =>
    'แท็กไม่สำเร็จ: ' +
    ({
      not_linked: 'ยังไม่ผูกบัญชี LINE',
      legacy_payer_key: 'บิลยังไม่อ้างอิงสมาชิก',
      not_in_group_or_provider_mismatch: 'ไม่พบสมาชิกในกลุ่มปลายทาง',
    }[reason] || 'ตรวจยืนยันสมาชิก LINE ไม่สำเร็จ');
  for (const { bill, pending, unpaid } of open) {
    const entries = unpaid.map(p => {
      const userId = userOf(bill, p);
      if (!userId) {
        const reason = p.payerKey?.startsWith('member:') ? 'not_linked' : 'legacy_payer_key';
        diagnostics.push({ name: p.name, reason });
        return { p, reason };
      }
      const result = targets.get(userId),
        { userId: _id, displayName, ...evidence } = result;
      diagnostics.push({ name: p.name, ...evidence });
      return { p, ...result };
    });
    append(
      '\n' +
        clubName(bill.club) +
        ' · ' +
        displayDate(billDate(bill)) +
        tagSuffix(bill) +
        ' · ค้าง ' +
        money(outstanding(bill)) +
        ' บ.',
    );
    for (const { p, userId, displayName, reason } of entries) {
      if (userId) {
        const seen = owed.get(userId);
        owed.set(userId, {
          amount: (seen?.amount || 0) + p.amount,
          risk: seen?.risk ?? mentionNameRisk(displayName),
        });
        append('• ' + p.name + ' ' + money(p.amount) + ' บ.');
      } else append('• ' + p.name + ' ' + money(p.amount) + ' บ. · ' + tagFailure(reason));
    }
    const reviewing = peopleIn(pending) - peopleIn(unpaid);
    if (reviewing) append('รอตรวจสลิป/เงินสด ' + reviewing + ' คน');
    const payUrl = liffUrl(env, bill.club, 'pay', bill.id);
    append('ชำระเงินของคุณผ่านลิงก์ด้านล่าง 👇\n' + payUrl);
    cards.push({
      id: bill.id,
      club: bill.club,
      title: 'บิล ' + clubName(bill.club) + ' · ' + noticeDay(billDate(bill)),
      extra: billTag(bill),
      owed: outstanding(bill),
      paidCount: peopleIn(bill.payers) - peopleIn(pending),
      total: peopleIn(bill.payers),
      unpaid: entries.map(({ p, userId, reason }) => {
        const player = rosters
          .get(bill.club)
          ?.get(String(p.payerKey || '').replace(/^member:/, ''));
        return {
          name: p.name,
          amount: p.amount,
          people: peopleIn([p]),
          note: userId ? '' : tagFailure(reason),
          badge: player?.badge,
          award: player?.award,
        };
      }),
      reviewing,
      payUrl,
    });
  }
  const more = groups.some(g => g.results.length > limit)
    ? 'แสดง ' + limit + ' บิลเก่าสุดต่อสนาม · ดูบิลอื่นกับผู้จัด'
    : '';
  if (more) append(more);
  // The summary is a Flex card when it fits LINE's limits; plain text otherwise.
  const card = owedMessage(cards, {
    heading: '💸 บิลค้าง · ' + (scope === 'all' ? 'ทุกสนาม' : clubName(scope)),
    note: more,
    origin,
  });
  // (The text summary may already have flushed chunks into `messages`.)
  if (card) messages.splice(0, messages.length, card);
  else flush();
  // Continuation from the quick-reply button: only the next tags, no summary.
  if (tagsFrom !== null) messages.length = 0;
  if (messages.length > 5) {
    diagnostics.push({ reason: 'reply_message_limit' });
    return [
      {
        type: 'text',
        text: 'บิลมีรายชื่อมากเกินส่งครบในคำตอบเดียว กรุณาใช้ badbot bill oneshot หรือ badbot bill 88 หรือให้ผู้จัดแยกบิล',
      },
    ];
  }
  return addTagMessages(messages, owed, scope, diagnostics, tagsFrom);
}

const TAG_PREFIX = 'ค้างจ่าย: ',
  TAG_SUFFIX = 'ชำระเงินผ่านลิงก์ด้านบน';
// Tag chunks from `from` on, as many as the 5-message reply allows; if some are
// left, a quick-reply button on the last message tags the next ones for free.
function addTagMessages(messages, owed, scope, diagnostics, from) {
  const people = [...owed].map(([userId, v]) => ({ userId, ...v })),
    chunks = planMentionMessages(people),
    start = from ?? 0,
    slots = 5 - messages.length,
    shown = chunks.slice(start, start + slots);
  for (const chunk of shown) messages.push(mentionGroupMessage(chunk, TAG_PREFIX, TAG_SUFFIX));
  // A stale button (bills paid or changed since) must still produce a valid reply.
  if (!messages.length) messages.push({ type: 'text', text: 'ไม่มีรายชื่อที่ต้องแท็กเพิ่มแล้ว' });
  const left = chunks.slice(start + slots).reduce((n, c) => n + c.length, 0);
  if (left && messages.length)
    messages.at(-1).quickReply = {
      items: [
        {
          type: 'action',
          action: {
            type: 'postback',
            label: 'แท็กต่ออีก ' + left + ' คน',
            data: 'badbot:billtag:' + scope + ':' + (start + slots),
            displayText: 'แท็กต่อ',
          },
        },
      ],
    };
  if (left) diagnostics.push({ reason: 'mention_continued', remaining: left });
  return messages;
}
