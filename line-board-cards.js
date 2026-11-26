// Flex cards for Badbot's table replies: pair-up schedules (regular round and
// Cup), the leaderboard and the latest Cup result. Pure: callers pass plain
// rows, so nothing here reads the database.
import { clubOf } from './clubs.js';
import { clubHeaderStyle } from './line-roster-card.js';
import { markSponsor } from './line-sponsor-mark.js';

const GOLD = '#B8860B',
  GREY = '#8A8F98',
  AMBER = '#B26A00',
  TRACK = '#ECEEF1';
// Keeps one bubble well under LINE's 30 KB limit.
const MAX_GAMES = 20;

const clean = value =>
  String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim();
const text = (value, props = {}) => ({ type: 'text', text: clean(value) || ' ', ...props });
const vbox = (contents, props = {}) => ({ type: 'box', layout: 'vertical', contents, ...props });
const hbox = (contents, props = {}) => ({ type: 'box', layout: 'horizontal', contents, ...props });
const separator = () => ({ type: 'separator', margin: 'md', color: TRACK });
export const goldHeader = (title, subtitle) =>
  vbox(
    [
      text(title, { weight: 'bold', size: 'lg', color: '#FFFFFF', wrap: true }),
      ...(subtitle ? [text(subtitle, { size: 'xs', color: '#FFFFFFD9', wrap: true })] : []),
    ],
    {
      background: {
        type: 'linearGradient',
        angle: '135deg',
        startColor: GOLD,
        endColor: '#E0B33A',
      },
      paddingAll: 'lg',
      spacing: 'xs',
    },
  );
const clubHeader = (club, title, subtitle) =>
  vbox(
    [
      text(title, { weight: 'bold', size: 'lg', color: '#FFFFFF', wrap: true }),
      ...(subtitle ? [text(subtitle, { size: 'xs', color: '#FFFFFFD9', wrap: true })] : []),
    ],
    { ...clubHeaderStyle(club), paddingAll: 'lg', spacing: 'xs' },
  );
const linkButton = (label, uri) =>
  vbox(
    [{ type: 'button', style: 'secondary', height: 'sm', action: { type: 'uri', label, uri } }],
    { paddingAll: 'lg', paddingTop: 'none' },
  );

// One game per line: "เกม n · A / B  vs  C / D". `rest` flags a back-to-back
// game in a Cup (the player rests first), shown on a warm background.
function game(g) {
  return hbox(
    [
      text(g.final ? '🔒 Final' : 'เกม ' + g.round, {
        size: 'xs',
        color: g.final ? GOLD : GREY,
        weight: g.final ? 'bold' : 'regular',
        flex: 0,
        gravity: 'center',
      }),
      text(g.left.map(clean).join(' / '), { size: 'sm', wrap: true, flex: 1 }),
      text('vs', { size: 'xxs', color: GREY, flex: 0, gravity: 'center' }),
      text(g.right.map(clean).join(' / '), { size: 'sm', wrap: true, flex: 1, align: 'end' }),
    ],
    {
      spacing: 'sm',
      paddingTop: 'sm',
      paddingBottom: 'sm',
      ...(g.rest || g.final ? { backgroundColor: '#FFF8E1' } : {}),
    },
  );
}

// games: [{ round, left: [names], right: [names], rest? }]
export function gamesBubble({ club, title, subtitle, games, url, buttonLabel }) {
  const shown = games.slice(0, MAX_GAMES);
  const body = shown.flatMap((g, i) => [...(i ? [separator()] : []), game(g)]);
  if (games.length > shown.length)
    body.push(
      text(`… อีก ${games.length - shown.length} เกม`, {
        size: 'xs',
        color: GREY,
        align: 'center',
        margin: 'md',
      }),
    );
  if (games.some(g => g.rest && !g.final))
    body.push(text('แถบเหลือง = เว้นพักก่อนเกมนี้', { size: 'xxs', color: AMBER, margin: 'md' }));
  return markSponsor(
    {
      type: 'bubble',
      size: 'mega',
      header: clubHeader(club, title, subtitle),
      body: vbox(body, { paddingAll: 'lg' }),
      ...(url ? { footer: linkButton(buttonLabel || 'ดูตารางทั้งหมดบนเว็บ', url) } : {}),
    },
    club,
  );
}

const MEDAL = ['🥇', '🥈', '🥉'];
// The three podium blocks stand at different heights, 1st tallest in the middle.
function podium(rows) {
  const block = (row, place) =>
    vbox(
      [
        text(MEDAL[place], { size: 'xxl', align: 'center' }),
        text(row.name, { size: 'sm', weight: 'bold', align: 'center', wrap: true }),
        text(`ชนะ ${row.w}/${row.played}`, { size: 'xxs', color: GREY, align: 'center' }),
      ],
      {
        flex: 1,
        height: ['118px', '104px', '96px'][place],
        backgroundColor: ['#FFF4CC', '#EEF0F3', '#F7E6DA'][place],
        cornerRadius: 'md',
        paddingAll: 'sm',
        spacing: 'xs',
      },
    );
  return hbox([block(rows[1], 1), block(rows[0], 0), block(rows[2], 2)].filter(Boolean), {
    spacing: 'sm',
    alignItems: 'flex-end',
  });
}

