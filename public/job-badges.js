// Job badge artwork (ported from docs/superpowers/mockups/2026-11-13-badge-mockup.html).
// Pure string building: safe to load in Node for tests. Ids and classes in the
// generated SVG get a "jb-" prefix so they cannot clash with the rest of the page.
(function (root) {
  const Rules = root.SenaJobRules;
  function hash(x, y) {
    let h = (x * 374761393 + y * 668265263) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }
  const P2 = (r, a) => `${(20 + r * Math.cos(a)).toFixed(2)} ${(20 + r * Math.sin(a)).toFixed(2)}`;
  const TWINKLE = (x, y, cls) =>
    `<path class="${cls}" transform="translate(${x} ${y})" d="M0 -3.4L.9 -.9L3.4 0L.9 .9L0 3.4L-.9 .9L-3.4 0L-.9 -.9Z" fill="#fff3a6" stroke="#6a35c8" stroke-width=".6"/>`;
  const INK = '#1b1b2f';
  const SKIRT =
    'M-2.6 2.6L-7 -8.5Q-5.25 -10.2 -3.5 -8.8Q-1.75 -10.4 0 -9Q1.75 -10.4 3.5 -8.8Q5.25 -10.2 7 -8.5L2.6 2.6Z';
  const CORK = 'M-3 3.5H3A3 3.3 0 0 1 -3 3.5Z';
  const tf = (cx, cy, ang, sc) => `translate(${cx} ${cy}) rotate(${ang}) scale(${sc})`;
  function shuttleV(cx, cy, ang, sc, band = '#e8413c', attrs = '') {
    return `<g transform="${tf(cx, cy, ang, sc)}" ${attrs}>
<path d="${SKIRT}" fill="#fff"/><path d="M1.1 2.6L3.5 -8.8Q5.25 -10.2 7 -8.5L2.6 2.6Z" fill="#cfd9ee"/>
<path d="M-1.2 2.6L-3.5 -8.8M1.2 2.6L3.5 -8.8M0 2.6V-9" stroke="#9aa6c0" stroke-width=".5"/>
<path d="${SKIRT}" fill="none" stroke="${INK}" stroke-width=".85" stroke-linejoin="round"/>
<rect x="-3" y="1.8" width="6" height="1.7" rx=".4" fill="${band}" stroke="${INK}" stroke-width=".7"/>
<path d="${CORK}" fill="#f6e4c0"/><path d="M1 3.6H3A3 3.3 0 0 1 .6 6.6Z" fill="#d9b480"/>
<path d="${CORK}" fill="none" stroke="${INK}" stroke-width=".85"/><ellipse cx="-1.2" cy="4.6" rx=".7" ry=".45" fill="#fff"/></g>`;
  }
  const disc40 = (bg, inner) =>
    `<g clip-path="url(#clipC)"><circle cx="20" cy="20" r="20" fill="${bg}"/>${inner}</g>`;
  const sticker = (rim = '#fff') =>
    `<circle cx="20" cy="20" r="18.9" fill="none" stroke="${rim}" stroke-width="1.8"/><circle cx="20" cy="20" r="19.6" fill="none" stroke="${INK}" stroke-width=".9"/>`;
  const FOCUS = (() => {
    let d = '';
    for (let i = 0; i < 30; i++) {
      const a = (i / 30) * 2 * Math.PI + (i % 3) * 0.05,
        r0 = 8.5 + ((i * 7) % 6),
        w = 0.05 + (i % 2) * 0.035;
      d += `M${P2(25, a - w)}L${P2(r0, a)}L${P2(25, a + w)}Z`;
    }
    return `<path d="${d}" fill="#fff" opacity=".85"/>`;
  })();
  const JOBS = {
    red: {
      th: 'สายตบ',
      color: '#d7263d',
      jobs: [
        ['Smasher', 'นักตบ'],
        ['Court Breaker', 'ผู้ทุบคอร์ท'],
        ['Floor Annihilator', 'ผู้ทำลายพื้นสนาม'],
      ],
    },
    green: {
      th: 'สายตัด',
      color: '#1f9d55',
      jobs: [
        ['Slicer', 'นักตัด'],
        ['Edge Dancer', 'นักร่ายคม'],
        ['Petrifier', 'ผู้สาปคู่แข่งเป็นหิน'],
      ],
    },
    yellow: {
      th: 'สายเลี้ยว',
      color: '#b58900',
      jobs: [
        ['Switcher', 'นักเปลี่ยนทาง'],
        ['Drifter', 'นักดริฟต์'],
        ['Turn Signal Ignorer', 'ผู้ไม่เคยเปิดไฟเลี้ยว'],
      ],
    },
    pink: {
      th: 'สายหยอด',
      color: '#e0559a',
      jobs: [
        ['Net Dropper', 'นักหยอดหน้าเน็ต'],
        ['Charmer', 'นักหว่านเสน่ห์'],
        ['Flirt Master', 'จอมเจ้าชู้หน้าเน็ต'],
      ],
    },
    blue: {
      th: 'สายสะสมไม้',
      color: '#2f6fd0',
      jobs: [
        ['Racket Switcher', 'นักเปลี่ยนไม้'],
        ['Racket Collector', 'นักสะสมไม้'],
        ['Weapon Dealer', 'พ่อค้าอาวุธ'],
      ],
    },
    teal: {
      th: 'สายป้องกัน',
      color: '#138d90',
      jobs: [
        ['Defender', 'นักรับ'],
        ['Great Wall', 'กำแพงเมืองจีน'],
        ['Perfect Parry', 'จอมปัดป้อง'],
      ],
    },
    snow: {
      th: 'สายหิมะ',
      color: '#4f86bd',
      exclusive: true,
      jobs: [
        ['Frost Walker', 'ผู้ย่างบนน้ำแข็ง'],
        ['Blizzard Lord', 'จอมพายุหิมะ'],
        ['Snow Sovereign', 'จักรพรรดิแห่งหิมะ'],
      ],
    },
    demon: {
      th: 'สายจอมยุทธมาร',
      color: '#4b1d73',
      exclusive: true,
      jobs: [
        ['Martial Trainee', 'จอมยุทธแบดฝึกหัด'],
        ['Heretic Blade', 'จอมยุทธนอกรีต'],
        ['Demon Sect Master', 'เจ้าสำนักมาร'],
      ],
    },
    gacha: {
      th: 'สายกาชา',
      color: '#8a3fd1',
      exclusive: true,
      jobs: [
        ['Gacha Roller', 'นักจุ่ม'],
        ['Salt Lord', 'เจ้าแห่งเกลือ'],
        ['SSR Pull', 'จุ่มได้ SSR'],
      ],
    },
    nemesis: {
      th: 'ของแสลง (Nemesis)',
      color: '#c2006a',
      exclusive: true,
      jobs: [
        ['Rival', 'คู่ปรับ'],
        ['Jinx', 'ตัวแพ้ทาง'],
        ['Nemesis', 'ของแสลงตัวจริง'],
      ],
    },
    care: {
      th: 'สาย Take Care',
      color: '#c8102e',
      exclusive: true,
      jobs: [
        ['Caretaker', 'ผู้ดูแล'],
        ['Court Medic', 'หน่วยพยาบาลข้างคอร์ท'],
        ['Life Guardian', 'ผู้คุ้มครองชีวิต'],
      ],
    },
    bug: {
      th: 'ตัวบัค (BUG)',
      color: '#5b3cff',
      exclusive: true,
      jobs: [
        ['Glitch', 'ตัวบัค'],
        ['Exploit', 'ช่องโหว่ระบบเดินได้'],
        ['Game Breaker', 'ตัวพังสมดุลเกม'],
      ],
    },
    pete: {
      th: 'Class One Pete',
      color: '#1f6fe0',
      exclusive: true,
      jobs: [
        ['Shato Shato Fruit', 'ผลไม้ต้องสาปลูกขนไก่'],
        ['Shuppatsu!', 'ออกเรือ!'],
        ['One Pete', 'เทพสายฟ้าแห่งคอร์ท'],
      ],
    },
    gojo: {
      th: 'อาจารย์ โกโจ ซาโตรุ',
      color: '#9333ea',
      exclusive: true,
      jobs: [
        ['Domain Expansion', 'กางอาณาเขต'],
        ['Six Eyes', 'ดวงตาริคุกัน'],
        ['Hollow Purple', 'มุราซากิ'],
      ],
    },
  };
  function swordV(cx, cy, ang, sc) {
    return `<g transform="${tf(cx, cy, ang, sc)}"><path d="M0 -12L1.3 -10.4V2H-1.3V-10.4Z" fill="url(#gBlade)" stroke="${INK}" stroke-width=".6" stroke-linejoin="round"/><path d="M0 -11V1.5" stroke="#fff" stroke-width=".35" opacity=".8"/><rect x="-3.6" y="2" width="7.2" height="1.3" rx=".5" fill="#ffcc33" stroke="${INK}" stroke-width=".6"/><rect x="-.8" y="3.3" width="1.6" height="3.8" fill="#7a4a24" stroke="${INK}" stroke-width=".5"/><circle cx="0" cy="7.9" r="1.1" fill="#ffcc33" stroke="${INK}" stroke-width=".5"/></g>`;
  }
  const COIN = (x, y, cls = '') =>
    `<g class="${cls}"><circle cx="${x}" cy="${y}" r="1.7" fill="#ffd84a" stroke="${INK}" stroke-width=".55"/><path d="M${x - 0.6} ${y - 0.7}h1.2" stroke="#fff6c2" stroke-width=".45"/></g>`;
  const RIM = ['#ffffff', '#ffffff', '#dfe6ea', '#ffd86b'];
  const HEART =
    'M20 30C8 22 8 12 14 11C17 10.5 19 12.5 20 14C21 12.5 23 10.5 26 11C32 12 32 22 20 30Z';
  const heartAt = (x, y, sc, fill, cls = '') =>
    `<path class="${cls}" transform="translate(${x} ${y}) scale(${sc}) translate(-20 -20)" d="${HEART}" fill="${fill}" stroke="${INK}" stroke-width="${0.8 / sc}"/>`;
  function racketV(cx, cy, ang, sc, frame = '#e8413c', grip = '#2a62d8') {
    const rx = 4.6,
      ry = 6,
      hy = -6;
    let st = '';
    for (let k = -4.8; k <= 4.8; k += 1.6) {
      const hw = rx * Math.sqrt(1 - (k / ry) ** 2) - 0.3;
      st += `M${(-hw).toFixed(2)} ${(hy + k).toFixed(2)}H${hw.toFixed(2)}`;
    }
    for (let k = -3.2; k <= 3.2; k += 1.6) {
      const hh = ry * Math.sqrt(1 - (k / rx) ** 2) - 0.3;
      st += `M${k.toFixed(2)} ${(hy - hh).toFixed(2)}V${(hy + hh).toFixed(2)}`;
    }
    return `<g transform="${tf(cx, cy, ang, sc)}"><rect x="-.6" y="-.3" width="1.2" height="9" fill="#cfd6d4" stroke="${INK}" stroke-width=".6"/><rect x="-1.4" y="8" width="2.8" height="6.5" rx=".9" fill="${grip}" stroke="${INK}" stroke-width=".8"/><path d="${st}" stroke="#f4f6f8" stroke-width=".45"/><ellipse cx="0" cy="${hy}" rx="${rx}" ry="${ry}" fill="none" stroke="${INK}" stroke-width="2.4"/><ellipse cx="0" cy="${hy}" rx="${rx}" ry="${ry}" fill="none" stroke="${frame}" stroke-width="1.3"/></g>`;
  }
  function crackPath(cx, cy, n, R, seed, squash = 0.55) {
    let d = '';
    for (let i = 0; i < n; i++) {
      let a = (i / n) * 2 * Math.PI + (hash(i, seed) - 0.5) * 0.5;
      d += `M${cx} ${cy}`;
      for (let k = 1; k <= 4; k++) {
        a += (hash(i * 7 + k, seed) - 0.5) * 0.7;
        const r = (R * k) / 4;
        d += `L${(cx + r * Math.cos(a)).toFixed(1)} ${(cy + r * Math.sin(a) * squash).toFixed(1)}`;
      }
    }
    return d;
  }
  const FLOOR = (fill, line) =>
    `<path d="M0 23H40V40H0Z" fill="${fill}"/><path d="M0 27.5H40M8 23L2 40M32 23L38 40M20 23V40" stroke="${line}" stroke-width=".7" opacity=".75"/>`;
  const ROCK = (x, y, c = '#6b2a1a') =>
    `<path transform="translate(${x} ${y})" d="M0 0l3 -1.2l1.2 2.4l-2.4 1.4Z" fill="${c}" stroke="${INK}" stroke-width=".5"/>`;
  const NET = `<rect x="0" y="27" width="40" height="13" fill="url(#netPat)"/><rect x="0" y="26" width="40" height="1.6" fill="#fff" stroke="${INK}" stroke-width=".5"/>`;
  const FIGURE = `<g fill="#9aa39d" stroke="${INK}" stroke-width=".8" stroke-linejoin="round"><circle cx="16" cy="13.5" r="3.2"/><path d="M13.5 17.5Q11.5 22 13 26L9.5 32H17.5L19 28H23L26 32H30L25.5 24.5Q22.5 21.5 20 17.5Z"/><path d="M18.5 19L23.5 24.5L22 26Z"/></g><path d="M14 20l2 2M22 29l1.5 -2M12 27l2 1" stroke="#5d6560" stroke-width=".6" fill="none"/>`;
  // Defense line (teal): brick wall for Great Wall, impact burst for both parries.
  const WALL = (() => {
    const top = 17;
    let mortar = '';
    for (let r = 0, y = top + 4.5; y < 40; r++, y += 4.5) {
      mortar += `M0 ${y}H40`;
      for (let x = r % 2 ? 3.5 : 0; x < 40; x += 7) mortar += `M${x} ${y}v4.5`;
    }
    for (let x = 3.5; x < 40; x += 7) mortar += `M${x} ${top}v4.5`;
    const edge = `M0 40V${top}H3V12.5H9V${top}H13V12.5H19V${top}H23V12.5H29V${top}H33V12.5H39V${top}H40`;
    return `<path d="${edge}V40Z" fill="url(#gBrick)"/><path d="${mortar}" stroke="#8a6638" stroke-width=".6" fill="none"/><path d="${edge}" stroke="${INK}" stroke-width=".9" fill="none" stroke-linejoin="round"/><path d="M0 ${top + 0.8}H40" stroke="#fff3d6" stroke-width=".6" opacity=".7"/>`;
  })();
  const BURST = (x, y, sc) =>
    `<path transform="translate(${x} ${y}) scale(${sc})" d="M0 -5L1.3 -1.6L4.6 -2.6L2.3 0L4.8 2.4L1.4 1.6L0 5L-1.4 1.6L-4.8 2.4L-2.3 0L-4.6 -2.6L-1.3 -1.6Z" fill="#fff36b" stroke="${INK}" stroke-width="${0.6 / sc}"/>`;
  // ---- Exclusive lines (snow, demon, gacha): ported from the badge ladder artifact. ----
  const RAINBOW = Array.from({ length: 12 }, (_, i) => {
    const p = (r, a) => `${(20 + r * Math.cos(a)).toFixed(2)} ${(20 + r * Math.sin(a)).toFixed(2)}`;
    const a0 = (i * Math.PI) / 6,
      a1 = ((i + 1) * Math.PI) / 6 + 0.02;
    return `<path d="M${p(20, a0)}A20 20 0 0 1 ${p(20, a1)}L${p(16.8, a1)}A16.8 16.8 0 0 0 ${p(16.8, a0)}Z" fill="hsl(${i * 30} 85% 60%)"/>`;
  }).join('');
  const ring = (r, stroke, w, extra = '') =>
    `<circle cx="20" cy="20" r="${r}" fill="none" stroke="${stroke}" stroke-width="${w}" ${extra}/>`;
  function hexagram(r, stroke, w, op = 1) {
    const tri = o =>
      [0, 1, 2]
        .map(i => P2(r, -Math.PI / 2 + o + (i * 2 * Math.PI) / 3).replace(' ', ','))
        .join(' ');
    return `<g fill="none" stroke="${stroke}" stroke-width="${w}" opacity="${op}"><polygon points="${tri(0)}"/><polygon points="${tri(Math.PI)}"/></g>`;
  }
  function runes(r, n, stroke, w = 0.6) {
    let d = '';
    for (let i = 0; i < n; i++) {
      const a = (i / n) * 2 * Math.PI,
        c = Math.cos(a),
        sn = Math.sin(a),
        x = 20 + r * c,
        y = 20 + r * sn;
      const tx = -sn * 0.75,
        ty = c * 0.75;
      const k = i % 4;
      if (k === 0) d += `M${P2(r - 1, a)}L${P2(r + 1, a)}`;
      else if (k === 1)
        d += `M${(x - tx).toFixed(2)} ${(y - ty).toFixed(2)}L${(x + tx).toFixed(2)} ${(y + ty).toFixed(2)}`;
      else if (k === 2)
        d += `M${P2(r - 0.7, a)}L${P2(r + 0.7, a)}M${P2(r + 0.7, a - 0.06)}L${P2(r + 0.7, a + 0.06)}`;
      else d += `M${x.toFixed(2)} ${y.toFixed(2)}l.01 0`;
    }
    return `<path d="${d}" stroke="${stroke}" stroke-width="${w}" fill="none" stroke-linecap="round"/>`;
  }
  const DARKFLAME = (() => {
    let d = '';
    const n = 12;
    for (let i = 0; i < n; i++) {
      const a0 = (i / n) * 2 * Math.PI,
        am = ((i + 0.5) / n) * 2 * Math.PI,
        a1 = ((i + 1) / n) * 2 * Math.PI;
      const tip = 21.3 + (i % 3 === 0 ? 1.8 : i % 3 === 1 ? 0.6 : 0);
      d += `M${P2(16, a0)}Q${P2(19.5, a0 + 0.05)} ${P2(tip, am + 0.2)}Q${P2(18.6, a1 - 0.05)} ${P2(16, a1)}Z`;
    }
    return `<path d="${d}" fill="url(#gFlameDark)" stroke="#c77dff" stroke-width=".55" filter="url(#glowV)"/>`;
  })();
  const GOLDRAYS = (() => {
    let d = '';
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * 2 * Math.PI,
        w = 0.09,
        R = i % 2 ? 21 : 23;
      d += `M${P2(15, a - w)}L${P2(R, a)}L${P2(15, a + w)}Z`;
    }
    return `<g class="spinring spinslow"><path d="${d}" fill="#ffd86b" opacity=".9"/></g>`;
  })();
  function featherAt(rx, ry, theta, len, fill, stroke) {
    const r = (theta * Math.PI) / 180,
      cx = rx - (len / 2) * Math.cos(r),
      cy = ry - (len / 2) * Math.sin(r);
    return `<ellipse cx="${cx.toFixed(2)}" cy="${cy.toFixed(2)}" rx="${len / 2}" ry="2.3" transform="rotate(${theta} ${cx.toFixed(2)} ${cy.toFixed(2)})" fill="${fill}" stroke="${stroke}" stroke-width=".8"/>`;
  }
  function flake(cx, cy, R, col, w) {
    let d = '';
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3 - Math.PI / 2;
      d += `M${cx} ${cy}L${(cx + R * Math.cos(a)).toFixed(2)} ${(cy + R * Math.sin(a)).toFixed(2)}`;
      for (const [k, L] of [
        [0.42, R * 0.34],
        [0.7, R * 0.24],
      ]) {
        const bx = cx + R * k * Math.cos(a),
          by = cy + R * k * Math.sin(a);
        for (const sd of [-1, 1]) {
          const b = a + sd * 0.8;
          d += `M${bx.toFixed(2)} ${by.toFixed(2)}L${(bx + L * Math.cos(b)).toFixed(2)} ${(by + L * Math.sin(b)).toFixed(2)}`;
        }
      }
    }
    return `<path d="${d}" stroke="${col}" stroke-width="${w}" stroke-linecap="round" fill="none"/>`;
  }
  const SNOWFALL = (n, cls = '', col = '#fff', edge = '#8cbde6') =>
    Array.from({ length: n }, (_, i) => {
      const x = (3 + hash(i, 11) * 34).toFixed(1),
        y = (4 + hash(i, 23) * 30).toFixed(1),
        r = (0.55 + hash(i, 37) * 0.6).toFixed(2);
      return `<circle class="sf ${cls}" style="animation-delay:-${(hash(i, 51) * 3).toFixed(2)}s" cx="${x}" cy="${y}" r="${r}" fill="${col}" stroke="${edge}" stroke-width=".3"/>`;
    }).join('');
  const SHINE = `<g transform="rotate(25 20 20)"><rect class="shine" x="-24" y="-8" width="9" height="56" fill="url(#gShine)"/></g>`;
  const PLATRIM = `<circle cx="20" cy="20" r="18.8" fill="none" stroke="url(#gPlat)" stroke-width="2.3"/><circle cx="20" cy="20" r="19.6" fill="none" stroke="#3f6890" stroke-width=".9"/><circle cx="20" cy="20" r="17.5" fill="none" stroke="#fff" stroke-width=".4" opacity=".9"/>`;
  const SHARDS = [0, 1, 2, 3, 4, 5]
    .map(i => {
      const a = (i * Math.PI) / 3 + 0.3,
        r = i % 2 ? 14.5 : 12.5;
      return `<path transform="translate(${(20 + r * Math.cos(a)).toFixed(2)} ${(20 + r * Math.sin(a)).toFixed(2)}) rotate(${Math.round((a * 180) / Math.PI) + 90})" d="M0 -2.8L1.1 0L0 2.8L-1.1 0Z" fill="#f2faff" stroke="#2f6aa3" stroke-width=".4"/>`;
    })
    .join('');
  const GUST = [0, 1, 2]
    .map(
      i =>
        `<path transform="rotate(${i * 120} 20 20)" d="M20 4.5A15.5 15.5 0 0 1 34.5 15" stroke="#fff" stroke-width="1.5" fill="none" stroke-linecap="round" opacity=".9"/><path transform="rotate(${i * 120 + 40} 20 20)" d="M20 8A12 12 0 0 1 30 13" stroke="#eaf6ff" stroke-width=".8" fill="none" stroke-linecap="round" opacity=".8"/>`,
    )
    .join('');
  const AURORA = Array.from({ length: 12 }, (_, i) => {
    const p = (r, a) => `${(20 + r * Math.cos(a)).toFixed(2)} ${(20 + r * Math.sin(a)).toFixed(2)}`;
    const a0 = (i * Math.PI) / 6,
      a1 = ((i + 1) * Math.PI) / 6 + 0.02,
      h = [185, 170, 200, 230, 260, 210][i % 6];
    return `<path d="M${p(19.5, a0)}A19.5 19.5 0 0 1 ${p(19.5, a1)}L${p(16.6, a1)}A16.6 16.6 0 0 0 ${p(16.6, a0)}Z" fill="hsl(${h} 80% 78%)"/>`;
  }).join('');
  const ICEWINGS = (() => {
    const f = (t, l) => featherAt(15.5, 18, t, l, 'url(#gIceWing)', '#3f6890');
    const w = `<g class="wl2">${f(46, 13)}${f(22, 12)}${f(-2, 10)}${f(-26, 7.5)}</g>`;
    return w + `<g transform="translate(40 0) scale(-1 1)">${w}</g>`;
  })();
  const HEXP = (cx, cy, r) =>
    Array.from({ length: 6 }, (_, i) => {
      const a = (i * Math.PI) / 3 - Math.PI / 2;
      return `${(cx + r * Math.cos(a)).toFixed(2)},${(cy + r * Math.sin(a)).toFixed(2)}`;
    }).join(' ');
  const SHINEV = `<g transform="rotate(25 20 20)"><rect class="shine" x="-24" y="-8" width="9" height="56" fill="url(#gShineV)"/></g>`;
  const DARKRIM = `<circle cx="20" cy="20" r="18.8" fill="none" stroke="url(#gObsid)" stroke-width="2.3"/><circle cx="20" cy="20" r="19.6" fill="none" stroke="#000" stroke-width=".9"/><circle cx="20" cy="20" r="17.5" fill="none" stroke="#b388ff" stroke-width=".4" opacity=".7"/>`;
  const BAMBOO = `<g class="sway"><g fill="#2e3a2c" stroke="#0a0d0a" stroke-width=".5"><rect x="4" y="2" width="2.4" height="38"/><rect x="8.6" y="8" width="1.8" height="32"/></g><path d="M4 10H6.4M4 19H6.4M4 28H6.4M8.6 15H10.4M8.6 25H10.4" stroke="#0a0d0a" stroke-width=".6"/><g fill="#3d4f39"><ellipse cx="9.5" cy="9" rx="3.4" ry=".9" transform="rotate(-30 9.5 9)"/><ellipse cx="2.5" cy="16" rx="3" ry=".8" transform="rotate(25 2.5 16)"/><ellipse cx="12" cy="20" rx="3" ry=".8" transform="rotate(-20 12 20)"/></g></g>`;
  const LEAVES = Array.from(
    { length: 5 },
    (_, i) =>
      `<ellipse class="sf" style="animation-delay:-${(i * 0.6).toFixed(1)}s" cx="${(12 + i * 5.5).toFixed(1)}" cy="${(6 + (i % 3) * 8).toFixed(1)}" rx="1.4" ry=".5" fill="#6b8a5a" transform="rotate(${i * 37} ${(12 + i * 5.5).toFixed(1)} ${(6 + (i % 3) * 8).toFixed(1)})"/>`,
  ).join('');
  const EMBERS = [
    [10, 30, ''],
    [30, 31, 'd1'],
    [15, 34, 'd2'],
    [26, 27, ''],
    [33, 22, 'd1'],
    [7, 22, 'd2'],
  ]
    .map(([x, y, c]) => `<circle class="rise ${c}" cx="${x}" cy="${y}" r=".9" fill="#d29bff"/>`)
    .join('');
  const PRAYS = (off, R, col, op) => {
    let d = '';
    for (let i = 0; i < 16; i++) {
      const a = ((i * 22.5 + off) * Math.PI) / 180,
        w = 0.11,
        r = i % 2 ? R * 0.8 : R;
      d += `M${P2(4, a - w)}L${P2(r, a)}L${P2(4, a + w)}Z`;
    }
    return `<path d="${d}" fill="${col}" opacity="${op}"/>`;
  };
  function demonRacket(cx, cy, sc) {
    let sp = '';
    for (const t of [-150, -120, -90, -60, -30, 150, 30]) {
      const a = (t * Math.PI) / 180,
        bx = 4.6 * Math.cos(a),
        by = -6 + 6 * Math.sin(a),
        nx = Math.cos(a),
        ny = Math.sin(a),
        px = -ny * 0.9,
        py = nx * 0.9;
      sp += `M${(bx + px).toFixed(2)} ${(by + py).toFixed(2)}L${(bx + nx * 2.6).toFixed(2)} ${(by + ny * 2.6).toFixed(2)}L${(bx - px).toFixed(2)} ${(by - py).toFixed(2)}Z`;
    }
    return `<g transform="${tf(cx, cy, 0, sc)}"><path d="${sp}" fill="#1a0a24" stroke="#c77dff" stroke-width=".5"/></g>${racketV(cx, cy, 0, sc, '#b14dff', '#1a0a24')}<g transform="${tf(cx, cy, 0, sc)}"><ellipse class="pulse" cx="0" cy="-6" rx="3.4" ry="4.8" fill="#c77dff" opacity=".5" filter="url(#glowV)"/><circle cx="0" cy="10.5" r="1.1" fill="#ff2a4d" filter="url(#glowR)"/></g>`;
  }
  // ---- Nemesis (exclusive): owner-supplied artwork in public/badges/nemesis-art-*.webp
  // (160px circles), with animated overlays drawn on top. ----
  const NEM_ART = lvl => `/badges/nemesis-art-${lvl}.webp`;
  const NSHINE = `<g clip-path="url(#clipC)"><g transform="rotate(25 20 20)"><rect class="nShine" x="-24" y="-8" width="8" height="56" fill="url(#gShineN)"/></g></g>`;
  // Wrapped in a group: the rise animation sets transform, which would wipe the heart's own scale.
  const NHEARTS = [
    [9, 31, ''],
    [31, 30, 'd1'],
    [27, 13, 'd2'],
    [12, 15, 'd1'],
  ]
    .map(([x, y, c]) => `<g class="rise ${c}">${heartAt(x, y, 0.16, '#ffd1e6')}</g>`)
    .join('');
  const PINKFLAME = (() => {
    let d = '';
    for (let i = 0; i < 14; i++) {
      const a0 = (i / 14) * 2 * Math.PI,
        am = ((i + 0.5) / 14) * 2 * Math.PI,
        a1 = ((i + 1) / 14) * 2 * Math.PI;
      const tip = 21.2 + (i % 3 === 0 ? 2 : i % 3 === 1 ? 0.8 : 0);
      d += `M${P2(17, a0)}Q${P2(19.8, a0 + 0.05)} ${P2(tip, am + 0.22)}Q${P2(19, a1 - 0.05)} ${P2(17, a1)}Z`;
    }
    return `<path d="${d}" fill="url(#gFlamePink)" stroke="#ffb3d6" stroke-width=".5" filter="url(#glowP)"/>`;
  })();
  // ---- Gojo Satoru (exclusive): anime artwork in public/badges/gojo-art-*.webp + animated overlays. ----
  const GOJO_ART = lvl => `/badges/gojo-art-${lvl}.webp`;
  const GJTWINKLE = (x, y, cls, fill, stroke) =>
    `<path class="${cls}" transform="translate(${x} ${y})" d="M0 -3.2L.85 -.85L3.2 0L.85 .85L0 3.2L-.85 .85L-3.2 0L-.85 -.85Z" fill="${fill}" stroke="${stroke}" stroke-width=".5"/>`;
  const PURPLE_FLAME = (() => {
    let d = '';
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      const rOut = i % 2 === 0 ? 23.6 : 21.8;
      const w = 0.19;
      d += `M${P2(17.2, a - w)}Q${P2(21.2, a - w * 0.35)} ${P2(rOut, a)}Q${P2(21.2, a + w * 0.35)} ${P2(17.2, a + w)}Z`;
    }
    return `<path d="${d}" fill="url(#gFlamePurple)" opacity=".92" filter="url(#glowPurp)"/>`;
  })();
  const GOJO_RAYS = (() => {
    let d = '';
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      d += `M20 20L${P2(23.5, a - 0.08)}L${P2(23.5, a + 0.08)}Z`;
    }
    return `<path d="${d}" fill="#c084fc" opacity=".32"/>`;
  })();
  // ---- Take Care (exclusive): first aid, court medic, life guardian. ----
  const BOLT = (x, y, sc, cls) =>
    `<path class="${cls}" transform="translate(${x} ${y}) scale(${sc})" d="M5 0L-2 13H3L-5 28L9 9H3L9 0Z" fill="#fff36b" stroke="#fff" stroke-width=".6" filter="url(#glowG)"/>`;
  const ECG = 'M3 23H11L13 18L16 28L19.5 11L23 26L25 23H37';
  const PLUS = (x, y, s, c) =>
    `<path transform="translate(${x} ${y}) scale(${s})" d="M-1 -3H1V-1H3V1H1V3H-1V1H-3V-1H-1Z" fill="${c}" stroke="#7a0610" stroke-width="${0.35 / s}"/>`;
  const CSHIELD = 'M20 12L29.5 15.2V21.5Q29.5 29 20 34Q10.5 29 10.5 21.5V15.2Z';
  const ROSERIM = `<circle cx="20" cy="20" r="18.7" fill="none" stroke="url(#gRose)" stroke-width="2.4"/><circle cx="20" cy="20" r="19.6" fill="none" stroke="#3a0208" stroke-width=".9"/><circle cx="20" cy="20" r="17.3" fill="none" stroke="#ffd9a8" stroke-width=".4" opacity=".85"/>`;
  const GOLDGRID = `<g stroke="#ffcf8a" stroke-width=".25" opacity=".22">${[8, 13, 18, 23, 28, 33].map(v => `<path d="M0 ${v}H40M${v} 0V40"/>`).join('')}</g>`;
  const CROSSEMB = (cx, cy, s) =>
    `<g transform="translate(${cx} ${cy}) scale(${s})"><path d="M-2.2 -6.6H2.2V-2.2H6.6V2.2H2.2V6.6H-2.2V2.2H-6.6V-2.2H-2.2Z" fill="url(#gCrossW)" stroke="url(#gRose)" stroke-width="1.1" stroke-linejoin="round"/><path d="M-2.2 -6.6H2.2V-2.2H6.6" stroke="#fff" stroke-width=".5" fill="none" opacity=".9"/></g>`;
  const GSPARK = [
    [9, 31, ''],
    [31, 30, 'd1'],
    [29, 11, 'd2'],
    [10, 13, 'd1'],
    [20, 34, 'd2'],
  ]
    .map(([x, y, c]) => `<g class="rise ${c}">${PLUS(x, y, 0.42, '#ffd9a8')}</g>`)
    .join('');
  const ROYALWINGS = (() => {
    const f = (t, l) => featherAt(14.5, 20, t, l, 'url(#gRose)', '#5a2a00');
    const w = `<g class="wl2">${f(46, 13.5)}${f(22, 12.5)}${f(-2, 10.5)}${f(-26, 8)}</g>`;
    return w + `<g transform="translate(40 0) scale(-1 1)">${w}</g>`;
  })();
  // ---- bug line (exclusive): glitch / exploit / game breaker ----
  const RGB = inner =>
    `<g class="gJit"><g transform="translate(-1 0)" filter="url(#tintC)" opacity=".8">${inner}</g><g transform="translate(1 0)" filter="url(#tintM)" opacity=".8">${inner}</g>${inner}</g>`;
  const SCAN = `<g stroke="#fff" stroke-width=".25" opacity=".07">${Array.from({ length: 20 }, (_, i) => `<path d="M0 ${i * 2 + 1}H40"/>`).join('')}</g>`;
  const SLICES = `<rect class="gSl" x="0" y="11" width="40" height="2.2" fill="#00e5ff" opacity=".8"/><rect class="gSl" x="6" y="25" width="30" height="1.4" fill="#ff2bd6" style="animation-delay:.2s"/><rect class="gSl" x="0" y="18" width="22" height="1" fill="#fff" style="animation-delay:.5s"/>`;
  const BITS = (n, col) =>
    Array.from(
      { length: n },
      (_, i) =>
        `<text class="sf" style="animation-delay:-${(hash(i, 71) * 3).toFixed(2)}s" x="${(3 + hash(i, 13) * 33).toFixed(1)}" y="${(5 + hash(i, 29) * 28).toFixed(1)}" font-size="3.4" font-family="ui-monospace,monospace" font-weight="700" fill="${col}" opacity=".75">${hash(i, 41) > 0.5 ? 1 : 0}</text>`,
    ).join('');
  const HOLORIM = `<circle cx="20" cy="20" r="18.7" fill="none" stroke="url(#gHolo)" stroke-width="2.3"/><circle cx="20" cy="20" r="19.6" fill="none" stroke="#000" stroke-width=".9"/>`;
  const FRAGS = Array.from({ length: 8 }, (_, i) => {
    const a = (i * Math.PI) / 4 + 0.2,
      r = i % 2 ? 16 : 13.5,
      s = i % 3 ? 1.6 : 2.2;
    return `<rect x="${(20 + r * Math.cos(a) - s / 2).toFixed(2)}" y="${(20 + r * Math.sin(a) - s / 2).toFixed(2)}" width="${s}" height="${s}" fill="${i % 2 ? '#00e5ff' : '#ff2bd6'}" opacity=".9"/>`;
  }).join('');
  // ---- class one pete (exclusive): fruit / set sail / thunder god ----
  const SPARK2 = (x, y, s, cls) =>
    `<path class="${cls}" transform="translate(${x} ${y}) scale(${s})" d="M0 -3L1 -.6L3 -1.2L1.2 .6L2 3L0 1.2L-2 3L-1.2 .6L-3 -1.2L-1 -.6Z" fill="#ffe680" stroke="#2a7bff" stroke-width="${0.4 / s}"/>`;
  const VOLTRIM = `<circle cx="20" cy="20" r="18.7" fill="none" stroke="url(#gVolt)" stroke-width="2.3"/><circle cx="20" cy="20" r="19.6" fill="none" stroke="#020617" stroke-width=".9"/>`;
  const WAVES = (y, col, op) =>
    `<g class="wave"><path d="M-8 ${y}${Array.from({ length: 7 }, (_, i) => `q2 -1.4 4 0t4 0`).join('')}V40H-8Z" fill="${col}" opacity="${op}"/></g>`;
  const ORBIT6 = Array.from({ length: 6 }, (_, i) => {
    const a = (i * Math.PI) / 3;
    return shuttleV(
      +(20 + 14.2 * Math.cos(a)).toFixed(2),
      +(20 + 14.2 * Math.sin(a)).toFixed(2),
      Math.round((a * 180) / Math.PI) + 90,
      0.32,
      '#ffd23f',
    );
  }).join('');
  const ARCS = Array.from({ length: 6 }, (_, i) => {
    const a0 = (i * Math.PI) / 3,
      a1 = ((i + 1) * Math.PI) / 3,
      am = (a0 + a1) / 2;
    return `M${P2(14.2, a0)}L${P2(12.4, am - 0.15)}L${P2(15.6, am + 0.1)}L${P2(14.2, a1)}`;
  }).join('');
  function jobSvg(line, lvl) {
    if (!lvl)
      return (
        disc40('url(#gNovice)', '') + racketV(20, 22, 20, 0.95, '#6f7769', '#c9b38a') + sticker()
      );
    const rim = RIM[lvl];
    switch (line + lvl) {
      case 'red1':
        return (
          disc40('url(#gSmash)', FOCUS) +
          shuttleV(12.5, 27, 45, 0.6) +
          racketV(24, 20, 35, 0.9) +
          sticker(rim)
        );
      case 'red2':
        return (
          disc40(
            'url(#gRed2)',
            FLOOR('#7a1020', '#ffd6dc') +
              `<path d="${crackPath(21, 31, 8, 13, 3)}" stroke="${INK}" stroke-width=".8" fill="none"/>${ROCK(9, 28)}${ROCK(30, 27)}`,
          ) +
          racketV(13, 16, -30, 0.75) +
          shuttleV(21, 27.5, 12, 0.6) +
          sticker(rim)
        );
      case 'red3':
        return (
          disc40(
            'url(#gRed3)',
            `<g class="pulse"><path d="${crackPath(20, 25, 11, 26, 5, 0.7)}" stroke="#ff9a2a" stroke-width="2" fill="none" filter="url(#glowR)"/></g><path d="${crackPath(20, 25, 11, 26, 5, 0.7)}" stroke="#1a0303" stroke-width=".8" fill="none"/><ellipse cx="20" cy="25.5" rx="6.5" ry="3" fill="#1a0303" stroke="#ff8a1f" stroke-width=".8"/><g class="bob">${ROCK(7, 11)}${ROCK(31, 9)}${ROCK(33, 18, '#8a3a20')}${ROCK(5, 19, '#8a3a20')}</g>`,
          ) +
          shuttleV(20, 21.5, 10, 0.72) +
          sticker(rim)
        );
      case 'green1':
        return (
          disc40(
            'url(#gGreen1)',
            `<path d="M5 31Q17 10 35 5Q20 14 8 33Z" fill="#fff" opacity=".9"/>`,
          ) +
          racketV(21, 22, -25, 0.9, '#1f9d55') +
          sticker(rim)
        );
      case 'green2':
        return (
          disc40(
            'url(#gGreen2)',
            `<path d="M5 31Q17 10 35 5Q20 14 8 33Z" fill="#fff" opacity=".9"/><path d="M35 31Q23 10 5 5Q20 14 32 33Z" fill="#c9f5d9" opacity=".85"/>`,
          ) +
          racketV(20, 22, 0, 0.9, '#c9f5d9', '#0f5132') +
          TWINKLE(29, 9, '') +
          sticker(rim)
        );
      case 'green3':
        return (
          disc40(
            'url(#gGreen3)',
            `${FIGURE}${racketV(31, 33, 70, 0.4, '#6f7769', '#555')}<path class="pulse" d="M35 3L38.5 6.5L5.5 38L2 34.5Z" fill="#fff" filter="url(#glow)"/><path d="M35 3L38.5 6.5L5.5 38L2 34.5Z" fill="#eafff2"/><g class="bob">${ROCK(26, 12, '#9aa39d')}${ROCK(9, 9, '#9aa39d')}</g>`,
          ) + sticker(rim)
        );
      case 'yellow1':
        return (
          disc40(
            'url(#gYellow1)',
            `<path d="M9 31V18Q9 11.5 15.5 11.5H23V7.5L31.5 14L23 20.5V16.5H16Q14 16.5 14 18.5V31Z" fill="#fff" stroke="${INK}" stroke-width=".9" stroke-linejoin="round"/>`,
          ) +
          shuttleV(26, 28, -90, 0.45) +
          sticker(rim)
        );
      case 'yellow2':
        return (
          disc40(
            'url(#gYellow2)',
            `<g stroke="#3a3a3a" stroke-width="2.2" fill="none" stroke-dasharray="2.2 1"><path d="M3 33Q13 30 17 22Q21 14 33 12"/><path d="M6 36Q16 33 20 25Q24 17 35 15.5"/></g><g fill="#f4f4f4" stroke="${INK}" stroke-width=".5"><circle cx="7" cy="30" r="2.4"/><circle cx="10.5" cy="33.5" r="2"/><circle cx="4.5" cy="34" r="1.6"/></g>`,
          ) +
          shuttleV(31, 12.5, 70, 0.6) +
          sticker(rim)
        );
      case 'yellow3':
        return (
          disc40(
            'url(#gYellow3)',
            `<rect x="4.5" y="11" width="31" height="16" rx="5" fill="#2b2b33" stroke="${INK}" stroke-width=".9"/><path class="blink" d="M7.5 19L14 13.5V16.8H17.5V21.2H14V24.5Z" fill="#ffb300" filter="url(#glowG)"/><path class="blink" d="M32.5 19L26 13.5V16.8H22.5V21.2H26V24.5Z" fill="#ffb300" filter="url(#glowG)"/><rect x="18.8" y="14" width="2.4" height="10" rx=".8" fill="#e8413c"/><g fill="#fff" opacity=".9"><rect x="4" y="32" width="9" height=".8" rx=".4"/><rect x="7" y="35" width="7" height=".8" rx=".4"/></g>`,
          ) +
          shuttleV(23, 33.5, -90, 0.42) +
          sticker(rim)
        );
      case 'blue1':
        return (
          disc40(
            'url(#gBlue1)',
            `<g stroke="#fff" stroke-width="1.5" fill="none" stroke-linecap="round"><path d="M7 13A14 14 0 0 1 30 7.5"/><path d="M33 27A14 14 0 0 1 10 32.5"/></g><path d="M29 4.5L33.5 8.5L28 10Z" fill="#fff"/><path d="M11 35.5L6.5 31.5L12 30Z" fill="#fff"/>`,
          ) +
          racketV(15, 22, -22, 0.78) +
          racketV(25.5, 22, 22, 0.78, '#ffcc33', '#1f9d55') +
          sticker(rim)
        );
      case 'blue2':
        return (
          disc40(
            'url(#gBlue2)',
            `<rect x="5" y="8" width="30" height="2.4" rx="1" fill="#a0683a" stroke="${INK}" stroke-width=".6"/><g fill="#d9b06b" stroke="${INK}" stroke-width=".4"><circle cx="12" cy="9.2" r=".7"/><circle cx="20" cy="9.2" r=".7"/><circle cx="28" cy="9.2" r=".7"/></g>`,
          ) +
          racketV(12, 24, 0, 0.66, '#e8413c', '#2a62d8') +
          racketV(20, 24, 0, 0.66, '#ffcc33', '#1f9d55') +
          racketV(28, 24, 0, 0.66, '#c9a0ff', '#333') +
          TWINKLE(33, 15, '') +
          sticker(rim)
        );
      case 'blue3':
        return (
          disc40(
            'url(#gBlue3)',
            `${swordV(9.5, 20, 152, 0.85)}${swordV(30.5, 20, 208, 0.85)}${swordV(14.5, 17.5, 170, 0.9)}${swordV(25.5, 17.5, 190, 0.9)}${racketV(20, 22, 2, 0.62, '#ffcc33', '#e8413c')}<path d="M0 40V33Q6 27.5 13 28.5Q20 26.5 27 28.5Q34 27.5 40 33V40Z" fill="#2c3350" stroke="${INK}" stroke-width=".7"/>${swordV(13, 33.5, 82, 0.7)}${swordV(27, 34, -78, 0.7)}${COIN(7, 34)}${COIN(33.5, 35)}${COIN(20, 35.5)}${COIN(24.5, 31.5)}<g class="tw">${TWINKLE(9.5, 13, '')}</g><g class="tw tw2">${TWINKLE(31, 12.5, '')}</g>`,
          ) + sticker(rim)
        );
      case 'pink1':
        return (
          disc40(
            'url(#gPink1)',
            `${NET}<path d="M5 11Q15 3 20 18" stroke="#fff" stroke-width=".9" stroke-dasharray="1 1.4" fill="none"/>`,
          ) +
          shuttleV(22, 19.5, 15, 0.6) +
          sticker(rim)
        );
      case 'pink2':
        return (
          disc40('url(#gPink2)', `${NET}${heartAt(20, 17, 0.85, '#ff3d7f')}`) +
          shuttleV(20, 19, 0, 0.55) +
          TWINKLE(8, 8, '') +
          TWINKLE(32, 11, '') +
          sticker(rim)
        );
      case 'teal1':
        return (
          disc40(
            'url(#gDef1)',
            `<path d="M3 33H37" stroke="#fff" stroke-width="1" opacity=".75"/><path d="M15 25Q15 12 25 13" stroke="#fff" stroke-width="1.3" stroke-dasharray="1.6 1.4" fill="none" stroke-linecap="round"/><path d="M12.5 23.5l-2 -1.6M14 21.6l-1.4 -2.2M16.8 22.4l.6 -2.4" stroke="#fff" stroke-width="1" stroke-linecap="round"/>`,
          ) +
          racketV(12, 31, 50, 0.8, '#138d90', '#0b4f52') +
          shuttleV(27.5, 12.5, -135, 0.6) +
          sticker(rim)
        );
      case 'teal2':
        return (
          disc40(
            'url(#gDef2)',
            `${WALL}<path d="M23 9Q27 4 32 5" stroke="#fff" stroke-width="1" stroke-dasharray="1.4 1.2" fill="none" stroke-linecap="round"/>${BURST(19.5, 12.5, 0.75)}`,
          ) +
          racketV(20, 31, 0, 0.6, '#c9fff6', '#0b4f52') +
          shuttleV(32.5, 6.5, -120, 0.48) +
          sticker(rim)
        );
      // Loops every 1.8s: smash comes in, racket swings, flash + shockwave, shuttle flies back.
      case 'teal3':
        return (
          disc40(
            'url(#gDef3)',
            `<g class="pStreak"><g stroke="#ff5a5a" stroke-width="1.3" stroke-linecap="round" fill="none"><path d="M36 3L27 13"/><path d="M39 8.5L29.5 16.5"/><path d="M31 1L25 9.5"/></g><g stroke="#fff" stroke-width=".5" stroke-linecap="round"><path d="M36 3L27 13M39 8.5L29.5 16.5"/></g></g><path class="pTrail" d="M21 19Q14 18 11 12" stroke="#fff" stroke-width="1.2" stroke-dasharray="1.6 1.3" fill="none" stroke-linecap="round"/><g class="pWave"><ellipse cx="22.5" cy="19.5" rx="9" ry="6" fill="none" stroke="#ffe27a" stroke-width="1.6" filter="url(#glowG)" transform="rotate(-35 22.5 19.5)"/><ellipse cx="22.5" cy="19.5" rx="13" ry="8.5" fill="none" stroke="#fff" stroke-width=".7" opacity=".7" transform="rotate(-35 22.5 19.5)"/></g>`,
          ) +
          `<g class="pSwing">${racketV(16.5, 31, 38, 0.85, '#ffd86b', '#0b4f52')}</g><g class="pIn">${shuttleV(22.5, 19.5, 45, 0.55)}</g><g class="pFlash"><g filter="url(#glowG)">${BURST(22.5, 19.5, 1.25)}</g></g><g class="pOut">${shuttleV(9.5, 10, 135, 0.55)}</g>` +
          TWINKLE(31, 28, 'tw') +
          TWINKLE(6, 24, 'tw tw2') +
          sticker(rim)
        );
      case 'snow1':
        return (
          disc40(
            'url(#gSnow1)',
            `<g class="spinring spinslow">${flake(20, 20, 16, '#9ccbf0', 2.2)}${flake(20, 20, 16, '#ffffff', 0.8)}</g>${SNOWFALL(9)}`,
          ) +
          shuttleV(20, 21, 0, 0.82, '#5aa6e0') +
          `<g clip-path="url(#clipC)">${SHINE}</g>` +
          PLATRIM
        );
      case 'snow2':
        return (
          disc40(
            'url(#gSnow2)',
            `<g class="spinring">${GUST}</g><g class="spinrev">${SHARDS}</g>${flake(20, 20, 9, '#ffffff', 1.1)}${SNOWFALL(12, 'fast')}`,
          ) +
          shuttleV(20, 21, -20, 0.72, '#2f6aa3', 'filter="url(#glowC)"') +
          `<g clip-path="url(#clipC)">${SHINE}</g>` +
          PLATRIM
        );
      case 'snow3':
        return (
          disc40(
            'url(#gSnow3)',
            `<g class="spinring spinmid">${AURORA}</g>${SNOWFALL(10, '', '#fff', '#9fc4e6')}`,
          ) +
          ICEWINGS +
          `<g class="pulse"><polygon points="${HEXP(20, 22, 10)}" fill="#bfe4ff" filter="url(#glowC)"/></g><polygon points="${HEXP(20, 22, 8.6)}" fill="url(#gIce)" stroke="#3f6890" stroke-width=".9"/><g stroke="#ffffff" stroke-width=".5" opacity=".85"><path d="M20 13.4V30.6M12.6 17.7L27.4 26.3M27.4 17.7L12.6 26.3"/></g>${shuttleV(20, 22.5, 0, 0.5, '#5aa6e0')}<g class="bob"><path d="M12.5 9.5L13.3 5L15.6 7.6L17.6 2.4L20 6.6L22.4 2.4L24.4 7.6L26.7 5L27.5 9.5Z" fill="url(#gIce)" stroke="#3f6890" stroke-width=".8" stroke-linejoin="round"/><circle cx="20" cy="8" r="1" fill="#4fd8ff" stroke="#2f6aa3" stroke-width=".35"/><circle cx="15.6" cy="8.4" r=".65" fill="#b9a4ff"/><circle cx="24.4" cy="8.4" r=".65" fill="#b9a4ff"/></g>` +
          `<g clip-path="url(#clipC)">${SHINE}</g>` +
          PLATRIM +
          `<path class="tw" transform="translate(33 33)" d="M0 -3.4L.9 -.9L3.4 0L.9 .9L0 3.4L-.9 .9L-3.4 0L-.9 -.9Z" fill="#fff" stroke="#3f6890" stroke-width=".5"/><path class="tw tw2" transform="translate(6 31)" d="M0 -2.8L.75 -.75L2.8 0L.75 .75L0 2.8L-.75 .75L-2.8 0L-.75 -.75Z" fill="#fff" stroke="#3f6890" stroke-width=".5"/>`
        );
      case 'demon1':
        return (
          disc40(
            'url(#gDark1)',
            `<g class="spinring spinslow"><circle cx="20" cy="20" r="14" fill="none" stroke="#e6dcef" stroke-width="1.6" stroke-dasharray="66 22" stroke-linecap="round" opacity=".35"/></g>${BAMBOO}${LEAVES}<path d="M0 35Q20 31 40 35V40H0Z" fill="#05040a" opacity=".7"/>`,
          ) +
          racketV(22, 22, 8, 0.9, '#a08a6a', '#5a3a2a') +
          `<g transform="${tf(22, 22, 8, 0.9)}"><path d="M-1.7 10L1.7 10.6M-1.7 11.3L1.7 11.9M-1.7 12.6L1.7 13.2" stroke="#e0102e" stroke-width=".75"/></g><g stroke="#e0102e" stroke-width=".9" fill="none" stroke-linecap="round"><g class="fa"><path d="M22.1 32.3Q26 33 28 36T32 38.5"/><path d="M22.1 32.3Q25 35 25.3 38.6"/></g><g class="fb"><path d="M22.1 32.3Q26.5 31.6 29 34.4T33.6 35.6"/><path d="M22.1 32.3Q24 35.6 23.6 39"/></g></g><circle cx="22.1" cy="32.3" r=".9" fill="#ff2a4d" stroke="#5a0010" stroke-width=".3"/>` +
          `<g clip-path="url(#clipC)">${SHINEV}</g>` +
          DARKRIM
        );
      case 'demon2':
        return (
          disc40(
            'url(#gDark2)',
            `<g class="spinring spinslow">${PRAYS(0, 22, '#b14dff', 0.6)}</g><g class="spinrev">${PRAYS(11.25, 17, '#e3c4ff', 0.45)}</g><circle class="pulse" cx="20" cy="19.5" r="9.5" fill="#c77dff" filter="url(#glowV)" opacity=".6"/><g fill="#1a0f22" opacity=".9"><ellipse cx="9" cy="38" rx="12" ry="3.5"/><ellipse cx="32" cy="39" rx="11" ry="3"/></g>`,
          ) +
          racketV(20, 25, 0, 0.95, '#7b2cbf', '#1a0a24') +
          `<g class="pulse"><ellipse cx="20" cy="19.3" rx="3.4" ry="4.6" fill="#e9d6ff" opacity=".55" filter="url(#glowV)"/></g>` +
          `<g clip-path="url(#clipC)">${SHINEV}</g>` +
          DARKRIM
        );
      case 'demon3':
        return (
          `<g class="flick">${DARKFLAME}</g>` +
          disc40(
            'url(#gDark3)',
            `<text x="20" y="21" text-anchor="middle" dominant-baseline="central" font-size="27" fill="#7b2cbf" opacity=".28" font-family="'Noto Serif CJK JP','Yu Mincho',serif">魔</text><g class="spinrev">${hexagram(15, '#ff2a6a', 0.55, 0.7)}${ring(15, '#ff2a6a', 0.4)}</g><g class="spinring spinslow">${runes(17, 30, '#b14dff', 0.6)}</g>${EMBERS}`,
          ) +
          demonRacket(20, 25.5, 1.0) +
          `<g clip-path="url(#clipC)">${SHINEV}</g>` +
          DARKRIM
        );
      case 'gacha1':
        return (
          disc40(
            'url(#gGacha1)',
            `<circle cx="20" cy="13.5" r="9" fill="#eaf6ff" stroke="${INK}" stroke-width=".9"/><g stroke="${INK}" stroke-width=".5"><circle cx="14.5" cy="16" r="2.2" fill="#ff6b9a"/><circle cx="25.5" cy="16.5" r="2.2" fill="#4fb3ff"/><circle cx="20" cy="19" r="2.2" fill="#ffcc33"/><circle cx="25" cy="10.5" r="1.9" fill="#7ad97a"/></g>${shuttleV(18.5, 12, -20, 0.42)}<path d="M14 8.5Q16 6 19 5.6" stroke="#fff" stroke-width="1.1" fill="none" stroke-linecap="round"/><rect x="11" y="21.5" width="18" height="13" rx="2" fill="#e8413c" stroke="${INK}" stroke-width=".9"/><circle cx="20" cy="26.5" r="2.6" fill="#fff" stroke="${INK}" stroke-width=".7"/><path d="M18.2 26.5h3.6" stroke="${INK}" stroke-width=".8"/><rect x="16.5" y="30.5" width="7" height="2.5" rx="1" fill="#2b2b33"/><g class="bob"><path d="M28 31.5a3.4 3.4 0 0 1 6.8 0Z" fill="#ffcc33" stroke="${INK}" stroke-width=".7"/><path d="M28 31.5a3.4 3.4 0 0 0 6.8 0Z" fill="#fff" stroke="${INK}" stroke-width=".7"/><text x="31.4" y="31.6" text-anchor="middle" dominant-baseline="central" font-size="4.4" fill="${INK}">?</text></g>`,
          ) + sticker(rim)
        );
      case 'gacha2':
        return (
          disc40(
            'url(#gGacha2)',
            `<path d="M8 10.5a3 3 0 0 1 4.5 -2.5a4 4 0 0 1 7.5 .8a3 3 0 0 1 .6 5.2H9a2.6 2.6 0 0 1 -1 -3.5Z" fill="#5d6577" stroke="${INK}" stroke-width=".6"/><path d="M24 9a2.5 2.5 0 0 1 4 -1.5a3.4 3.4 0 0 1 6 1a2.5 2.5 0 0 1 0 4.5H25a2.2 2.2 0 0 1 -1 -4Z" fill="#6b7385" stroke="${INK}" stroke-width=".6"/><path d="M11 16l-1 2.4M15 16l-1 2.4M19 16l-1 2.4M27 15l-1 2.4M31 15l-1 2.4" stroke="#bfe3ff" stroke-width=".8" stroke-linecap="round"/><path d="M3 40Q7 31 13 32Q20 27 27 32Q33 30 37 40Z" fill="#f4f6f8" stroke="${INK}" stroke-width=".7"/><g fill="#fff" stroke="#9aa4b2" stroke-width=".35"><rect x="9" y="34" width="1.6" height="1.6"/><rect x="15" y="31.5" width="1.6" height="1.6" transform="rotate(20 15.8 32.3)"/><rect x="25" y="33" width="1.6" height="1.6" transform="rotate(-15 25.8 33.8)"/><rect x="30" y="35.5" width="1.6" height="1.6"/></g><g transform="rotate(-10 20 24)"><rect x="14.5" y="16" width="11" height="15" rx="1.5" fill="#c7ccd4" stroke="${INK}" stroke-width=".8"/><rect x="16" y="17.5" width="8" height="12" rx="1" fill="none" stroke="#8d95a3" stroke-width=".5"/><text x="20" y="23.8" text-anchor="middle" dominant-baseline="central" font-size="8" fill="#5b6270">N</text></g>`,
          ) + sticker(rim)
        );
      case 'gacha3':
        return (
          disc40(
            'url(#gGacha3)',
            `<g class="spinring">${RAINBOW}</g>${GOLDRAYS.replace('#ffd86b', '#ffffff')}<rect class="pulse" x="10.5" y="7" width="19" height="26" rx="3" fill="#fff36b" filter="url(#glowG)"/><rect x="12.5" y="9" width="15" height="22" rx="2" fill="url(#gGold)" stroke="${INK}" stroke-width=".9"/><rect x="14" y="10.5" width="12" height="19" rx="1.3" fill="#fff8d6" stroke="#c98a12" stroke-width=".5"/>${shuttleV(20, 17, 0, 0.5, '#ff3d7f')}<text x="20" y="26" text-anchor="middle" dominant-baseline="central" font-size="6.4" fill="#ff3d7f" stroke="#fff" stroke-width="1.4" paint-order="stroke">SSR</text>${TWINKLE(7, 9, 'tw')}${TWINKLE(33, 30, 'tw tw2')}${TWINKLE(32, 8, 'tw tw2')}`,
          ) + sticker(rim)
        );
      case 'nemesis1':
        return (
          `<image href="${NEM_ART(1)}" x="0" y="0" width="40" height="40"/><path class="nRun" d="M5.5 16.5Q7.5 11 11 9" stroke="#fff" stroke-width="1.6" fill="none" stroke-linecap="round" filter="url(#glowP)"/><g class="nHop">${TWINKLE(25, 5, 'tw')}</g>${TWINKLE(10, 26, 'tw tw2')}` +
          NSHINE
        );
      case 'nemesis2':
        return (
          `<image href="${NEM_ART(2)}" x="0" y="0" width="40" height="40"/><path class="nRun" d="M6 34Q20 39 29 28T36 19" stroke="#fff" stroke-width="1.7" fill="none" stroke-linecap="round" filter="url(#glowP)"/><circle class="pulse" cx="20" cy="20" r="18.4" fill="none" stroke="#ff4fa3" stroke-width="1.2" filter="url(#glowP)"/>${NHEARTS}${TWINKLE(31, 8, 'tw')}` +
          NSHINE
        );
      // The final job: spinning gold rays, pink flame aura, gold rim around the art.
      case 'nemesis3':
        return (
          `<g class="spinring spinslow">${GOLDRAYS}</g><g class="flick">${PINKFLAME}</g><circle cx="20" cy="20" r="18.2" fill="url(#gGold)" stroke="#5a2a00" stroke-width=".8"/><circle cx="20" cy="20" r="16.9" fill="none" stroke="#fff3b0" stroke-width=".5"/><image href="${NEM_ART(3)}" x="3.4" y="3.4" width="33.2" height="33.2"/><path class="nRun" d="M15 22Q24 21 30.5 12" stroke="#fff" stroke-width="1.7" fill="none" stroke-linecap="round" filter="url(#glowG)"/>${NHEARTS}<g class="spinrev"><circle cx="20" cy="20" r="19.6" fill="none" stroke="#ffd86b" stroke-width=".7" stroke-dasharray="1.2 3.4"/></g>${TWINKLE(36, 5, 'tw')}${TWINKLE(4, 34, 'tw tw2')}${TWINKLE(35, 33, 'tw tw2')}` +
          NSHINE
        );
      case 'care1':
        return (
          disc40(
            'url(#gCareD1)',
            `${GOLDGRID}<path d="${ECG}" stroke="#ffcf8a" stroke-width=".8" fill="none" opacity=".35" stroke-linejoin="round"/><path class="nRun" d="${ECG}" stroke="#ffe9c4" stroke-width="1.6" fill="none" stroke-linejoin="round" stroke-linecap="round" filter="url(#glowG)"/><g class="beat"><path d="${HEART}" transform="translate(20 21) scale(.62) translate(-20 -20)" fill="none" stroke="url(#gRose)" stroke-width="2.6" stroke-linejoin="round"/></g>${CROSSEMB(20, 19.5, 0.5)}`,
          ) +
          `<g clip-path="url(#clipC)">${SHINE}</g>` +
          ROSERIM
        );
      case 'care2':
        return (
          disc40(
            'url(#gCareD2)',
            `<g class="spinring spinslow">${PRAYS(0, 22, '#ffcf8a', 0.32)}</g><g class="spinrev">${PRAYS(11.25, 15, '#fff1dc', 0.22)}</g><circle class="pulse" cx="20" cy="20" r="10" fill="#ffb35c" opacity=".45" filter="url(#glowG)"/>${GSPARK}`,
          ) +
          `<g class="beat">${CROSSEMB(20, 20, 1.45)}</g><circle cx="20" cy="20" r="14.6" fill="none" stroke="#ffcf8a" stroke-width=".5" stroke-dasharray="1.4 1.8" opacity=".8"/>` +
          `<g clip-path="url(#clipC)">${SHINE}</g>` +
          ROSERIM
        );
      case 'care3':
        return (
          `${GOLDRAYS}` +
          disc40(
            'url(#gCareD3)',
            `<g class="spinring spinslow">${PRAYS(0, 22, '#ffcf8a', 0.28)}</g><circle class="pulse" cx="20" cy="22" r="11" fill="#ff5a3c" filter="url(#glowG)" opacity=".55"/>${GSPARK}`,
          ) +
          ROYALWINGS +
          `<path d="${CSHIELD}" fill="url(#gShieldR)" stroke="url(#gRose)" stroke-width="1.6" stroke-linejoin="round"/><path d="M20 14.2L27.6 16.8V21.6Q27.6 27.6 20 31.7" stroke="#ffb3a8" stroke-width=".5" fill="none"/><g class="beat"><path d="${HEART}" transform="translate(20 23.2) scale(.38) translate(-20 -20)" fill="url(#gCrossW)" stroke="#5a2a00" stroke-width="1.6"/>${CROSSEMB(20, 22.4, 0.32)}</g><g class="bob"><ellipse cx="20" cy="8.2" rx="6" ry="1.7" fill="none" stroke="url(#gRose)" stroke-width="1.4" filter="url(#glowG)"/></g><circle cx="20" cy="20" r="18.4" fill="none" stroke="url(#gGold)" stroke-width="2.2"/><circle cx="20" cy="20" r="19.6" fill="none" stroke="#3a0208" stroke-width=".8"/><g class="spinrev"><circle cx="20" cy="20" r="17.1" fill="none" stroke="#fff3b0" stroke-width=".55" stroke-dasharray="1 2.4"/></g>${TWINKLE(35, 5, 'tw')}${TWINKLE(5, 34, 'tw tw2')}${TWINKLE(35, 34, 'tw tw2')}` +
          NSHINE
        );
      case 'bug1':
        return (
          disc40('url(#gBug1)', `${SCAN}${BITS(8, '#00e5ff')}${SLICES}`) +
          RGB(shuttleV(20, 21, 0, 0.95, '#ff2bd6')) +
          `<g clip-path="url(#clipC)">${NSHINE}</g>` +
          sticker('#9fe8ff')
        );
      case 'bug2':
        return (
          disc40('url(#gBug2)', `${SCAN}${BITS(12, '#ff8ff0')}${SLICES}`) +
          `<g class="gJit"><rect x="7.5" y="9.5" width="25" height="20" rx="1.6" fill="#0d1230" stroke="#00e5ff" stroke-width=".9"/><rect x="7.5" y="9.5" width="25" height="4" rx="1.6" fill="#00e5ff"/><circle cx="30" cy="11.5" r=".9" fill="#ff2bd6"/><text x="10" y="12.6" font-size="2.6" font-family="ui-monospace,monospace" font-weight="800" fill="#05070f">ERROR</text><text x="13.5" y="22.6" text-anchor="middle" font-size="7.5" font-weight="900" fill="#ff2bd6">!</text><rect x="12" y="25" width="17" height="2" rx="1" fill="none" stroke="#7fb8ff" stroke-width=".5"/><rect class="gBar" x="12" y="25" width="17" height="2" rx="1" fill="#00e5ff"/></g>` +
          RGB(racketV(25, 23.5, 25, 0.6, '#ff2bd6', '#00e5ff')) +
          `<g clip-path="url(#clipC)">${NSHINE}</g>` +
          `<circle cx="20" cy="20" r="18.8" fill="none" stroke="#c9d6ff" stroke-width="1.8"/><circle cx="20" cy="20" r="19.6" fill="none" stroke="#000" stroke-width=".9"/>`
        );
      case 'bug3':
        return (
          `<g class="spinring spinslow">${PRAYS(0, 23, '#00e5ff', 0.5)}</g><g class="spinrev">${PRAYS(11.25, 22, '#ff2bd6', 0.45)}</g>` +
          disc40(
            'url(#gBug3)',
            `${SCAN}${BITS(14, '#7df9ff')}<g class="pulse"><path d="${crackPath(20, 20, 10, 22, 9, 1)}" stroke="#00e5ff" stroke-width="1.4" fill="none" filter="url(#glowCy)"/></g><path d="${crackPath(20, 20, 10, 22, 9, 1)}" stroke="#fff" stroke-width=".45" fill="none"/><g class="spinring">${runes(16.2, 32, '#ff2bd6', 0.6)}</g><g class="spinrev">${FRAGS}</g>${SLICES}<circle class="pulse" cx="20" cy="21" r="8" fill="#7a5cff" opacity=".5" filter="url(#glowCy)"/>`,
          ) +
          RGB(
            racketV(20, 24.5, 0, 0.8, '#ffffff', '#ff2bd6') + shuttleV(20, 14, 0, 0.42, '#00e5ff'),
          ) +
          `<g class="bob"><text x="20" y="5.6" text-anchor="middle" font-size="5.2" font-family="ui-monospace,monospace" font-weight="900" fill="#fff" stroke="#000" stroke-width="1.2" paint-order="stroke" filter="url(#glowCy)">&lt;/&gt;</text></g>` +
          HOLORIM +
          `<g class="spinrev"><circle cx="20" cy="20" r="17.1" fill="none" stroke="#bff6ff" stroke-width=".5" stroke-dasharray="2 1.2 .5 1.2"/></g>${TWINKLE(35, 6, 'tw')}${TWINKLE(5, 34, 'tw tw2')}` +
          NSHINE
        );
      case 'pete1':
        return (
          disc40(
            'url(#gPete1)',
            `<circle class="pulse" cx="20" cy="23" r="11" fill="#6a4cf0" opacity=".55" filter="url(#glowC)"/>${BOLT(5, 6, 0.35, 'tw')}${BOLT(31, 9, 0.3, 'tw tw2')}`,
          ) +
          `<g class="bob"><circle cx="20" cy="24.5" r="8.6" fill="url(#gFruit)" stroke="${INK}" stroke-width=".9"/><path d="M12.2 22.5Q20 25.5 27.8 22.5" stroke="#ffd23f" stroke-width="1.6" fill="none"/><path d="M12.2 22.5Q20 25.5 27.8 22.5" stroke="${INK}" stroke-width=".4" fill="none" stroke-dasharray=".9 .9"/><ellipse cx="16.6" cy="21" rx="2.2" ry="1.3" fill="#fff" opacity=".7" transform="rotate(-30 16.6 21)"/>${shuttleV(20, 14.6, 180, 0.62, '#ffd23f')}</g>${SPARK2(29, 30, 0.7, 'tw')}${SPARK2(10, 31, 0.55, 'tw tw2')}` +
          sticker('#cfe6ff')
        );
      case 'pete2':
        return (
          disc40(
            'url(#gPete2)',
            `<circle cx="29" cy="11" r="4.2" fill="#fff3b0" opacity=".95"/><path d="M0 21.5H15.5L14 31H0Z" fill="#3f9a4a" stroke="${INK}" stroke-width=".6"/><path d="M1.5 23H14.2M1.2 26.5H13.8M7.2 21.5V31" stroke="#fff" stroke-width=".55"/><path d="M15.3 21.2V33" stroke="#5a3a1a" stroke-width="1.2"/>${WAVES(29, '#2a7bd8', 0.9)}<g class="sail"><path d="M15 29.5H34L31 33.5H18Z" fill="#8a4a1e" stroke="${INK}" stroke-width=".7" stroke-linejoin="round"/><path d="M24.5 29.5V12" stroke="${INK}" stroke-width=".8"/><path d="M24.9 13L33 28H24.9Z" fill="#fff" stroke="${INK}" stroke-width=".7" stroke-linejoin="round"/><path d="M24.9 18.5L30 28M24.9 23L27.6 28" stroke="#9aa6c0" stroke-width=".45"/><path d="M24.1 14.5L18 27.5H24.1Z" fill="#f2f6ff" stroke="${INK}" stroke-width=".6" stroke-linejoin="round"/><rect x="24.5" y="11" width="4" height="2.3" fill="#e8413c" stroke="${INK}" stroke-width=".4"/></g>${WAVES(32.5, '#1b5fae', 1)}`,
          ) +
          `<path class="tw" d="M6 12h3M7.5 10.5v3" stroke="#fff" stroke-width=".7"/>` +
          sticker('#e6f2ff')
        );
      case 'pete3':
        return (
          `<g class="spinring spinslow">${PRAYS(0, 23, '#8fd4ff', 0.55)}</g>` +
          disc40(
            'url(#gPete3)',
            `<circle class="pulse" cx="20" cy="20" r="12" fill="#36a3ff" opacity=".55" filter="url(#glowC)"/>${BOLT(3, 4, 0.4, 'tw')}${BOLT(30, 22, 0.36, 'tw tw2')}${BOLT(6, 24, 0.3, 'tw tw2')}`,
          ) +
          `<g class="spinring spinmid"><path d="${ARCS}" stroke="#bfe9ff" stroke-width=".7" fill="none" class="tw" filter="url(#glowC)"/>${ORBIT6}</g><g filter="url(#glowC)">${racketV(20, 22.5, 0, 0.95, '#ffd23f', '#1f3f8a')}</g><path class="tw tw2" d="M21.5 2.2L18.6 7.4H21.2L19.6 10.4" stroke="#fff36b" stroke-width="1.1" fill="none" stroke-linejoin="round" filter="url(#glowG)"/>` +
          VOLTRIM +
          `<g class="spinrev"><circle cx="20" cy="20" r="17.2" fill="none" stroke="#ffd23f" stroke-width=".55" stroke-dasharray="1 2.3"/></g>${TWINKLE(35, 5, 'tw')}${TWINKLE(5, 35, 'tw tw2')}` +
          NSHINE
        );
      case 'gojo1':
        return (
          `<g clip-path="url(#clipGojo1)"><image class="gjArtPulse" href="${GOJO_ART(1)}" x="0" y="0" width="40" height="40" preserveAspectRatio="xMidYMid slice"/><circle class="gjWave" cx="20" cy="18" r="14" fill="none" stroke="#38bdf8" stroke-width="1.4" filter="url(#glowCyan)"/><circle class="gjWave gjWave2" cx="20" cy="18" r="14" fill="none" stroke="#e0f7ff" stroke-width=".9"/><g class="rise"><circle cx="9.5" cy="27" r="1" fill="#7dd3fc" filter="url(#glowCyan)"/></g><g class="rise d1"><circle cx="30.5" cy="25" r=".9" fill="#ffffff" filter="url(#glowCyan)"/></g><g class="rise d2"><circle cx="13" cy="32" r=".75" fill="#38bdf8"/></g>${SHINE}</g>` +
          `<circle cx="20" cy="20" r="19.0" fill="none" stroke="url(#gVoidRim)" stroke-width="1.6"/><circle cx="20" cy="20" r="19.6" fill="none" stroke="#020617" stroke-width=".85"/><g class="spinrev"><circle cx="20" cy="20" r="17.2" fill="none" stroke="#7dd3fc" stroke-width=".5" stroke-dasharray="2.2 2.8" opacity=".8"/></g>` +
          GJTWINKLE(34, 6, 'tw', '#e0f7ff', '#0284c7') +
          GJTWINKLE(6, 33, 'tw tw2', '#7dd3fc', '#1e3a8a')
        );
      case 'gojo2':
        return (
          `<g clip-path="url(#clipGojo1)"><image href="${GOJO_ART(2)}" x="0" y="0" width="40" height="40" preserveAspectRatio="xMidYMid slice"/><g class="spinring spinmid" opacity=".82"><circle cx="20.4" cy="21.4" r="7.4" fill="none" stroke="#e0f7ff" stroke-width=".55" stroke-dasharray="2.4 1.8" filter="url(#glowCyan)"/></g><g class="spinrev" opacity=".7"><circle cx="20.4" cy="21.4" r="10.4" fill="none" stroke="#38bdf8" stroke-width=".5" stroke-dasharray="1.2 3.2"/></g><path class="nRun" d="M18 21.5 Q27 19.5 37 14" stroke="#ffffff" stroke-width="1.3" fill="none" stroke-linecap="round" filter="url(#glowCyan)"/><ellipse class="gjFlareBar" cx="20.4" cy="21.4" rx="15" ry=".85" fill="#e0f7ff" filter="url(#glowCyan)"/><g class="gjGlint"><path d="M20.4 13 L21.0 20.6 L28.8 21.4 L21.0 22.2 L20.4 29.8 L19.8 22.2 L12.0 21.4 L19.8 20.6 Z" fill="#ffffff" opacity=".9" filter="url(#glowCyan)"/></g>${SHINE}</g>` +
          `<circle cx="20" cy="20" r="19.0" fill="none" stroke="url(#gSixRim)" stroke-width="1.7"/><circle cx="20" cy="20" r="19.6" fill="none" stroke="#082f49" stroke-width=".85"/><circle class="pulse" cx="20" cy="20" r="19.0" fill="none" stroke="#38bdf8" stroke-width=".8" filter="url(#glowCyan)"/>` +
          GJTWINKLE(6, 7, 'tw', '#ffffff', '#0284c7') +
          GJTWINKLE(34, 33, 'tw tw2', '#bae6fd', '#0369a1')
        );
      case 'gojo3':
        return (
          `<g class="spinring spinslow">${GOJO_RAYS}</g><g class="flick">${PURPLE_FLAME}</g>` +
          `<g clip-path="url(#clipGojo3)"><image href="${GOJO_ART(3)}" x="0" y="0" width="40" height="40" preserveAspectRatio="xMidYMid slice"/><circle class="gjShock" cx="12.2" cy="14.5" r="8.5" fill="none" stroke="#f5d0fe" stroke-width="1.9" filter="url(#glowPurp)"/><circle class="gjFlash" cx="12.2" cy="14.5" r="9.5" fill="url(#gPurpleFlash)"/><g class="gjBlue"><circle cx="12.2" cy="14.5" r="3.4" fill="url(#gBlueOrb)" filter="url(#glowCyan)"/><circle cx="12.2" cy="14.5" r="1.4" fill="#ffffff"/></g><g class="gjRed"><circle cx="12.2" cy="14.5" r="3.4" fill="url(#gRedOrb)" filter="url(#glowRed)"/><circle cx="12.2" cy="14.5" r="1.4" fill="#ffffff"/></g><g class="gjZap" stroke="#ffffff" stroke-width="1" fill="none" stroke-linejoin="round" filter="url(#glowPurp)"><path d="M6 9 L12.5 13 L11 15.8 L16.5 18.2"/><path d="M34 31 L27.5 26.5 L29 23.5 L23.5 21.5"/></g><g class="gjZap2" stroke="#f0abfc" stroke-width=".95" fill="none" stroke-linejoin="round" filter="url(#glowPurp)"><path d="M33 8 L26.5 13 L28.5 15.5 L23.5 18.2"/><path d="M7 31 L13.5 26 L11.5 23.5 L16.5 21.5"/></g>${SHINE}</g>` +
          `<circle cx="20" cy="20" r="18.3" fill="none" stroke="url(#gHollowRim)" stroke-width="1.9"/><circle cx="20" cy="20" r="19.1" fill="none" stroke="#1e0536" stroke-width=".85"/><g class="spinrev"><circle cx="20" cy="20" r="19.6" fill="none" stroke="#f5d0fe" stroke-width=".65" stroke-dasharray="1.3 3.1"/></g>` +
          GJTWINKLE(35, 5, 'tw', '#f5d0fe', '#7e22ce') +
          GJTWINKLE(5, 34, 'tw tw2', '#7dd3fc', '#4c1d95') +
          GJTWINKLE(35, 34, 'tw tw2', '#fda4af', '#7e22ce')
        );
      case 'pink3':
        return (
          disc40(
            'url(#gPink3)',
            `<g class="rise">${heartAt(8, 30, 0.22, '#ffd1e6')}</g><g class="rise d1">${heartAt(32, 31, 0.18, '#ffd1e6')}</g><g class="rise d2">${heartAt(30, 14, 0.2, '#ffd1e6')}</g>`,
          ) +
          `<g class="beat"><path d="${HEART}" transform="translate(20 20.5) scale(1.25) translate(-20 -20)" fill="url(#gHeart)" stroke="${INK}" stroke-width=".7"/><ellipse cx="14.5" cy="15" rx="2" ry="1.2" fill="#fff" opacity=".8" transform="rotate(-30 14.5 15)"/></g>` +
          shuttleV(20.5, 20.5, -15, 0.5) +
          sticker(rim)
        );
    }
  }
  const NOVICE = ['Novice', 'มือใหม่'];
  const PIP_CROWN = `<svg viewBox="0 0 24 18" aria-hidden="true"><path d="M2 15 0.5 3.5 7 8 12 0.5 17 8 23.5 3.5 22 15Z" fill="#173f35"/><rect x="2" y="15.5" width="20" height="2.5" rx="1" fill="#173f35"/></svg>`;
  const DEFS = `<clipPath id="jb-clip"><circle cx="20" cy="20" r="19.4"/></clipPath><clipPath id="jb-clipGojo1"><circle cx="20" cy="20" r="19.6"/></clipPath><clipPath id="jb-clipGojo3"><circle cx="20" cy="20" r="18.2"/></clipPath><pattern id="jb-netPat" width="2.5" height="2.5" patternUnits="userSpaceOnUse"><path d="M0 0H2.5V2.5" fill="none" stroke="#fff" stroke-width=".4" opacity=".85"/></pattern><linearGradient id="jb-gNovice" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#e3e6de"/><stop offset="1" stop-color="#a3aa9b"/></linearGradient><radialGradient id="jb-gSmash"><stop offset="0" stop-color="#ff6b6b"/><stop offset="1" stop-color="#a50f2d"/></radialGradient><radialGradient id="jb-gRed2" cx=".5" cy=".35"><stop offset="0" stop-color="#ef4b5a"/><stop offset="1" stop-color="#7a0a1c"/></radialGradient><radialGradient id="jb-gRed3" cx=".5" cy=".62"><stop offset="0" stop-color="#ff6a2a"/><stop offset=".45" stop-color="#8a1010"/><stop offset="1" stop-color="#2a0404"/></radialGradient><linearGradient id="jb-gGreen1" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#9be8b2"/><stop offset="1" stop-color="#1f9d55"/></linearGradient><linearGradient id="jb-gGreen2" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#43c47a"/><stop offset="1" stop-color="#0f5132"/></linearGradient><radialGradient id="jb-gGreen3" cx=".5" cy=".4"><stop offset="0" stop-color="#34c77b"/><stop offset="1" stop-color="#05301c"/></radialGradient><linearGradient id="jb-gYellow1" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff4a3"/><stop offset="1" stop-color="#f5c400"/></linearGradient><linearGradient id="jb-gYellow2" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffe066"/><stop offset="1" stop-color="#f29e00"/></linearGradient><radialGradient id="jb-gYellow3"><stop offset="0" stop-color="#fff07a"/><stop offset="1" stop-color="#e09a00"/></radialGradient><linearGradient id="jb-gPink1" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffd6ea"/><stop offset="1" stop-color="#ff8fc2"/></linearGradient><linearGradient id="jb-gPink2" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffa6d1"/><stop offset="1" stop-color="#d9408a"/></linearGradient><radialGradient id="jb-gPink3"><stop offset="0" stop-color="#ff8cc0"/><stop offset="1" stop-color="#9c0052"/></radialGradient><linearGradient id="jb-gHeart" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ff9cc2"/><stop offset="1" stop-color="#e0004f"/></linearGradient><linearGradient id="jb-gBlue1" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#a8d4ff"/><stop offset="1" stop-color="#2f7be0"/></linearGradient><linearGradient id="jb-gBlue2" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#5aa2f0"/><stop offset="1" stop-color="#164a9e"/></linearGradient><radialGradient id="jb-gBlue3" cx=".5" cy=".35"><stop offset="0" stop-color="#4a8cff"/><stop offset="1" stop-color="#081a48"/></radialGradient><linearGradient id="jb-gDef1" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#b6f3ea"/><stop offset="1" stop-color="#2bb3a6"/></linearGradient><linearGradient id="jb-gDef2" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#46c1b8"/><stop offset="1" stop-color="#0b4f52"/></linearGradient><radialGradient id="jb-gDef3" cx=".55" cy=".5"><stop offset="0" stop-color="#3fe0d0"/><stop offset=".5" stop-color="#0b5a5c"/><stop offset="1" stop-color="#031c1e"/></radialGradient><linearGradient id="jb-gBrick" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#e6c896"/><stop offset="1" stop-color="#b8915c"/></linearGradient><filter id="jb-glowP" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="1.1" result="b"/><feFlood flood-color="#ff4fa3"/><feComposite in2="b" operator="in" result="c"/><feMerge><feMergeNode in="c"/><feMergeNode in="SourceGraphic"/></feMerge></filter><linearGradient id="jb-gFlamePink" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffd1e6"/><stop offset=".5" stop-color="#ff3d8f"/><stop offset="1" stop-color="#7a0036"/></linearGradient><linearGradient id="jb-gShineN" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity=".7"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient><radialGradient id="jb-gBug1" cx=".5" cy=".45"><stop offset="0" stop-color="#1c2a4a"/><stop offset="1" stop-color="#05070f"/></radialGradient><radialGradient id="jb-gBug2" cx=".5" cy=".4"><stop offset="0" stop-color="#22184a"/><stop offset="1" stop-color="#04030c"/></radialGradient><radialGradient id="jb-gBug3" cx=".5" cy=".5"><stop offset="0" stop-color="#3a1a6a"/><stop offset=".5" stop-color="#0c0820"/><stop offset="1" stop-color="#000"/></radialGradient><linearGradient id="jb-gHolo" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#00e5ff"/><stop offset=".35" stop-color="#ffffff"/><stop offset=".55" stop-color="#ff2bd6"/><stop offset=".8" stop-color="#7a5cff"/><stop offset="1" stop-color="#00e5ff"/></linearGradient><filter id="jb-tintC" x="-20%" y="-20%" width="140%" height="140%"><feFlood flood-color="#00e5ff"/><feComposite in2="SourceAlpha" operator="in"/></filter><filter id="jb-tintM" x="-20%" y="-20%" width="140%" height="140%"><feFlood flood-color="#ff2bd6"/><feComposite in2="SourceAlpha" operator="in"/></filter><filter id="jb-glowCy" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="1" result="b"/><feFlood flood-color="#00e5ff"/><feComposite in2="b" operator="in" result="c"/><feMerge><feMergeNode in="c"/><feMergeNode in="SourceGraphic"/></feMerge></filter><radialGradient id="jb-gPete1" cx=".5" cy=".4"><stop offset="0" stop-color="#2b4fa8"/><stop offset="1" stop-color="#060d26"/></radialGradient><linearGradient id="jb-gPete2" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffcf7a"/><stop offset=".45" stop-color="#7cc4f5"/><stop offset="1" stop-color="#1b5fae"/></linearGradient><radialGradient id="jb-gPete3" cx=".5" cy=".5"><stop offset="0" stop-color="#2a7bff"/><stop offset=".5" stop-color="#0a2366"/><stop offset="1" stop-color="#020617"/></radialGradient><radialGradient id="jb-gFruit" cx=".38" cy=".35"><stop offset="0" stop-color="#d9c4ff"/><stop offset=".5" stop-color="#6a4cf0"/><stop offset="1" stop-color="#22106a"/></radialGradient><linearGradient id="jb-gVolt" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset=".3" stop-color="#8fd4ff"/><stop offset=".55" stop-color="#ffd23f"/><stop offset=".8" stop-color="#2a7bff"/><stop offset="1" stop-color="#ffffff"/></linearGradient><radialGradient id="jb-gCareD1" cx=".5" cy=".4"><stop offset="0" stop-color="#8a1226"/><stop offset="1" stop-color="#22020a"/></radialGradient><radialGradient id="jb-gCareD2" cx=".5" cy=".45"><stop offset="0" stop-color="#b8172a"/><stop offset=".6" stop-color="#5a0614"/><stop offset="1" stop-color="#1e0207"/></radialGradient><radialGradient id="jb-gCareD3" cx=".5" cy=".5"><stop offset="0" stop-color="#e0303f"/><stop offset=".45" stop-color="#6a0816"/><stop offset="1" stop-color="#160105"/></radialGradient><linearGradient id="jb-gRose" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff3e2"/><stop offset=".25" stop-color="#e6ad74"/><stop offset=".5" stop-color="#fff6ea"/><stop offset=".75" stop-color="#b06a32"/><stop offset="1" stop-color="#ffe3c2"/></linearGradient><linearGradient id="jb-gCrossW" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset=".6" stop-color="#fbeedd"/><stop offset="1" stop-color="#e2bf96"/></linearGradient><linearGradient id="jb-gShieldR" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ff6b72"/><stop offset=".55" stop-color="#d7101e"/><stop offset="1" stop-color="#7a0610"/></linearGradient><linearGradient id="jb-gBlade" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#ffffff"/><stop offset=".5" stop-color="#cfd8e3"/><stop offset="1" stop-color="#8a97a8"/></linearGradient><linearGradient id="jb-gHolyWing" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset=".6" stop-color="#fff2c4"/><stop offset="1" stop-color="#f0c35a"/></linearGradient><filter id="jb-glow" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation=".8" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter><filter id="jb-glowR" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="1.1" result="b"/><feFlood flood-color="#ff2a4d"/><feComposite in2="b" operator="in" result="c"/><feMerge><feMergeNode in="c"/><feMergeNode in="SourceGraphic"/></feMerge></filter><filter id="jb-glowG" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="1.2" result="b"/><feFlood flood-color="#ffd86b"/><feComposite in2="b" operator="in" result="c"/><feMerge><feMergeNode in="c"/><feMergeNode in="SourceGraphic"/></feMerge></filter><linearGradient id="jb-gSnow1" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#bfe0fa"/></linearGradient><radialGradient id="jb-gSnow2" cx=".5" cy=".45"><stop offset="0" stop-color="#ffffff"/><stop offset=".5" stop-color="#a8d6f7"/><stop offset="1" stop-color="#3a78b5"/></radialGradient><radialGradient id="jb-gSnow3" cx=".5" cy=".5"><stop offset="0" stop-color="#ffffff"/><stop offset=".6" stop-color="#eaf5ff"/><stop offset="1" stop-color="#b3cfec"/></radialGradient><linearGradient id="jb-gPlat" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset=".3" stop-color="#c9dcee"/><stop offset=".5" stop-color="#ffffff"/><stop offset=".75" stop-color="#9fbad6"/><stop offset="1" stop-color="#ffffff"/></linearGradient><linearGradient id="jb-gShine" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity=".85"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient><linearGradient id="jb-gIce" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset=".6" stop-color="#d8efff"/><stop offset="1" stop-color="#8cc4ee"/></linearGradient><linearGradient id="jb-gIceWing" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset=".6" stop-color="#e3f3ff"/><stop offset="1" stop-color="#9ccbf0"/></linearGradient><radialGradient id="jb-gDark1" cx=".5" cy=".4"><stop offset="0" stop-color="#4a4252"/><stop offset="1" stop-color="#0e0b12"/></radialGradient><radialGradient id="jb-gDark2" cx=".55" cy=".35"><stop offset="0" stop-color="#3a1650"/><stop offset="1" stop-color="#07030c"/></radialGradient><radialGradient id="jb-gDark3" cx=".5" cy=".55"><stop offset="0" stop-color="#5a1a8a"/><stop offset=".5" stop-color="#14031f"/><stop offset="1" stop-color="#000000"/></radialGradient><linearGradient id="jb-gObsid" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#6a5a80"/><stop offset=".3" stop-color="#140a1c"/><stop offset=".5" stop-color="#b07cf5"/><stop offset=".75" stop-color="#140a1c"/><stop offset="1" stop-color="#5a3a7a"/></linearGradient><linearGradient id="jb-gShineV" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#d9b8ff" stop-opacity="0"/><stop offset=".5" stop-color="#e9d6ff" stop-opacity=".55"/><stop offset="1" stop-color="#d9b8ff" stop-opacity="0"/></linearGradient><linearGradient id="jb-gGacha1" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f1e3ff"/><stop offset="1" stop-color="#b98cf2"/></linearGradient><linearGradient id="jb-gGacha2" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#a9b2c3"/><stop offset="1" stop-color="#4a5368"/></linearGradient><radialGradient id="jb-gGacha3" cx=".5" cy=".48"><stop offset="0" stop-color="#fffbe6"/><stop offset=".45" stop-color="#ffd86b"/><stop offset="1" stop-color="#8a2be2"/></radialGradient><linearGradient id="jb-gGold" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff1a8"/><stop offset=".45" stop-color="#e9b93a"/><stop offset="1" stop-color="#a86b08"/></linearGradient><linearGradient id="jb-gFlameDark" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#9d4edd"/><stop offset=".5" stop-color="#3c096c"/><stop offset="1" stop-color="#10002b"/></linearGradient><filter id="jb-glowV" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="1" result="b"/><feFlood flood-color="#b388ff"/><feComposite in2="b" operator="in" result="c"/><feMerge><feMergeNode in="c"/><feMergeNode in="SourceGraphic"/></feMerge></filter><filter id="jb-glowC" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="1" result="b"/><feFlood flood-color="#4ff0ff"/><feComposite in2="b" operator="in" result="c"/><feMerge><feMergeNode in="c"/><feMergeNode in="SourceGraphic"/></feMerge></filter><linearGradient id="jb-gVoidRim" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#e0f7ff"/><stop offset=".28" stop-color="#38bdf8"/><stop offset=".52" stop-color="#ffffff"/><stop offset=".76" stop-color="#1d4ed8"/><stop offset="1" stop-color="#bae6fd"/></linearGradient><linearGradient id="jb-gSixRim" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset=".25" stop-color="#7dd3fc"/><stop offset=".5" stop-color="#e0f2fe"/><stop offset=".75" stop-color="#0284c7"/><stop offset="1" stop-color="#ffffff"/></linearGradient><linearGradient id="jb-gHollowRim" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f5d0fe"/><stop offset=".22" stop-color="#a855f7"/><stop offset=".48" stop-color="#ffffff"/><stop offset=".72" stop-color="#38bdf8"/><stop offset=".88" stop-color="#f43f5e"/><stop offset="1" stop-color="#e879f9"/></linearGradient><linearGradient id="jb-gFlamePurple" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f5d0fe"/><stop offset=".45" stop-color="#a855f7"/><stop offset="1" stop-color="#3b0764"/></linearGradient><radialGradient id="jb-gBlueOrb" cx=".38" cy=".35"><stop offset="0" stop-color="#ffffff"/><stop offset=".35" stop-color="#60efff"/><stop offset=".78" stop-color="#0061ff"/><stop offset="1" stop-color="#001b66"/></radialGradient><radialGradient id="jb-gRedOrb" cx=".38" cy=".35"><stop offset="0" stop-color="#ffffff"/><stop offset=".35" stop-color="#ff758f"/><stop offset=".78" stop-color="#e11d48"/><stop offset="1" stop-color="#5c0018"/></radialGradient><radialGradient id="jb-gPurpleFlash" cx=".5" cy=".5"><stop offset="0" stop-color="#ffffff" stop-opacity="1"/><stop offset=".35" stop-color="#f0abfc" stop-opacity=".85"/><stop offset=".7" stop-color="#a855f7" stop-opacity=".35"/><stop offset="1" stop-color="#a855f7" stop-opacity="0"/></radialGradient><filter id="jb-glowCyan" x="-40%" y="-40%" width="180%" height="180%"><feGaussianBlur stdDeviation="1.2" result="b"/><feFlood flood-color="#38bdf8"/><feComposite in2="b" operator="in" result="c"/><feMerge><feMergeNode in="c"/><feMergeNode in="SourceGraphic"/></feMerge></filter><filter id="jb-glowRed" x="-40%" y="-40%" width="180%" height="180%"><feGaussianBlur stdDeviation="1.2" result="b"/><feFlood flood-color="#fb7185"/><feComposite in2="b" operator="in" result="c"/><feMerge><feMergeNode in="c"/><feMergeNode in="SourceGraphic"/></feMerge></filter><filter id="jb-glowPurp" x="-45%" y="-45%" width="190%" height="190%"><feGaussianBlur stdDeviation="1.5" result="b"/><feFlood flood-color="#d946ef"/><feComposite in2="b" operator="in" result="c"/><feMerge><feMergeNode in="c"/><feMergeNode in="SourceGraphic"/></feMerge></filter>`;
  const prefix = svg =>
    svg
      .replace(/url\(#clipC\)/g, 'url(#jb-clip)')
      .replace(/url\(#([\w-]+)\)/g, (m, id) => (id.startsWith('jb-') ? m : `url(#jb-${id})`))
      .replace(
        /class="([^"]*)"/g,
        (m, c) =>
          `class="${c
            .split(' ')
            .filter(Boolean)
            .map(x => 'jb-' + x)
            .join(' ')}"`,
      );
  const cache = new Map();
  const art = (line, lvl) => {
    const k = line + lvl;
    if (!cache.has(k)) cache.set(k, prefix(jobSvg(line, lvl)));
    return cache.get(k);
  };
  const resolve = badge => {
    const line = Rules.LINES.includes(badge?.line) ? badge.line : null;
    const { lvl, stars } = Rules.jobLevel(badge?.plays);
    return line && lvl
      ? { line, lvl, stars, names: JOBS[line].jobs[lvl - 1] }
      : { line, lvl: 0, stars: 0, names: NOVICE };
  };
  const esc = s =>
    String(s).replace(
      /[&<>"']/g,
      c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
    );
  const jobName = badge => resolve(badge).names[0];
  const jobThai = badge => resolve(badge).names[1];
  function badgeHtml(badge, size, { mine = false } = {}) {
    const r = resolve(badge);
    const titles = Math.max(0, Number(badge?.titles) || 0);
    const ready = mine && !badge?.chosen && Rules.jobLevel(badge?.plays).lvl >= 1;
    const label =
      r.names[0] + (titles ? ` แชมป์ ${titles} ครั้ง` : '') + (ready ? ' ยังไม่ได้เลือกสาย' : '');
    const pip = titles
      ? `<span class="jb-pip${badge.latestChamp ? ' jb-fresh' : ''}" style="font-size:${size * 0.5}px">${PIP_CROWN}${titles > 1 ? `<b>${titles}</b>` : ''}</span>`
      : '';
    const mark = ready ? `<span class="jb-ready" style="font-size:${size * 0.42}px">!</span>` : '';
    const stars = r.stars
      ? `<span class="jb-stars" style="font-size:${Math.max(7, size * 0.22)}px">${'★'.repeat(r.stars)}</span>`
      : '';
    return `<span class="jb-badge" style="width:${size}px;height:${size}px" role="img" aria-label="${esc(label)}"><svg viewBox="0 0 40 40" aria-hidden="true">${art(r.line, r.lvl)}</svg>${pip}${mark}${stars}</span>`;
  }
  const defsHtml = () =>
    `<svg width="0" height="0" style="position:absolute" aria-hidden="true" focusable="false"><defs>${DEFS}</defs></svg>`;
  root.SenaJobs = { JOBS, NOVICE, jobName, jobThai, badgeHtml, defsHtml, resolve };
})(typeof window === 'undefined' ? globalThis : window);
