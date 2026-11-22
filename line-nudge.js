import { bangkokDate } from './booking.js';
import { billingLineMessages } from './billing.js';
import { flexRejected, rosterOf, siteOrigin } from './line-reply.js';
import { flexFallback } from './line-roster-card.js';
import { logError } from './log.js';
import { memberMode } from './member.js';
import { SQL } from './schema.js';

const DAY_MS = 86400000;
const NUDGE_FROM_HOUR = 8;
const thaiHour = new Intl.DateTimeFormat('en-GB', {
  hour: '2-digit',
  hourCycle: 'h23',
  timeZone: 'Asia/Bangkok',
});

// The Thai date a message counts for, or null before 08:00 (too early to nudge).
export function nudgeDay(timestamp) {
  const at = new Date(timestamp);
  if (Number(thaiHour.format(at)) < NUDGE_FROM_HOUR) return null;
  return bangkokDate(at);
}

async function prepare(db) {
  await db.prepare(SQL.lineDailyNudges).run();
}

// True only for the caller that gets to send today's reminder for this group.
// Old rows are removed by the nightly cron (pruneLineRows), not here: this runs for
// chat messages and every write counts against D1's daily write limit.
export async function claimNudge(env, group, day, now = Date.now()) {
  await prepare(env.DB);
  const claim = await env.DB.prepare(
    'INSERT OR IGNORE INTO line_daily_nudges (group_id,day,claimed_at) VALUES (?,?,?)',
  )
    .bind(group, day, now)
    .run();
  return claim.meta.changes > 0;
}

export async function releaseNudge(env, group, day) {
  await prepare(env.DB);
  await env.DB.prepare('DELETE FROM line_daily_nudges WHERE group_id=? AND day=?')
    .bind(group, day)
    .run();
}

// A bill answer (badbot bill, or the card after a bill is opened) counts as today's reminder.
export async function recordNudged(env, group, timestamp) {
  const day = nudgeDay(timestamp);
  if (day) await claimNudge(env, group, day);
}

async function reply(env, event, messages) {
  const post = body =>
    fetch('https://api.line.me/v2/bot/message/reply', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + env.LINE_CHANNEL_ACCESS_TOKEN,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        replyToken: event.replyToken,
        messages: body,
        notificationDisabled: false,
      }),
      signal: AbortSignal.timeout(10000),
    });
  let response = await post(messages);
  if (response.ok) return;
  let error = await response.json().catch(() => ({}));
  // LINE refusing a Flex card must not mean silence: send the same thing as text once.
  if (response.status === 400 && flexRejected(messages, error)) {
    response = await post(messages.map(flexFallback));
    if (response.ok) return;
    error = await response.json().catch(() => ({}));
  }
  // A 400 that text cannot fix (bad mention, token) would fail again on every message
  // today: keep the day claimed and log what LINE said. Anything else may be transient.
  if (response.status === 400) {
    logError('line-nudge:rejected', error?.message || 'LINE rejected the reminder', {
      status: 400,
      requestId: response.headers.get('x-line-request-id'),
      details: error?.details,
    });
    return;
  }
  throw Error('LINE reply unavailable (' + response.status + ')');
}

// Ordinary text in a linked group, first one after 08:00 Thai: remind the open bills,
// once per group per day, using the message's own (free) reply token.
export async function morningNudge(event, env) {
  const group = event.source?.groupId;
  if (
    event.type !== 'message' ||
    event.message?.type !== 'text' ||
    event.source?.type !== 'group' ||
    !group ||
    !event.replyToken ||
    event.mode === 'standby' ||
    !env.LINE_CHANNEL_ACCESS_TOKEN ||
    // Bill replies need member login (billingLineMessages): nothing to send without it.
    !memberMode(env) ||
    !env.LINE_LIFF_ID
  )
    return;
  const day = nudgeDay(Number.isFinite(event.timestamp) ? event.timestamp : Date.now());
  if (!day) return;
  // One read answers both questions (is the group linked, was today handled), so a
  // chatty group costs one read per message and no writes once the day is claimed.
  await env.DB.prepare(SQL.lineGroups).run();
  await prepare(env.DB);
  const { results } = await env.DB.prepare(
    'SELECT g.club, EXISTS(SELECT 1 FROM line_daily_nudges n WHERE n.group_id=g.group_id AND n.day=?) AS done FROM line_groups g WHERE g.group_id=?',
  )
    .bind(day, group)
    .all();
  if (!results.length || results.some(r => r.done)) return;
  const scope = results.length > 1 ? 'all' : results[0].club;
  if (!(await claimNudge(env, group, day))) return;
  try {
    const messages = await billingLineMessages(env, scope, siteOrigin(env), group, [], {
      rosterOf: rosterOf(env),
      quietIfEmpty: true,
    });
    // No open bills: keep the claim so later messages today do not search again.
    // A bill opened later today is announced by its own notice card.
    if (!messages?.length) return;
    await reply(env, event, messages);
  } catch (error) {
    logError('line-nudge:send', error);
    await releaseNudge(env, group, day).catch(releaseError =>
      logError('line-nudge:release', releaseError),
    );
    throw error;
  }
}

// Nightly cron: drop week-old bookkeeping rows of the LINE bot (daily nudge claims,
// answered webhook events, notice codes) in one place instead of on every message.
export async function pruneLineRows(env, now = Date.now()) {
  if (!env.DB) return;
  const before = now - 7 * DAY_MS;
  for (const [schema, sql] of [
    [SQL.lineDailyNudges, 'DELETE FROM line_daily_nudges WHERE claimed_at<?'],
    [SQL.lineReplyEvents, 'DELETE FROM line_reply_events WHERE created_at<?'],
    [SQL.lineNotices, 'DELETE FROM line_notices WHERE created_at<?'],
  ]) {
    await env.DB.prepare(schema).run();
    await env.DB.prepare(sql).bind(before).run();
  }
}
