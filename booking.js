import { SQL, stateTableSql } from './schema.js';
import { clubOf, CLUB_IDS, DEFAULT_CLUB } from './clubs.js';
import { memberMode } from './member.js';
import { once } from './schema-cache.js';
import './public/engine.js';
import { cupMedals, identityFrom } from './leaderboard.js';
import { holidayOn, HOLIDAY_YEARS } from './booking-holidays.js';
import { createNotice, noticeClub, noticeDay } from './line-notices.js';
import { logError } from './log.js';
import {
  applyCupMoves,
  cleanSponsorInput,
  createSponsor,
  deleteSponsor,
  getSponsor,
  listSponsors,
  SPONSOR_LIMIT,
  sponsorView,
  updateSponsor,
} from './sponsors.js';
import {
  recordAttendance,
  readBadgeSource,
  latestCupOf,
  badgesFrom,
  setJobLine,
  setJobGrant,
  hasJobGrant,
} from './job-badges.js';
const reply = (v, status = 200) =>
  Response.json(v, { status, headers: { 'Cache-Control': 'no-store' } });
export class BookingError extends Error {
  constructor(message, status = 400, details = {}) {
    super(message);
    this.status = status;
    this.details = details;
  }
}
const fail = (message, status = 400) => {
  throw new BookingError(message, status);
};
const venueMapFor = (doc, club) => doc.venueMapUrl ?? clubOf(club).venueMapUrl;
function validateVenueMap(value) {
  const link = typeof value === 'string' ? value.trim() : '';
  const url = link.length <= 2048 ? URL.parse(link) : null;
  const isMapsPath = /^\/maps(?:\/|$)/;
  if (
    !url ||
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.port ||
    !(
      (url.hostname === 'maps.app.goo.gl' && url.pathname.length > 1) ||
      url.hostname === 'maps.google.com' ||
      (['www.google.com', 'google.com', 'goo.gl'].includes(url.hostname) &&
        isMapsPath.test(url.pathname))
    )
  ) {
    fail('กรุณาใส่ลิงก์ Google Maps ที่ขึ้นต้นด้วย https://');
  }
  return url.href;
}
export const defaultSettings = () => ({
  enabled: false,
  weekdays: [2, 4],
  start: '18:00',
  end: '21:00',
  capacity: 12,
  rounds: 10,
  weeks: 4,
  cancellationNoticeHours: 48,
  courtNumbers: '',
  regularIds: [],
  holidayPolicy: 'warn',
  holidays: [],
});
export const bangkokDate = (now = new Date()) =>
  new Date(+now + 7 * 3600000).toISOString().slice(0, 10);