// rows: [{ position?, name, w, played }] already ranked best first.
export function leaderboardBubble({ club, rows, url }) {
  const top = rows.slice(0, 5);
  const podiumRows = top.length >= 3 ? top.slice(0, 3) : [];
  const rest = podiumRows.length ? top.slice(3) : top;
  const body = [
    ...(podiumRows.length ? [podium(podiumRows)] : []),
    ...rest.flatMap((row, i) => [
      ...(i || podiumRows.length ? [separator()] : []),
      hbox(
        [
          text(`${row.position ?? top.indexOf(row) + 1}. ${row.name}`, {
            size: 'sm',
            wrap: true,
            flex: 1,
          }),
          text(`ชนะ ${row.w}/${row.played}`, { size: 'xs', color: GREY, flex: 0, align: 'end' }),
        ],
        { paddingTop: 'sm', paddingBottom: 'sm' },
      ),
    ]),
    ...(top.length ? [] : [text('ยังไม่มีข้อมูลอันดับ', { size: 'sm', color: GREY })]),
  ];
  return markSponsor(
    {
      type: 'bubble',
      size: 'mega',
      header: goldHeader(
        '🏆 ' + clubOf(club).label + ' Leaderboard',
        'สะสมจาก ' + clubOf(club).cupName + ' ทุกครั้ง',
      ),
      body: vbox(body, { paddingAll: 'lg' }),
      ...(url ? { footer: linkButton('ดูอันดับทั้งหมด', url) } : {}),
    },
    club,
  );
}

// rows: [{ rank, name, w, played, pf, pa }] best first; rank ties share a number.
// `cupDate` (YYYY-MM-DD) pins the sponsor thank-you strip to that Cup day.
export function cupResultBubble({ club, title, date, cupDate, rows, url }) {
  const winners = rows.filter(r => r.rank === 1);
  const rest = rows.filter(r => r.rank !== 1);
  const body = [
    vbox(
      [
        text('🥇', { size: 'xxl', align: 'center' }),
        ...winners.flatMap(r => [
          text(r.name, { size: 'lg', weight: 'bold', align: 'center', wrap: true }),
          text(`ชนะ ${r.w}/${r.played} · แต้ม ${r.pf}–${r.pa}`, {
            size: 'xs',
            color: GREY,
            align: 'center',
          }),
        ]),
      ],
      { spacing: 'xs', paddingBottom: 'md' },
    ),
    ...rest.flatMap(r => [
      separator(),
      hbox(
        [
          text(`${r.rank}. ${r.name}`, { size: 'sm', wrap: true, flex: 1 }),
          text(`${r.w}/${r.played} · ${r.pf}–${r.pa}`, {
            size: 'xs',
            color: GREY,
            flex: 0,
            align: 'end',
          }),
        ],
        { paddingTop: 'sm', paddingBottom: 'sm' },
      ),
    ]),
  ];
  const bubble = {
    type: 'bubble',
    size: 'mega',
    header: goldHeader('🏆 ' + clean(title), date),
    body: vbox(body, { paddingAll: 'lg' }),
    ...(url ? { footer: linkButton('ดูอันดับ ' + clubOf(club).cupName, url) } : {}),
  };
  return cupDate ? markSponsor(bubble, club, cupDate) : bubble;
}

// ---- Team Cup ----
const teamLine = (label, names) =>
  hbox(
    [
      text(label, { size: 'sm', weight: 'bold', flex: 0 }),
      text(names.map(clean).join(' '), { size: 'sm', wrap: true, flex: 1, align: 'end' }),
    ],
    { spacing: 'md', paddingTop: 'sm', paddingBottom: 'sm' },
  );
// Teams are set, the leaders draft now. Never names the Final pairs (they are secret until
// the reveal, and would show who is top level).
export function teamCupReadyBubble({ club, teams, labels, matches, url }) {
  return markSponsor(
    {
      type: 'bubble',
      size: 'mega',
      header: clubHeader(
        club,
        '⚔️ TEAM ' + clubOf(club).cupName.toUpperCase() + ' · จัดทีมแล้ว',
        'ดราฟแบบปิด · ' + matches + ' match',
      ),
      body: vbox(
        [
          teamLine(labels[0], teams[0]),
          separator(),
          teamLine(labels[1], teams[1]),
          separator(),
          hbox(
            [
              text('🔒 Final', { size: 'sm', flex: 0 }),
              text('ล็อกแล้ว · เปิดพร้อมผลดราฟ 🤫', {
                size: 'xs',
                color: GREY,
                flex: 1,
                align: 'end',
                wrap: true,
              }),
            ],
            { paddingTop: 'sm' },
          ),
        ],
        { paddingAll: 'lg' },
      ),
      ...(url ? { footer: linkButton('เข้าหน้าดราฟ', url) } : {}),
    },
    club,
  );
}
// Result: champion team 🥇, other team 💩, wins (and the Final when it decided).
export function teamCupResultBubble({ club, title, date, cupDate, labels, teams, result, url }) {
  const w = result.winner;
  const bubble = {
    type: 'bubble',
    size: 'mega',
    header: goldHeader('🏆 ' + clean(title), date),
    body: vbox(
      [
        text('🏆 ' + labels[w] + ' แชมป์!', {
          size: 'lg',
          weight: 'bold',
          align: 'center',
          wrap: true,
        }),
        text(
          `ชนะ ${result.wins[w]}–${result.wins[1 - w]}${result.byFinal ? ' · ตัดสินด้วย Final' : ''} · แต้มรวม ${result.points[w]}–${result.points[1 - w]}`,
          { size: 'xs', color: GREY, align: 'center', wrap: true },
        ),
        separator(),
        teamLine('🥇', teams[w]),
        separator(),
        teamLine('💩', teams[1 - w]),
      ],
      { paddingAll: 'lg', spacing: 'xs' },
    ),
    ...(url ? { footer: linkButton('ดูอันดับ ' + clubOf(club).cupName, url) } : {}),
  };
  return cupDate ? markSponsor(bubble, club, cupDate) : bubble;
}