const addDays = (date, n) =>
  new Date(Date.parse(date + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const startsAt = s => Date.parse(s.date + 'T' + s.start + ':00+07:00');
const weekdayOf = date => new Date(date + 'T00:00:00Z').getUTCDay();
// A special day (organizer-made, outside the weekly pattern) is never "unscheduled".
const unscheduledEmpty = (session, settings) =>
  !session.special &&
  !settings.weekdays.includes(weekdayOf(session.date)) &&
  !session.registrations.length;
const validDate = d =>
  typeof d === 'string' &&
  /^\d{4}-\d{2}-\d{2}$/.test(d) &&
  !Number.isNaN(Date.parse(d)) &&
  new Date(d + 'T00:00:00Z').toISOString().slice(0, 10) === d;
const validTime = t => typeof t === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(t);
const integer = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
const cupWeekFor = (doc, club) => doc.cupWeek ?? clubOf(club).defaultCupWeek;
const weekOfMonth = date => Math.ceil(Number(date.slice(8, 10)) / 7);
export const sessionIsCup = (s, cupWeek) =>
  !s.special && !s.skipped && (s.cupOverride ?? weekOfMonth(s.date) === cupWeek);
// Everyone to tell about a special day change: players on the list and the hosts of guests.
const listedPlayers = (s, players) => [
  ...new Set(
    s.registrations
      .map(r => (r.guest ? r.guest.hostId : r.playerId))
      .filter(id => players.some(p => p.id === id)),
  ),
];
// Free text for a special day's title / venue: one line, no control characters.
function shortText(value, max, label) {
  if (value == null) return '';
  if (typeof value !== 'string') fail('ตรวจ' + label + 'อีกครั้ง');
  const text = value
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (text.length > max) fail(label + 'ยาวได้ไม่เกิน ' + max + ' ตัวอักษร');
  return text;
}
// Organizer input for a special day ("วันตีพิเศษ"): its own time, venue, courts and size.
function validateSpecial(input) {
  if (!shortText(input.title, 40, 'ชื่อรายการ')) fail('กรอกชื่อรายการ เช่น ตีวันเสาร์');
  if (!validTime(input.start) || !validTime(input.end) || input.start >= input.end)
    fail('ตรวจเวลาเริ่มและเวลาสิ้นสุดอีกครั้ง');
  if (!integer(input.capacity, 4, 24)) fail('จำนวนตัวจริง 4–24 คน');
  if (!integer(input.rounds, 1, 30)) fail('จำนวนเกม 1–30 เกม');
  const mapUrl =
    typeof input.mapUrl === 'string' && input.mapUrl.trim() ? validateVenueMap(input.mapUrl) : '';
  return {
    title: shortText(input.title, 40, 'ชื่อรายการ'),
    venue: shortText(input.venue, 60, 'ชื่อสนาม'),
    mapUrl,
    start: input.start,
    end: input.end,
    capacity: input.capacity,
    rounds: input.rounds,
    courtNumbers: normalizeCourtNumbers(input.courtNumbers ?? ''),
  };
}
function normalizeCourtNumbers(value) {
  if (typeof value !== 'string' || value.length > 80) fail('กรอกเลขคอร์ตคั่นด้วยจุลภาค เช่น 6, 7');
  const trimmed = value.trim();
  if (!trimmed) return '';
  const numbers = trimmed.split(',').map(part => part.trim());
  if (numbers.some(number => !/^[1-9]\d{0,2}$/.test(number)))
    fail('กรอกเลขคอร์ตคั่นด้วยจุลภาค เช่น 6, 7');
  return [...new Set(numbers)].join(', ');
}
export function validateSettings(input, roster) {
  const cancellationNoticeHours = input?.cancellationNoticeHours ?? 48;
  if (!integer(cancellationNoticeHours, 0, 720))
    fail('กำหนดเวลาถอนปลอดภัยเป็นจำนวนชั่วโมงเต็ม 0–720 ชั่วโมง');
  if (
    !input ||
    typeof input.enabled !== 'boolean' ||
    !Array.isArray(input.weekdays) ||
    !input.weekdays.length ||
    input.weekdays.length > 7 ||
    new Set(input.weekdays).size !== input.weekdays.length ||
    !input.weekdays.every(d => integer(d, 0, 6)) ||
    !validTime(input.start) ||
    !validTime(input.end) ||
    input.end <= input.start ||
    !integer(input.capacity, 8, 24) ||
    !integer(input.rounds, 1, 30) ||
    !integer(input.weeks, 1, 8) ||
    !Array.isArray(input.regularIds) ||
    input.regularIds.length > 200 ||
    new Set(input.regularIds).size !== input.regularIds.length ||
    !input.regularIds.every(id => roster.some(p => p.id === id)) ||
    !['warn', 'skip'].includes(input.holidayPolicy) ||
    !Array.isArray(input.holidays) ||
    input.holidays.length > 100 ||
    !input.holidays.every(
      h =>
        h &&
        validDate(h.date) &&
        typeof h.name === 'string' &&
        h.name.trim() &&
        h.name.length <= 100,
    )
  )
    fail('ตรวจวัน เวลา จำนวนคน และรายชื่อขาประจำอีกครั้ง');
  return {
    ...input,
    cancellationNoticeHours,
    courtNumbers: normalizeCourtNumbers(input.courtNumbers ?? ''),
    weekdays: [...input.weekdays].sort(),
    holidays: input.holidays.map(h => ({ date: h.date, name: h.name.trim() })),
    regularIds: [...input.regularIds],
  };
}
async function prepare(DB) {
  await DB.prepare(SQL.bookingClubs).run();
  // The two starter rows only need to exist once; do not repeat them on every request.
  await once(DB, 'booking_clubs:seed', () =>
    Promise.all(
      CLUB_IDS.map(club =>
        DB.prepare(
          'INSERT OR IGNORE INTO booking_clubs (club,revision,payload,updated_at) VALUES (?,0,?,?)',
        )
          .bind(
            club,
            JSON.stringify({
              settings: defaultSettings(),
              settingsVersion: 0,
              sessions: [],
              seq: 0,
            }),
            new Date().toISOString(),
          )
          .run(),
      ),
    ),
  );
}
async function clubStateFor(DB, club) {
  const table = clubOf(club).stateTable;
  // A newly configured club need not have a roster yet.
  await DB.prepare(stateTableSql(table)).run();
  const row = await DB.prepare(`SELECT payload FROM ${table} WHERE id=1`).first();
  return row ? JSON.parse(row.payload) : { players: [], cup: null };
}
export function materialize(doc, players, now = new Date()) {
  doc.settings.cancellationNoticeHours ??= 48;
  const cfg = doc.settings,
    today = bangkokDate(now),
    rosterIds = new Set(players.map(p => p.id));
  // Retain a month of recent sessions; current/future bookings are never pruned.
  const oldest = addDays(today, -30);
  doc.sessions = doc.sessions.filter(
    s =>
      s.date >= oldest &&
      (startsAt(s) <= +now ||
        !unscheduledEmpty(s, cfg) ||
        s.withdrawals?.length ||
        s.cupOverride != null ||
        s.closed ||
        s.cancelled ||
        s.courtNumbers ||
        s.capacityOverride != null),
  );
  if (cfg.enabled) {
    for (let n = 0; n < cfg.weeks * 7; n++) {
      const date = addDays(today, n);
      if (
        !cfg.weekdays.includes(weekdayOf(date)) ||
        Date.parse(date + 'T' + cfg.start + ':00+07:00') <= +now
      )
        continue;
      let s = doc.sessions.find(x => x.id === date);
      if (!s) {
        s = {
          id: date,
          date,
          start: cfg.start,
          end: cfg.end,
          capacity: cfg.capacity,
          rounds: cfg.rounds,
          registrations: [],
          regularSeen: [],
          hasFilled: false,
          schedule: null,
          scheduleVersion: 0,
          fingerprint: '',
          closed: false,
        };
        doc.sessions.push(s);
      }
      if (s.special || s.cancelled || startsAt(s) <= +now) continue;
      // An explicit settings save updates the future slots; regular decisions are
      // remembered so a canceled regular is never silently re-added on the next GET.
      for (const id of cfg.regularIds) {
        if (!rosterIds.has(id) || s.regularSeen.includes(id)) continue;
        s.regularSeen.push(id);
        if (!s.registrations.some(r => r.playerId === id))
          s.registrations.push({
            id: crypto.randomUUID(),
            playerId: id,
            seq: ++doc.seq,
            source: 'regular',
            ownerHash: null,
            createdAt: now.toISOString(),
          });
      }
    }
  }
  for (const s of doc.sessions) {
    s.holiday = holidayOn(s.date, cfg.holidays);
    // The organizer picked a special day on purpose: a holiday only warns, never skips it.
    // An organizer-cancelled round is skipped too (no booking, no Cup, not on the cards).
    s.skipped = !!s.cancelled || (!s.special && !!s.holiday && cfg.holidayPolicy === 'skip');
    const hosts = new Set(
      s.registrations.filter(r => !r.guest && rosterIds.has(r.playerId)).map(r => r.playerId),
    );
    s.registrations = s.registrations.filter(r =>
      r.guest
        ? hosts.has(r.guest.hostId)
        : hosts.has(r.playerId) && (!r.invitedBy || hosts.has(r.invitedBy)),
    );
    s.registrations.sort((a, b) => a.seq - b.seq);
  }
  doc.sessions.sort((a, b) => a.date.localeCompare(b.date));
}
const guestLevel = 6.5;
function bookingPlayers(session, players) {
  return session.registrations
    .slice(0, session.capacity)
    .map(r =>
      r.guest
        ? { id: r.playerId, name: r.guest.name, gender: r.guest.gender, lv: guestLevel }
        : players.find(p => p.id === r.playerId),
    )
    .filter(Boolean);
}
function bookingGuest(input, hostId) {
  if (input == null) return null;
  if (
    typeof input.name !== 'string' ||
    input.name.length > 80 ||
    !['M', 'F'].includes(input.gender)
  )
    fail('กรอกชื่อและเพศของแขกให้ครบ');
  const name = input.name.normalize('NFC').trim().replace(/\s+/g, ' ');
  if (!name || /[\p{Cc}\p{Cf}]/u.test(name)) fail('ชื่อแขกไม่ถูกต้อง');
  return { name, gender: input.gender, hostId };
}
const womensDoubles = team => team.every(player => player.gender === 'F');
const bookingMatchAllowed = (a, b) => womensDoubles(a) === womensDoubles(b);
const drawSignature = schedule =>
  JSON.stringify(
    schedule.map(({ ids }) =>
      [JSON.stringify(ids.slice(0, 2).sort()), JSON.stringify(ids.slice(2).sort())].sort(),
    ),
  );
function generateBookingSchedule(players, rounds, previous) {
  const previousDraw = previous && drawSignature(previous.schedule);
  const result = globalThis.Sena.generate(players, rounds, [], previous ? 8 : 3, 40, {
    matchAllowed: bookingMatchAllowed,
    randomWeight: previous ? 12 : 3,
    acceptSchedule: previousDraw ? schedule => drawSignature(schedule) !== previousDraw : undefined,
  });
  return {
    schedule: result.schedule.map(({ round, ids }) => ({ round, ids })),
    counts: result.counts,
  };
}
export function refreshSchedules(doc, players, now = new Date()) {
  // Identical weekly rosters can share a draw; avoid repeating expensive work
  // when materializing several weeks of regular bookings in one request.
  const draws = new Map(
    doc.sessions
      .filter(s => s.scheduleStatus === 'ready' && s.schedule && !s.scheduleRerolled)
      .map(s => [s.fingerprint, s.schedule]),
  );
  for (const s of doc.sessions) {
    if (startsAt(s) <= +now) continue;
    const ids = s.registrations.slice(0, s.capacity).map(r => r.playerId);
    if (ids.length === s.capacity) s.hasFilled = true;
    const chosen = bookingPlayers(s, players);
    const fingerprint = JSON.stringify([
      'booking-v2',
      ids,
      s.rounds,
      chosen.map(p => [p.lv, p.gender]),
      s.skipped,
      s.closed,
      doc.settings.enabled,
    ]);
    if (fingerprint === s.fingerprint && !(s.hasFilled && s.scheduleStatus === 'waiting')) continue;
    s.fingerprint = fingerprint;
    delete s.scheduleRerolled;
    if (!s.hasFilled) {
      s.schedule = null;
      s.scheduleStatus = 'waiting';
      continue;
    }
    s.scheduleVersion++;
    s.scheduleUpdatedAt = now.toISOString();
    if (s.closed || s.skipped || !doc.settings.enabled) {
      s.schedule = null;
      s.scheduleStatus = 'closed';
      continue;
    }
    if (chosen.length < 8) {
      s.schedule = null;
      s.scheduleStatus = 'insufficient';
      continue;
    }
    try {
      if (draws.has(fingerprint)) s.schedule = draws.get(fingerprint);
      else {
        s.schedule = generateBookingSchedule(chosen, s.rounds);
        draws.set(fingerprint, s.schedule);
      }
      s.scheduleStatus = 'ready';
    } catch {
      s.schedule = null;
      s.scheduleStatus = 'failed';
    }
  }
}
async function ownerHash(req) {
  const token = req.headers.get('X-Booking-Token');
  if (!token) return null;
  if (!/^[a-f0-9]{64}$/.test(token)) fail('รหัสจัดการการจองไม่ถูกต้อง');
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)))]
    .map(x => x.toString(16).padStart(2, '0'))
    .join('');
}
export function publicBooking(
  doc,
  revision,
  players,
  admin,
  now = new Date(),
  club = DEFAULT_CLUB,
  awards = new Map(),
  badges = new Map(),
) {
  const cfg = doc.settings,
    cupWeek = cupWeekFor(doc, club);
  const upcoming = doc.sessions.filter(s => startsAt(s) > +now);
  const sessions = admin
    ? [
        ...upcoming,
        ...doc.sessions
          .filter(
            s =>
              startsAt(s) <= +now &&
              !s.skipped &&
              (s.registrations.length || s.withdrawals?.length),
          )
          .reverse()
          .slice(0, 3),
      ]
    : upcoming;
  return {
    revision,
    canEdit: admin,
    settingsVersion: doc.settingsVersion,
    ...(admin ? { cupWeek, cupVersion: doc.cupVersion ?? 0 } : {}),
    settings: admin
      ? cfg
      : {
          enabled: cfg.enabled,
          weekdays: cfg.weekdays,
          start: cfg.start,
          end: cfg.end,
          capacity: cfg.capacity,
          weeks: cfg.weeks,
          holidayPolicy: cfg.holidayPolicy,
        },
    holidayYears: HOLIDAY_YEARS,
    roster: players.map(({ id, name, thai, lv }) => ({
      id,
      name,
      thai,
      award: awards.get('id:' + id) || '',
      badge: badges.get(id) ?? {
        plays: 0,
        line: globalThis.SenaJobRules.defaultLine(id),
        chosen: false,
        titles: 0,
        latestChamp: false,
      },
      ...(admin ? { lv } : {}),
    })),
    serverNow: now.toISOString(),
    sessions: sessions.map(s => ({
      id: s.id,
      date: s.date,
      started: startsAt(s) <= +now,
      courtNumbers: s.courtNumbers ?? (s.special ? '' : cfg.courtNumbers) ?? '',
      isCup: sessionIsCup(s, cupWeek),
      special: s.special ? { ...s.special, version: s.specialVersion ?? 0 } : null,
      ...(admin
        ? {
            cupOverride: s.cupOverride ?? null,
            courtNumbersOverride: s.courtNumbers ?? null,
            capacityOverride: s.capacityOverride ?? null,
          }
        : {}),
      start: s.start,
      end: s.end,
      capacity: s.capacity,
      rounds: s.rounds,
      holiday: s.holiday,
      skipped: s.skipped,
      cancelled: Boolean(s.cancelled),
      closed: s.closed || (startsAt(s) > +now && unscheduledEmpty(s, cfg)),
      confirmedCount: Math.min(s.registrations.length, s.capacity),
      waitlistCount: Math.max(0, s.registrations.length - s.capacity),
      canJoinWaitlist: s.registrations.length < 200,
      schedule: s.schedule,
      scheduleVersion: s.scheduleVersion,
      scheduleUpdatedAt: s.scheduleUpdatedAt,
      scheduleStatus: s.scheduleStatus,
      cancellationNoticeHours: cfg.cancellationNoticeHours ?? 48,
      cancellationDeadline: new Date(
        startsAt(s) - (cfg.cancellationNoticeHours ?? 48) * 3600000,
      ).toISOString(),
      withdrawals: (s.withdrawals ?? []).map(
        ({
          registrationId,
          playerId,
          name,
          payer,
          guest,
          cancelledAt,
          lateCancellation,
          cancellationNoticeHours,
          acknowledgedAt,
          status,
          cancelledByOrganizer,
          invitedBy,
        }) => ({
          registrationId,
          playerId,
          name,
          payer,
          guest,
          cancelledAt,
          lateCancellation,
          cancellationNoticeHours,
          acknowledgedAt,
          status,
          cancelledByOrganizer,
          invitedBy,
        }),
      ),
      registrations: s.registrations.map((r, i) => ({
        id: r.id,
        playerId: r.playerId,
        source: r.source,
        ...(r.invitedBy ? { invitedBy: r.invitedBy } : {}),
        ...(r.guest
          ? {
              guest: {
                name: r.guest.name,
                hostId: r.guest.hostId,
                ...(admin ? { lv: guestLevel } : {}),
              },
            }
          : {}),
        status: i < s.capacity ? 'confirmed' : 'waitlist',
        position: i < s.capacity ? i + 1 : i - s.capacity + 1,
        canCancel: startsAt(s) > +now && !s.cancelled,
      })),
    })),
  };
}
export async function mutateBooking(env, club, operation, now = new Date()) {
  if (!env.DB) fail('ยังไม่ได้ผูกฐานข้อมูล DB', 503);
  await prepare(env.DB);
  for (let attempt = 0; attempt < 8; attempt++) {
    // The booking document and the roster are independent: read them together.
    const [row, { players, cup }] = await Promise.all([
      env.DB.prepare('SELECT revision,payload FROM booking_clubs WHERE club=?').bind(club).first(),
      clubStateFor(env.DB, club),
    ]);
    const doc = JSON.parse(row.payload),
      before = row.payload;
    materialize(doc, players, now);
    const result = operation ? await operation(doc, players) : null;
    materialize(doc, players, now);
    refreshSchedules(doc, players, now);
    const payload = JSON.stringify(doc);
    if (payload === before) return { doc, revision: row.revision, players, cup, result };
    const update = await env.DB.prepare(
      'UPDATE booking_clubs SET payload=?,revision=revision+1,updated_at=? WHERE club=? AND revision=?',
    )
      .bind(payload, now.toISOString(), club, row.revision)
      .run();
    if (update.meta.changes === 1) return { doc, revision: row.revision + 1, players, cup, result };
  }
  fail('มีผู้จองพร้อมกันหลายคน กรุณาลองอีกครั้ง', 409);
}
export async function bookingRoute(req, env, admin, club, member = null) {
  try {
    if (!['GET', 'POST'].includes(req.method)) return reply({ error: 'Method not allowed' }, 405);
    const owner = await ownerHash(req),
      now = new Date();
    let input = null,
      jobResult = null;
    if (req.method === 'POST') {
      const text = await req.text();
      if (text.length > 30000) fail('ข้อมูลยาวเกินไป');
      try {
        input = JSON.parse(text);
      } catch {
        fail('ข้อมูลไม่ถูกต้อง');
      }
      if (!input || typeof input !== 'object') fail('ข้อมูลไม่ถูกต้อง');
      if (
        [
          'settings',
          'close',
          'venueMap',
          'cupCalendar',
          'reroll',
          'courtNumbers',
          'capacity',
          'specialSave',
          'specialDelete',
          'roundCancel',
          'jobGrant',
        ].includes(input.action) &&
        !admin
      )
        fail('กรุณาเข้าสู่ระบบผู้จัด', 401);
      if (
        ![
          'settings',
          'close',
          'book',
          'cancel',
          'venueMap',
          'cupCalendar',
          'reroll',
          'courtNumbers',
          'capacity',
          'job',
          'jobGrant',
          'sponsorSave',
          'sponsorDelete',
          'specialSave',
          'specialDelete',
          'roundCancel',
        ].includes(input.action)
      )
        fail('ไม่พบคำสั่ง');
      // A job line lives outside the booking document: write it, then answer like a GET.
      if (input.action === 'job') {
        // Organizers may set anyone's line; members only their own.
        const target = admin && input.playerId ? input.playerId : member?.link?.player_id;
        if (!admin && member?.link?.status !== 'approved')
          fail('กรุณาเข้าสู่ระบบ LINE และผูกชื่อก่อน', 401);
        if (!target) fail('กรุณาเลือกผู้เล่น');
        const { LINES, isExclusive } = globalThis.SenaJobRules;
        if (!LINES.includes(input.line)) fail('สายไม่ถูกต้อง');
        if (admin && !(await clubStateFor(env.DB, club)).players.some(p => p.id === target))
          fail('ไม่พบผู้เล่นในก๊วน');
        // Exclusive lines need a grant, even for organizers (they grant with jobGrant).
        if (isExclusive(input.line) && !(await hasJobGrant(env.DB, club, target, input.line)))
          fail('สายนี้ต้องได้รับมอบจากผู้จัดก่อน');
        await setJobLine(env.DB, club, target, input.line);
        jobResult = { message: 'เปลี่ยนสายแล้ว' };
        input = null;
      }
      // Organizers grant or revoke an exclusive line; also outside the booking document.
      if (input?.action === 'jobGrant') {
        if (!globalThis.SenaJobRules.isExclusive(input.line)) fail('สายไม่ถูกต้อง');
        const target = typeof input.playerId === 'string' ? input.playerId : '';
        if (!(await clubStateFor(env.DB, club)).players.some(p => p.id === target))
          fail('ไม่พบผู้เล่นในก๊วน');
        const granted = input.granted === true;
        await setJobGrant(
          env.DB,
          club,
          target,
          input.line,
          granted,
          member?.link?.player_id || 'admin',
        );
        jobResult = { message: granted ? 'มอบสายแล้ว' : 'ถอดสายแล้ว' };
        input = null;
      }
    }
    // Sponsors live outside the booking document (like job lines): check who may
    // write first, check the Cup day inside the document read, write afterwards.
    const sponsorAction = ['sponsorSave', 'sponsorDelete'].includes(input?.action)
      ? await sponsorRequest(env, input, admin, member, club)
      : null;
    // A Cup day with sponsors is not cancelled here: the Cup calendar moves the Cup (and asks
    // where the sponsors go) first, so no sponsor is left on a day that will not happen.
    if (
      input?.action === 'roundCancel' &&
      input.cancelled === true &&
      env.DB &&
      validDate(input.sessionId)
    ) {
      const rows = await listSponsors(env.DB, { clubs: [club], dates: [input.sessionId] });
      if (rows.length)
        fail(
          `วันนี้มีสปอนเซอร์ Cup ${rows.length} ราย · ย้ายวันแข่งใน 🏆 วันแข่งขัน ก่อน แล้วค่อยยกเลิกรอบ`,
          409,
        );
    }
    let cupDiff = null;
    const readSponsors = () =>
      env.DB
        ? listSponsors(env.DB, { clubs: [club], from: bangkokDate(now) }).catch(error => {
            logError('booking:sponsors', error, { club });
            return [];
          })
        : [];
    const earlySponsors = sponsorAction || input?.action === 'cupCalendar' ? null : readSponsors();
    // Badge rows and cup history are independent of the booking document: fetch
    // them at the same time. The latest cup comes from those same rows.
    const [badgeSource, outcome] = await Promise.all([
      env.DB
        ? readBadgeSource(env.DB, club).catch(error => {
            logError('booking:badges', error, { club });
            return null;
          })
        : null,
      mutateBooking(
        env,
        club,
        input
          ? (doc, players) => {
              if (sponsorAction) {
                const s = doc.sessions.find(s => s.id === sponsorAction.date);
                const open = s && startsAt(s) > +now;
                // Organizers may fix or remove an existing entry at any time.
                if (!(admin && sponsorAction.existing)) {
                  if (!open) fail('รอบนี้เริ่มแล้ว แก้สปอนเซอร์ไม่ได้', 409);
                  if (!sessionIsCup(s, cupWeekFor(doc, club)))
                    fail('วันนี้ไม่ใช่วันแข่ง Cup กรุณาโหลดใหม่', 409);
                }
                return {
                  message:
                    input.action === 'sponsorDelete'
                      ? 'ยกเลิกการเป็นสปอนเซอร์แล้ว'
                      : 'บันทึกสปอนเซอร์แล้ว',
                };
              }
              if (input.action === 'venueMap') {
                const next = validateVenueMap(input.url),
                  current = venueMapFor(doc, club);
                if (next === current) return { message: 'บันทึกลิงก์แผนที่แล้ว' };
                if (input.previousUrl !== current)
                  fail('ลิงก์แผนที่ถูกแก้จากอีกเครื่อง กรุณาอัปเดตคิวแล้วลองใหม่', 409);
                doc.venueMapUrl = next;
                return { message: 'บันทึกลิงก์แผนที่แล้ว' };
              }
              if (input.action === 'settings') {
                if (input.settingsVersion !== doc.settingsVersion)
                  fail('ผู้จัดอีกเครื่องแก้การตั้งค่าแล้ว กรุณาโหลดใหม่', 409);
                const cfg = validateSettings(
                  {
                    ...input.settings,
                    cancellationNoticeHours:
                      input.settings?.cancellationNoticeHours ??
                      doc.settings.cancellationNoticeHours ??
                      48,
                    courtNumbers: input.settings?.courtNumbers ?? doc.settings.courtNumbers ?? '',
                  },
                  players,
                );
                doc.settings = cfg;
                doc.settingsVersion++;
                for (const s of doc.sessions) {
                  // Special days keep their own time and size.
                  if (startsAt(s) <= +now || s.special) continue;
                  s.start = cfg.start;
                  s.end = cfg.end;
                  s.capacity = s.capacityOverride ?? cfg.capacity;
                  s.rounds = cfg.rounds;
                  s.registrations = s.registrations.filter(
                    r => r.source !== 'regular' || cfg.regularIds.includes(r.playerId),
                  );
                  s.regularSeen = s.regularSeen.filter(id => cfg.regularIds.includes(id));
                }
                return { message: 'บันทึกการตั้งค่าและลงชื่อขาประจำแล้ว' };
              }
              const session = id => {
                const s = doc.sessions.find(s => s.id === id);
                if (!s || startsAt(s) <= +now)
                  fail('รอบนี้เริ่มแล้ว หรือไม่มีในตาราง กรุณาโหลดใหม่', 409);
                return s;
              };
              if (input.action === 'specialSave') {
                const details = validateSpecial(input);
                const { courtNumbers, ...special } = details;
                const write = s => {
                  s.special = {
                    title: special.title,
                    venue: special.venue,
                    mapUrl: special.mapUrl,
                  };
                  s.specialVersion = (s.specialVersion ?? 0) + 1;
                  s.start = special.start;
                  s.end = special.end;
                  s.capacity = special.capacity;
                  s.rounds = special.rounds;
                  if (courtNumbers) s.courtNumbers = courtNumbers;
                  else delete s.courtNumbers;
                };
                // One day = one round: never on a day that already has a round or a weekly slot.
                const freeDay = date => {
                  if (!validDate(date)) fail('เลือกวันที่');
                  if (date < bangkokDate(now) || date > addDays(bangkokDate(now), 120))
                    fail('เลือกวันที่ตั้งแต่วันนี้ถึง 120 วันข้างหน้า');
                  if (doc.sessions.some(s => s.date === date))
                    fail('วันนี้มีรอบตีอยู่แล้ว เลือกวันอื่น', 409);
                  if (doc.settings.weekdays.includes(weekdayOf(date)))
                    fail('วันนี้เป็นวันตีประจำ เลือกวันอื่น', 409);
                };
                if (input.sessionId != null) {
                  const s = session(input.sessionId);
                  if (!s.special) fail('รอบนี้ไม่ใช่วันตีพิเศษ', 409);
                  if ((s.specialVersion ?? 0) !== input.specialVersion)
                    fail('วันตีพิเศษถูกแก้จากอีกเครื่อง กรุณาโหลดใหม่', 409);
                  // Moving the day: everyone on the list moves with it, in the same order.
                  const from = s.date;
                  const before = { start: s.start, end: s.end, venue: s.special.venue };
                  const moving = input.date != null && input.date !== from;
                  if (moving) {
                    freeDay(input.date);
                    s.id = s.date = input.date;
                  }
                  write(s);
                  if (startsAt(s) <= +now) fail('เวลาเริ่มต้องอยู่หลังเวลาปัจจุบัน');
                  if (!moving) {
                    const ids = listedPlayers(s, players);
                    const changed =
                      before.start !== s.start ||
                      before.end !== s.end ||
                      before.venue !== s.special.venue;
                    if (!changed || !ids.length) return { message: 'บันทึกวันตีพิเศษแล้ว' };
                    return {
                      message: `บันทึกวันตีพิเศษแล้ว · แจ้งคนที่ลงชื่อ ${ids.length} คน`,
                      groupNotice: {
                        kind: 'specialChange',
                        text:
                          `⏰ แก้ตีพิเศษ ${noticeDay(s.date)} · ${s.special.title} → ${s.start}–${s.end} น.` +
                          (s.special.venue ? ' · ' + s.special.venue : ''),
                        payload: {
                          sessionId: s.id,
                          date: s.date,
                          title: s.special.title,
                          start: s.start,
                          end: s.end,
                          venue: s.special.venue,
                          playerIds: ids,
                          names: ids.map(id => players.find(p => p.id === id).name),
                        },
                      },
                    };
                  }
                  doc.sessions.sort((a, b) => a.date.localeCompare(b.date));
                  const ids = listedPlayers(s, players);
                  return {
                    message: ids.length
                      ? `ย้ายวันตีพิเศษแล้ว · แจ้งคนที่ลงชื่อ ${ids.length} คน`
                      : 'ย้ายวันตีพิเศษแล้ว',
                    moved: {
                      from,
                      to: s.date,
                      title: s.special.title,
                      playerIds: ids,
                      names: ids.map(id => players.find(p => p.id === id).name),
                    },
                  };
                }
                if (!doc.settings.enabled)
                  fail('เปิดรับจองออนไลน์ในตั้งค่าก่อนเพิ่มวันตีพิเศษ', 409);
                freeDay(input.date);
                const s = {
                  id: input.date,
                  date: input.date,
                  registrations: [],
                  regularSeen: [],
                  hasFilled: false,
                  schedule: null,
                  scheduleVersion: 0,
                  fingerprint: '',
                  closed: false,
                };
                write(s);
                if (startsAt(s) <= +now) fail('เวลาเริ่มต้องอยู่หลังเวลาปัจจุบัน');
                // The organizer who made it (LINE login linked to a player) is the first to join.
                const creator =
                  member?.link?.status === 'approved' &&
                  players.find(p => p.id === member.link.player_id);
                // Then the players the organizer ticked, in the order they were ticked.
                const picked = input.playerIds ?? [];
                if (
                  !Array.isArray(picked) ||
                  picked.length > 60 ||
                  new Set(picked).size !== picked.length ||
                  !picked.every(id => players.some(p => p.id === id))
                )
                  fail('รายชื่อที่เลือกไม่ถูกต้อง กรุณาโหลดใหม่');
                const ids = [
                  ...(creator ? [creator.id] : []),
                  ...picked.filter(id => id !== creator?.id),
                ];
                for (const playerId of ids)
                  s.registrations.push({
                    id: crypto.randomUUID(),
                    playerId,
                    seq: ++doc.seq,
                    source: 'manual',
                    ownerHash: owner,
                    createdAt: now.toISOString(),
                  });
                doc.sessions.push(s);
                doc.sessions.sort((a, b) => a.date.localeCompare(b.date));
                return {
                  message:
                    'เพิ่มวันตีพิเศษแล้ว' +
                    (creator ? ' · ลงชื่อคุณเป็นคนแรก' : '') +
                    (ids.length > (creator ? 1 : 0) ? ` · ลงชื่อแล้ว ${ids.length} คน` : ''),
                  created: s.id,
                };
              }
              if (input.action === 'roundCancel') {
                const s = session(input.sessionId);
                if (s.special) fail('วันตีพิเศษ ยกเลิกได้ในหน้าแก้ไขวันตีพิเศษ', 409);
                if (typeof input.cancelled !== 'boolean') fail('ข้อมูลไม่ถูกต้อง');
                if (Boolean(s.cancelled) === input.cancelled)
                  fail('รอบนี้ถูกเปลี่ยนจากอีกเครื่องแล้ว กรุณาโหลดใหม่', 409);
                if (input.cancelled) s.cancelled = true;
                else delete s.cancelled;
                s.skipped = !!s.cancelled || (!!s.holiday && doc.settings.holidayPolicy === 'skip');
                const ids = listedPlayers(s, players);
                const tag = noticeClub(club),
                  day = noticeDay(s.date);
                return {
                  message:
                    (input.cancelled ? 'ยกเลิกรอบนี้แล้ว' : 'เปิดรอบนี้อีกครั้งแล้ว') +
                    (ids.length ? ` · แจ้งคนที่ลงชื่อ ${ids.length} คน` : ''),
                  ...(ids.length
                    ? {
                        groupNotice: {
                          kind: input.cancelled ? 'roundCancel' : 'roundReopen',
                          text: input.cancelled
                            ? `❌ ยกเลิกรอบ ${tag} ${day} ${s.start}–${s.end} น.`
                            : `✅ เปิดรอบ ${tag} ${day} ${s.start}–${s.end} น. อีกครั้ง`,
                          payload: {
                            sessionId: s.id,
                            date: s.date,
                            start: s.start,
                            end: s.end,
                            playerIds: ids,
                            names: ids.map(id => players.find(p => p.id === id).name),
                          },
                        },
                      }
                    : {}),
                };
              }
              if (input.action === 'specialDelete') {
                const s = session(input.sessionId);
                if (!s.special) fail('รอบนี้ไม่ใช่วันตีพิเศษ', 409);
                if ((s.specialVersion ?? 0) !== input.specialVersion)
                  fail('วันตีพิเศษถูกแก้จากอีกเครื่อง กรุณาโหลดใหม่', 409);
                // Everyone to tag in the group: players on the list and the hosts of guests.
                const ids = listedPlayers(s, players);
                doc.sessions = doc.sessions.filter(x => x !== s);
                return {
                  message: ids.length
                    ? `ยกเลิกวันตีพิเศษแล้ว · แจ้งคนที่ลงชื่อ ${ids.length} คน`
                    : 'ยกเลิกวันตีพิเศษแล้ว',
                  cancelled: {
                    date: s.date,
                    title: s.special.title,
                    venue: s.special.venue,
                    playerIds: ids,
                    names: ids.map(id => players.find(p => p.id === id).name),
                  },
                };
              }
              if (input.action === 'courtNumbers') {
                const s = session(input.sessionId);
                const next = normalizeCourtNumbers(input.courtNumbers);
                if ((s.courtNumbers ?? null) !== input.previousCourtNumbers)
                  fail('เลขคอร์ตถูกแก้จากอีกเครื่อง กรุณาโหลดใหม่', 409);
                if (next) s.courtNumbers = next;
                else delete s.courtNumbers;
                return { message: 'บันทึกเลขคอร์ตแล้ว' };
              }
              if (input.action === 'capacity') {
                const s = session(input.sessionId);
                if (
                  s.capacity !== input.previousCapacity ||
                  (!s.special &&
                    input.previousCapacityOverride !== undefined &&
                    (s.capacityOverride ?? null) !== input.previousCapacityOverride)
                )
                  fail('จำนวนคนถูกแก้จากอีกเครื่อง กรุณาโหลดใหม่', 409);
                if (input.capacity === null || input.capacity === '') {
                  if (s.special) fail('จำนวนตัวจริง 4–24 คน');
                  delete s.capacityOverride;
                  s.capacity = doc.settings.capacity;
                  return { message: `ใช้จำนวนคนเริ่มต้น (${s.capacity} คน) แล้ว` };
                }
                if (!integer(input.capacity, 4, 24)) fail('จำนวนตัวจริง 4–24 คน');
                s.capacity = input.capacity;
                if (s.special) s.specialVersion = (s.specialVersion ?? 0) + 1;
                else s.capacityOverride = input.capacity;
                return { message: `บันทึกจำนวนคนเป็น ${s.capacity} คนแล้ว` };
              }
              if (input.action === 'cupCalendar') {
                const { week, changes, cupVersion } = input;
                if (cupVersion !== (doc.cupVersion ?? 0))
                  fail('ผู้จัดอีกเครื่องแก้ปฏิทิน Cup แล้ว กรุณาโหลดค่าล่าสุด', 409);
                if (
                  !integer(week, 0, 5) ||
                  !Array.isArray(changes) ||
                  changes.length > doc.sessions.length ||
                  !changes.every(
                    c =>
                      c && validDate(c.date) && (c.isCup === null || typeof c.isCup === 'boolean'),
                  ) ||
                  new Set(changes.map(c => c.date)).size !== changes.length
                )
                  fail('ตรวจสัปดาห์และวันแข่ง Cup อีกครั้ง');
                const moves = input.sponsorMoves ?? [];
                if (
                  !Array.isArray(moves) ||
                  moves.length > 20 ||
                  !moves.every(m => m && validDate(m.from) && (m.to === null || validDate(m.to))) ||
                  new Set(moves.map(m => m.from)).size !== moves.length
                )
                  fail('เลือกวันย้ายสปอนเซอร์ใหม่');
                const future = doc.sessions.filter(s => startsAt(s) > +now);
                const before = new Map(
                  future.map(s => [s.date, sessionIsCup(s, cupWeekFor(doc, club))]),
                );
                for (const { date, isCup } of changes) {
                  // Started rounds are allowed: the organizer list shows the latest ones so a
                  // Cup day that was not held (e.g. tonight) can be turned back into a round.
                  const s = doc.sessions.find(s => s.id === date);
                  if (!s) fail('ไม่พบรอบนี้ในตาราง กรุณาโหลดใหม่', 409);
                  if (s.skipped) fail('รอบนี้งดจองวันหยุด กรุณาโหลดค่าล่าสุด', 409);
                  if (isCup === null) delete s.cupOverride;
                  else s.cupOverride = isCup;
                }
                doc.cupWeek = week;
                doc.cupVersion = (doc.cupVersion ?? 0) + 1;
                const after = new Map(future.map(s => [s.date, sessionIsCup(s, week)]));
                const lost = [...before].filter(([d, was]) => was && !after.get(d)).map(([d]) => d);
                const gained = [...after].filter(([d, is]) => is && !before.get(d)).map(([d]) => d);
                if (!moves.every(m => lost.includes(m.from) && (m.to === null || after.get(m.to))))
                  fail('เลือกวันย้ายสปอนเซอร์ใหม่');
                cupDiff = { lost, gained, moves };
                return { message: 'บันทึกวันแข่งขันแล้ว' };
              }
              if (input.action === 'reroll') {
                const s = session(input.sessionId);
                refreshSchedules(doc, players, now);
                if (
                  !doc.settings.enabled ||
                  s.closed ||
                  s.skipped ||
                  !s.schedule ||
                  s.scheduleVersion !== input.scheduleVersion
                ) {
                  fail('ตารางรอบนี้เปลี่ยนแล้วหรือยังไม่พร้อม กรุณาอัปเดตคิว', 409);
                }
                const chosen = bookingPlayers(s, players);
                try {
                  s.schedule = generateBookingSchedule(chosen, s.rounds, s.schedule);
                } catch {
                  fail('ยังไม่พบตารางแบบอื่นที่เข้าเงื่อนไข จึงเก็บตารางเดิมไว้', 409);
                }
                s.scheduleRerolled = true;
                s.scheduleVersion++;
                s.scheduleUpdatedAt = now.toISOString();
                return { message: 'จัดคู่ใหม่และบันทึกตารางแล้ว' };
              }
              if (input.action === 'close') {
                const s = session(input.sessionId);
                if (typeof input.closed !== 'boolean') fail('ข้อมูลไม่ถูกต้อง');
                if (!input.closed && unscheduledEmpty(s, doc.settings))
                  fail('วันนี้อยู่นอกวันจองประจำ กรุณาเพิ่มวันในตั้งค่าก่อนเปิดรับจอง', 409);
                s.closed = input.closed;
                return { message: s.closed ? 'ปิดรับจองรอบนี้แล้ว' : 'เปิดรับจองรอบนี้แล้ว' };
              }
              if (input.action === 'book') {
                if (
                  memberMode(env) &&
                  !admin &&
                  (member?.link?.status !== 'approved' || input.playerId !== member.link.player_id)
                )
                  fail('กรุณาเข้าสู่ระบบ LINE และผูกชื่อของคุณก่อนจอง', 403);
                if (!doc.settings.enabled) fail('ผู้จัดยังไม่เปิดรับจอง', 409);
                if (!owner) fail('กรุณาเปิดใช้พื้นที่จัดเก็บในเบราว์เซอร์เพื่อจัดการการจอง');
                const player = players.find(p => p.id === input.playerId);
                if (!player) fail('ไม่พบผู้เล่นในก๊วน กรุณาติดต่อผู้จัด');
                if (
                  !Array.isArray(input.sessionIds) ||
                  input.sessionIds.length < 1 ||
                  input.sessionIds.length > 56 ||
                  new Set(input.sessionIds).size !== input.sessionIds.length
                )
                  fail('เลือกวันที่ต้องการจองอย่างน้อย 1 วัน');
                const sessions = input.sessionIds.map(session);
                if (sessions.some(s => s.closed || s.skipped || unscheduledEmpty(s, doc.settings)))
                  fail('มีวันที่ปิดรับจองหรือข้ามวันหยุดอยู่ กรุณาเลือกใหม่', 409);
                if (sessions.some(s => s.holiday) && input.acceptHoliday !== true)
                  fail('มีวันหยุดในวันที่เลือก กรุณายืนยันรับทราบก่อนจอง', 409);
                const guest = bookingGuest(input.guest, player.id);
                const friend =
                  input.friendId == null ? null : players.find(p => p.id === input.friendId);
                if (input.friendId != null && (!friend || friend.id === player.id))
                  fail('เลือกเพื่อนในระบบที่ไม่ใช่ตัวเอง 1 คน');
                let added = 0,
                  guestsAdded = 0,
                  friendsAdded = 0;
                const duplicateIds = [];
                for (const s of sessions) {
                  const hasHost = s.registrations.some(r => r.playerId === player.id);
                  const hostBooking = s.registrations.find(r => r.playerId === player.id);
                  if (hostBooking?.invitedBy && (guest || friend))
                    fail('รอบนี้มีเพื่อนจองและจ่ายแทนให้แล้ว ให้ผู้จัดช่วยก่อนเพิ่มคนอื่น', 409);
                  const currentFriend =
                    friend && s.registrations.find(r => r.playerId === friend.id);
                  if (currentFriend && currentFriend.invitedBy !== player.id)
                    fail('เพื่อนที่เลือกมีชื่อในรอบนี้แล้ว ไม่เปลี่ยนผู้จ่ายให้โดยอัตโนมัติ', 409);
                  if (
                    friend &&
                    s.registrations.some(r => r.invitedBy === player.id && r.playerId !== friend.id)
                  )
                    fail('จองให้เพื่อนในระบบได้ 1 คนต่อรอบ', 409);
                  const nameKey = value => value.normalize('NFC').trim().toLowerCase();
                  const sponsored =
                    friend ||
                    players.find(p =>
                      s.registrations.some(r => r.playerId === p.id && r.invitedBy === player.id),
                    );
                  if (
                    guest &&
                    (nameKey(guest.name) === nameKey(player.name) ||
                      (sponsored && nameKey(guest.name) === nameKey(sponsored.name)))
                  )
                    fail('ชื่อแขกซ้ำกับสมาชิกในกลุ่ม กรุณาระบุชื่อให้ต่างกัน');
                  if (
                    friend &&
                    s.registrations.some(
                      r =>
                        r.guest?.hostId === player.id &&
                        nameKey(r.guest.name) === nameKey(friend.name),
                    )
                  )
                    fail('ชื่อเพื่อนซ้ำกับแขกที่จองไว้ กรุณาให้ผู้จัดตรวจสอบก่อน');
                  const addFriend = friend && !currentFriend;
                  const addGuest =
                    guest &&
                    !s.registrations.some(
                      r =>
                        r.guest?.hostId === player.id &&
                        r.guest.name.toLowerCase() === guest.name.toLowerCase(),
                    );
                  const seats =
                    Number(!hasHost) + Number(Boolean(addGuest)) + Number(Boolean(addFriend));
                  if (!seats) {
                    duplicateIds.push(s.id);
                    continue;
                  }
                  if (s.registrations.length + seats > 200) fail('คิวสำรองรอบนี้เต็มแล้ว', 409);
                  const register = (playerId, extra = {}) => {
                    s.registrations.push({
                      id: crypto.randomUUID(),
                      playerId,
                      seq: ++doc.seq,
                      source: 'manual',
                      ownerHash: owner,
                      createdAt: now.toISOString(),
                      ...extra,
                    });
                  };
                  if (!hasHost) register(player.id);
                  if (addFriend) {
                    register(friend.id, { invitedBy: player.id });
                    friendsAdded++;
                  }
                  if (addGuest) {
                    register('guest:' + crypto.randomUUID(), { guest });
                    guestsAdded++;
                  }
                  added++;
                }
                const duplicate = duplicateIds.length;
                return {
                  added,
                  guestsAdded,
                  friendsAdded,
                  duplicate,
                  duplicateIds,
                  message: added
                    ? `จองเรียบร้อย ${added} วัน${friendsAdded ? ` • จองให้เพื่อน ${friendsAdded} ที่นั่ง` : ``}${guestsAdded ? ` • เพิ่มแขก ${guestsAdded} ที่นั่ง` : ''}${duplicate ? ` • ลงชื่อไว้แล้ว ${duplicate} วัน` : ''}`
                    : 'มีชื่อในวันที่เลือกแล้ว ไม่ได้เพิ่มซ้ำ',
                };
              }
              if (input.action === 'cancel') {
                const s = session(input.sessionId),
                  r = s.registrations.find(r => r.id === input.registrationId);
                if (!r) fail('รายการนี้ถูกถอนแล้ว กรุณาโหลดใหม่', 409);
                // A cancelled round keeps its list (for a reopen): nobody withdraws from it.
                if (s.cancelled) fail('รอบนี้ถูกยกเลิกแล้ว ไม่ต้องถอนชื่อ', 409);
                if (
                  memberMode(env) &&
                  !admin &&
                  (member?.link?.status !== 'approved' ||
                    ((r.guest?.hostId || r.invitedBy || r.playerId) !== member.link.player_id &&
                      r.playerId !== member.link.player_id))
                )
                  fail('ถอนได้เฉพาะรายการของตัวเอง กรุณาให้ผู้จัดช่วย', 403);
                const hours = doc.settings.cancellationNoticeHours ?? 48;
                const deadline = startsAt(s) - hours * 3600000,
                  late = +now > deadline;
                if (late && input.acceptLateCancellation !== true)
                  throw new BookingError(
                    `เลยเวลาถอนปลอดภัย ${hours} ชั่วโมงก่อนเริ่มแล้ว หากผู้เล่นไม่ครบจนไม่สามารถตีได้ อาจมีค่าใช้จ่าย กรุณากดรับทราบก่อนยืนยันถอนตัว`,
                    409,
                    {
                      code: 'LATE_CANCELLATION_ACK_REQUIRED',
                      cancellationNoticeHours: hours,
                      cancellationDeadline: new Date(deadline).toISOString(),
                    },
                  );
                const removed = s.registrations.filter(
                  x =>
                    x.id === r.id || x.guest?.hostId === r.playerId || x.invitedBy === r.playerId,
                );
                s.withdrawals ??= [];
                const confirmedBefore = new Set(
                  s.registrations.slice(0, s.capacity).map(x => x.playerId),
                );
                for (const x of removed) {
                  const host = x.guest?.hostId || x.invitedBy || x.playerId,
                    payer = players.find(p => p.id === host)?.name || 'ผู้เล่นที่นำออกจากก๊วน';
                  s.withdrawals.push({
                    registrationId: x.id,
                    playerId: x.playerId,
                    name: x.guest?.name || players.find(p => p.id === x.playerId)?.name || payer,
                    payer,
                    payerKey: 'member:' + host,
                    guest: Boolean(x.guest),
                    ...(x.invitedBy ? { invitedBy: x.invitedBy } : {}),
                    cancelledAt: now.toISOString(),
                    lateCancellation: late,
                    cancellationNoticeHours: hours,
                    acknowledgedAt: late ? now.toISOString() : null,
                    status: s.registrations.indexOf(x) < s.capacity ? 'confirmed' : 'waitlist',
                    cancelledByOrganizer: admin,
                    ...(member ? { actorUserId: member.userId } : {}),
                  });
                }
                s.registrations = s.registrations.filter(
                  x =>
                    x.id !== r.id && x.guest?.hostId !== r.playerId && x.invitedBy !== r.playerId,
                );
                return {
                  message: 'ถอนชื่อแล้ว • คิวสำรองและตารางคู่ปรับให้อัตโนมัติ',
                  withdrawn: {
                    sessionId: s.id,
                    date: s.date,
                    name:
                      r.guest?.name || players.find(p => p.id === r.playerId)?.name || 'ผู้เล่น',
                    extra: removed.length - 1,
                    promotedIds: s.registrations
                      .slice(0, s.capacity)
                      .map(x => x.playerId)
                      .filter(id => !confirmedBefore.has(id)),
                  },
                };
              }
            }
          : null,
        now,
      ),
    ]);
    // Medals of the latest cup, keyed by roster id ('id:<player id>').
    let sponsorNotice = null;
    if (sponsorAction)
      sponsorNotice = await writeSponsor(env, club, input, sponsorAction, outcome, now);
    if (cupDiff && env.DB && (cupDiff.lost.length || cupDiff.gained.length))
      await applyCupMoves(env.DB, club, cupDiff, +now).catch(error =>
        logError('booking:sponsor-moves', error, { club }),
      );
    const sponsorRows = await (earlySponsors ?? readSponsors());
    const awards = cupMedals(
      (badgeSource && latestCupOf(badgeSource)) ?? outcome.cup,
      identityFrom(outcome.players, club, badgeSource?.legacy),
    );
    const badges = badgeSource ? badgesFrom(badgeSource, club, outcome.players, awards) : undefined;
    const view = publicBooking(
      outcome.doc,
      outcome.revision,
      outcome.players,
      admin,
      now,
      club,
      awards,
      badges,
    );
    // Exact play counts go only to organizers and the badge owner; everyone else
    // gets the lowest count with the same badge, which draws the same picture.
    const ownId = member?.link?.status === 'approved' ? member.link.player_id : null;
    if (!admin)
      for (const p of view.roster)
        if (p.id !== ownId) {
          // Held-but-unworn exclusive lines stay private too.
          const { grants, ...rest } = p.badge;
          p.badge = { ...rest, plays: globalThis.SenaJobRules.levelFloor(p.badge.plays) };
        }
    const sponsorOwner = memberMode(env) ? ownId : null;
    for (const s of view.sessions) {
      if (!s.isCup) continue;
      const rows = sponsorRows.filter(r => r.cup_date === s.date);
      s.sponsors = sponsorView(rows, {
        players: outcome.players,
        ownId: sponsorOwner,
        admin,
        started: s.started,
      });
      s.sponsorFull = rows.length >= SPONSOR_LIMIT;
    }
    if (memberMode(env)) {
      view.requireLogin = true;
      view.member = {
        loggedIn: Boolean(member),
        status: member?.link?.status || null,
        playerId: member?.link?.status === 'approved' ? member.link.player_id : null,
      };
      for (const session of view.sessions)
        for (const r of session.registrations)
          r.canCancel =
            r.canCancel &&
            (admin ||
              (member?.link?.status === 'approved' &&
                ((r.guest?.hostId || r.invitedBy || r.playerId) === member.link.player_id ||
                  r.playerId === member.link.player_id)));
    }
    const { withdrawn, cancelled, created, moved, groupNotice, ...result } = outcome.result ?? {};
    let notice = sponsorNotice;
    try {
      notice ??= await bookingNotice(env, club, input, outcome, {
        withdrawn,
        cancelled,
        created,
        moved,
        groupNotice,
      });
    } catch (error) {
      logError('booking:notice', error);
    }
    return reply({
      ...view,
      venueMapUrl: venueMapFor(outcome.doc, club),
      result: jobResult ?? (outcome.result ? result : outcome.result),
      ...(notice ? { notice } : {}),
    });
  } catch (e) {
    if (e instanceof BookingError) return reply({ error: e.message, ...e.details }, e.status);
    throw e;
  }
}
// Text the LIFF page posts into the LINE group after a booking or withdrawal.
async function bookingNotice(
  env,
  club,
  input,
  outcome,
  { withdrawn, cancelled, created, moved, groupNotice },
) {
  const tag = noticeClub(club),
    { doc, players } = outcome,
    nameOf = id => players.find(p => p.id === id)?.name || 'ผู้เล่น';
  let text;
  // Organizer changes that people on the list must know: Badbot tags them for the code.
  if (groupNotice)
    return {
      text: groupNotice.text + (await codeSuffix(env, club, groupNotice.kind, groupNotice.payload)),
      liffId: env.LINE_LIFF_ID || '',
    };
  if (input?.action === 'book' && outcome.result?.added > 0) {
    const skipped = new Set(outcome.result.duplicateIds),
      lines = [],
      booked = [];
    for (const id of input.sessionIds) {
      const s = doc.sessions.find(s => s.id === id);
      if (!s || skipped.has(id)) continue;
      booked.push(s);
      const i = s.registrations.findIndex(r => r.playerId === input.playerId);
      const status =
        i < 0
          ? 'ลงชื่อให้เพื่อน/แขก'
          : i < s.capacity
            ? `ตัวจริง ${Math.min(s.registrations.length, s.capacity)}/${s.capacity}`
            : `สำรองคิว ${i - s.capacity + 1}`;
      lines.push(noticeDay(s.date) + ' · ' + status);
    }
    if (!lines.length) return;
    const friend =
      input.friendId != null && outcome.result.friendsAdded ? nameOf(input.friendId) : '';
    const extras =
      (friend ? ' · +เพื่อน ' + friend : '') +
      (outcome.result.guestsAdded ? ' · +แขก ' + String(input.guest?.name || '').trim() : '');
    const head = `🏸 ${nameOf(input.playerId)} จอง ${tag}`;
    text =
      lines.length === 1
        ? `${head} ${lines[0]}${extras}`
        : [head + extras, ...lines.map(line => '• ' + line)].join('\n');
    text += await codeSuffix(env, club, 'book', {
      playerId: input.playerId,
      sessionIds: booked.sort((a, b) => a.date.localeCompare(b.date)).map(s => s.id),
    });
  } else if (input?.action === 'specialSave' && created) {
    // Badbot answers the code with the new day's roster card so the whole group sees it.
    const s = doc.sessions.find(s => s.id === created);
    if (!s) return;
    text =
      `⭐ เปิดตีพิเศษ ${noticeDay(s.date)} · ${s.start}–${s.end} น.` +
      (s.special.venue ? ' · ' + s.special.venue : '') +
      (s.special.title ? ' · ' + s.special.title : '') +
      (await codeSuffix(env, club, 'specialNew', { sessionId: s.id }));
  } else if (input?.action === 'specialSave' && moved?.playerIds.length) {
    // Badbot tags everyone on the list and shows the day's card at its new date.
    text =
      `📅 ย้ายตีพิเศษ ${noticeDay(moved.from)} → ${noticeDay(moved.to)} · ${moved.title}` +
      (await codeSuffix(env, club, 'specialMove', moved));
  } else if (input?.action === 'specialDelete' && cancelled?.playerIds.length) {
    // Badbot answers the code by tagging everyone who was on the list.
    text =
      `❌ ยกเลิกตีพิเศษ ${noticeDay(cancelled.date)}` +
      (cancelled.title ? ' · ' + cancelled.title : '') +
      (await codeSuffix(env, club, 'specialCancel', {
        date: cancelled.date,
        title: cancelled.title,
        playerIds: cancelled.playerIds,
        names: cancelled.names,
      }));
  } else if (input?.action === 'cancel' && withdrawn) {
    const { sessionId, date, promotedIds } = withdrawn;
    text =
      `➖ ${withdrawn.name} ถอน ${tag} ${noticeDay(date)}` +
      (withdrawn.extra > 0 ? ` · พร้อมแขก/เพื่อน ${withdrawn.extra} คน` : '') +
      (await codeSuffix(env, club, 'withdraw', { sessionId, date, promotedIds }));
  } else return;
  return { text, liffId: env.LINE_LIFF_ID || '' };
}
// Who is writing a sponsor entry, checked before the booking document is read.
// Returns { date, existing, playerId }.
async function sponsorRequest(env, input, admin, member, club) {
  if (!env.DB) fail('ยังไม่ได้ผูกฐานข้อมูล DB', 503);
  const own = memberMode(env)
    ? member?.link?.status === 'approved'
      ? member.link.player_id
      : null
    : input.playerId || null;
  let existing = null;
  if (input.id != null) {
    if (typeof input.id !== 'string' || !Number.isInteger(input.revision)) fail('ข้อมูลไม่ถูกต้อง');
    existing = await getSponsor(env.DB, input.id);
    if (!existing || existing.club !== club || existing.hidden)
      fail('ไม่พบสปอนเซอร์รายการนี้ กรุณาโหลดใหม่', 409);
    if (!admin && (!own || existing.player_id !== own)) fail('แก้ได้เฉพาะสปอนเซอร์ของตัวเอง', 403);
    return { date: existing.cup_date, existing, playerId: existing.player_id };
  }
  if (input.action === 'sponsorDelete') fail('ข้อมูลไม่ถูกต้อง');
  if (!validDate(input.date)) fail('ข้อมูลไม่ถูกต้อง');
  if (!admin) {
    if (!own) fail('กรุณาเข้าสู่ระบบ LINE และผูกชื่อก่อน', 403);
    if (input.playerId !== own) fail('ลงสปอนเซอร์ได้เฉพาะในชื่อของตัวเอง', 403);
  }
  return { date: input.date, existing: null, playerId: input.playerId || null };
}

// Writes the sponsor entry after the Cup day check passed; returns the group
// notice for a new entry when the player asked for one.
async function writeSponsor(env, club, input, action, outcome, now) {
  const nameOf = id => outcome.players.find(p => p.id === id)?.name;
  if (input.action === 'sponsorDelete') {
    await deleteSponsor(env.DB, input.id, input.revision);
    return null;
  }
  if (action.existing) {
    // An edit keeps the stored name unless the player's current name is known;
    // a sponsor who is not a player (or left the roster) keeps their snapshot.
    const clean = cleanSponsorInput({ ...input, playerId: 'kept' }, { admin: false });
    const displayName = nameOf(action.playerId) ?? action.existing.display_name;
    await updateSponsor(env.DB, input.id, input.revision, { ...clean, displayName }, +now);
    return null;
  }
  // Only a new entry without a player (an organizer's) carries its own display name.
  const clean = cleanSponsorInput(
    { ...input, playerId: action.playerId },
    { admin: !action.playerId },
  );
  if (action.playerId && !nameOf(action.playerId)) fail('ไม่พบผู้เล่นในก๊วน กรุณาติดต่อผู้จัด');
  const displayName = action.playerId ? nameOf(action.playerId) : clean.displayName;
  const row = await createSponsor(
    env.DB,
    {
      id: crypto.randomUUID(),
      club,
      cupDate: action.date,
      playerId: action.playerId,
      ...clean,
      displayName,
    },
    +now,
  );
  if (input.notify !== true) return null;
  return {
    text:
      '🎁 ขอเป็นสปอนเซอร์ ' +
      clubOf(club).cupName.toUpperCase() +
      ' ' +
      noticeDay(action.date) +
      (await codeSuffix(env, club, 'sponsor', { id: row.id })),
    liffId: env.LINE_LIFF_ID || '',
  };
}
// " #code" so Badbot answers with the round's list; without a code the text still goes out.
async function codeSuffix(env, club, kind, payload) {
  try {
    return ' #' + (await createNotice(env.DB, { club, kind, payload }));
  } catch (error) {
    logError('booking:notice-code', error);
    return '';
  }
}
export async function scheduledBookings(env, now = new Date()) {
  // One club failing must not skip the others: log it and carry on.
  for (const club of CLUB_IDS) {
    try {
      const { doc, players } = await mutateBooking(env, club, null, now);
      await recordAttendance(
        env.DB,
        club,
        doc,
        players,
        bangkokDate(now),
        /^\d{4}-\d{2}-\d{2}$/.test(env.ATTENDANCE_START || '') ? env.ATTENDANCE_START : '',
      );
    } catch (error) {
      logError('cron:bookings-club', error, { club });
    }
  }
}
