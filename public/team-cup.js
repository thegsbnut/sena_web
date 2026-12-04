// Team Cup page (mode switch inside the Cup tab). Talks to /api/teamcup, which decides
// what each viewer may see; this file only draws what it gets.
// Spec: docs/superpowers/specs/2026-11-26-team-cup-design.md
(() => {
  const cupSection = document.querySelector('#cup');
  const panel = cupSection?.querySelector(':scope > .panel');
  if (!panel || !window.SenaTeamCup) return;
  const R = window.SenaTeamCup;
  const inLine = /\bLine\//i.test(navigator.userAgent);
  const h = s =>
    String(s ?? '').replace(
      /[&<>"']/g,
      c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
    );
  const SIDE = ['🔵', '🔴'];
  const STORE = clubStorage('cup-mode');

  // ---- mount: mode switch + container ----
  const intro = panel.querySelector(':scope > p');
  const introText = intro?.textContent || '';
  const bar = document.createElement('div');
  bar.className = 'cup-mode';
  bar.setAttribute('role', 'tablist');
  bar.innerHTML =
    '<button type="button" role="tab" data-cup-mode="duo">Duo · คู่พบกันหมด</button><button type="button" role="tab" data-cup-mode="team">Team · 2 ทีม</button>';
  const box = document.createElement('div');
  box.id = 'teamCup';
  box.className = 'team-cup';
  box.hidden = true;
  (intro || panel.querySelector('h2')).after(bar, box);

  let data = null,
    mode = null,
    busy = false,
    loading = null,
    setup = null, // organizer's team form: { side: {id: 0|1}, leaders, query, test }
    editing = null, // { side, order } while a draft is being arranged
    subPick = null, // { match, team, slot } while choosing a substitute
    message = '',
    shareText = '',
    loadedAt = null, // when the shown data came from the server
    refreshing = false;

  function readMode() {
    try {
      return localStorage.getItem(STORE);
    } catch {
      return null;
    }
  }
  function setMode(next, remember = true) {
    mode = next;
    if (remember)
      try {
        localStorage.setItem(STORE, next);
      } catch {}
    cupSection.classList.toggle('team-mode', mode === 'team');
    box.hidden = mode !== 'team';
    for (const b of bar.querySelectorAll('[data-cup-mode]'))
      b.setAttribute('aria-selected', String(b.dataset.cupMode === mode));
    if (intro)
      intro.textContent =
        mode === 'team'
          ? '2 ทีม • 10 หรือ 12 คน • หัวหน้าทีมดราฟลำดับคู่แบบปิด • ชนะ match มากกว่าได้แชมป์'
          : introText;
    render();
  }
  bar.addEventListener('click', e => {
    const b = e.target.closest('[data-cup-mode]');
    if (b) setMode(b.dataset.cupMode);
  });

  // ---- server ----
  function load() {
    if (loading) return loading;
    loading = (async () => {
      try {
        const r = await venueFetch('/api/teamcup', { cache: 'no-store' }),
          d = await r.json();
        if (!r.ok) throw Error(d.error);
        data = d;
        loadedAt = new Date();
        if (mode === null) setMode(readMode() || (d.cup ? 'team' : 'duo'), false);
        else render();
      } catch (error) {
        data ||= { cup: null, revision: 0, canEdit: false };
        message = 'โหลด Team Cup ไม่สำเร็จ: ' + error.message;
        if (mode === null) setMode(readMode() || 'duo', false);
        else render();
      } finally {
        loading = null;
      }
    })();
    return loading;
  }
  async function post(body, { quiet = false } = {}) {
    if (busy) return null;
    busy = true;
    message = '';
    try {
      const r = await venueFetch('/api/teamcup', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...body, revision: data.revision }),
        }),
        d = await r.json();
      if (!r.ok) {
        if (r.status === 409) await load();
        throw Error(d.error);
      }
      data = { ...data, cup: d.cup, revision: d.revision };
      loadedAt = new Date();
      if (d.notice) share(d.notice);
      return d;
    } catch (error) {
      message = error.message;
      return null;
    } finally {
      busy = false;
      if (!quiet) render();
    }
  }
  // Score saves queue up (one after another, each on the latest revision) instead of being
  // dropped while an earlier save is still on its way, and never rebuild the inputs.
  let scoreQueue = Promise.resolve();
  function saveScore(k, side, value) {
    scoreQueue = scoreQueue.then(async () => {
      const m = cup().matches[k];
      const ok = await post(
        { action: 'score', match: k, sa: m.sa, sb: m.sb, [side]: value },
        { quiet: true },
      );
      if (ok) patchScores();
      else render(); // an error (or a 409 reload): show the server's scores and the message
    });
    return scoreQueue;
  }
  // In the LINE app the notice goes to the group in the organizer's name; elsewhere it is
  // shown for copying, so Badbot can still answer with the card.
  function share(notice) {
    if (inLine && notice.liffId && window.SenaLineNotice) {
      window.SenaLineNotice.send(notice);
      shareText = '';
    } else shareText = notice.text;
  }

  // ---- helpers ----
  const cup = () => data?.cup;
  const isAdmin = () => !!data?.canEdit;
  const nameIn = (c, s, i) => c.teams[s][i]?.name ?? '?';
  const pairText = (c, s, p) => p.map(i => nameIn(c, s, i)).join(' / ');
  const teamLabel = (c, s) =>
    SIDE[s] + ' ทีม ' + (c.teams[s].find(p => p.id === c.leaders[s])?.name || (s ? 'B' : 'A'));
  const roster = () =>
    typeof state === 'object' && Array.isArray(state.players) ? state.players : [];
  const lvOf = id => Number(roster().find(p => p.id === id)?.lv) || 0;

  // ---- render ----
  function render() {
    if (mode !== 'team' || !data) return;
    const c = cup();
    let body = '';
    if (!c || c.status === 'setup') body = isAdmin() ? setupView() : waitingView(c);
    else if (c.status === 'draft') body = teamsView(c) + draftView(c);
    else body = revealedView(c);
    const banner = c?.test
      ? '<div class="team-test">🧪 โหมดทดลอง · ไม่บันทึกผลเข้า Leaderboard · ไม่แจ้งกลุ่ม LINE</div>'
      : '';
    // No polling: scores and draft status refresh with ↻ (or on coming back to the page).
    const time = loadedAt
      ? loadedAt.toLocaleTimeString('th-TH', {
          hour: '2-digit',
          minute: '2-digit',
          timeZone: 'Asia/Bangkok',
        }) + ' น.'
      : '–';
    const bar = `<div class="team-bar"><span>อัปเดต ${h(time)}</span><button type="button" class="team-refresh" data-tc="refresh" ${refreshing ? 'disabled' : ''} aria-label="โหลดผลล่าสุด" title="โหลดผลล่าสุด">↻</button></div>`;
    box.innerHTML =
      bar +
      banner +
      body +
      (shareText
        ? `<div class="team-share"><p>ส่งข้อความนี้ในกลุ่ม LINE ให้ Badbot ตอบการ์ด:</p><code>${h(shareText)}</code><button type="button" class="secondary" data-tc="copy">คัดลอก</button></div>`
        : '') +
      `<p class="team-msg" role="status" aria-live="polite">${h(message)}</p>`;
  }
  function waitingView(c) {
    return `<div class="team-empty">${c ? '⏳ ผู้จัดกำลังจัดทีม' : 'ยังไม่มี Team Cup ตอนนี้'}${isAdmin() ? '' : '<small>ผู้จัดเป็นคนจัดทีมและเลือกหัวหน้า</small>'}</div>`;
  }

  // Organizer: assign 10/12 players and pick the leaders. The Final pair is fixed by the
  // level rule, or each leader picks it in the draft from the players the rule allows.
  function startSetup() {
    const c = cup();
    setup = { side: {}, leaders: [null, null], query: '', test: !!c?.test };
    if (c?.teams)
      c.teams.forEach((team, s) => {
        team.forEach(p => (setup.side[p.id] = s));
        setup.leaders[s] = c.leaders[s];
      });
  }
  const members = s =>
    roster()
      .filter(p => setup.side[p.id] === s)
      .map(p => p.id);
  function finalState(s) {
    const ids = members(s),
      levels = ids.map(lvOf);
    if (ids.length < 2) return { ids, opts: null, pair: null };
    return { ids, opts: R.finalOptions(levels), pair: R.autoFinal(levels) };
  }
  function setupProblem() {
    const a = members(0),
      b = members(1);
    if (a.length !== b.length || !R.SIZES.includes(a.length))
      return 'ต้องมีทีมละ 5 หรือ 6 คนเท่ากัน (ตอนนี้ ' + a.length + ' : ' + b.length + ')';
    for (const s of [0, 1]) {
      if (!members(s).includes(setup.leaders[s])) return 'เลือกหัวหน้า' + SIDE[s] + 'ด้วย';
    }
    return '';
  }
  function setupView() {
    if (!setup) startSetup();
    if (!roster().length) {
      setTimeout(render, 1500); // the organizer's roster arrives with /api/state
      return '<div class="team-empty">กำลังโหลดรายชื่อ… (ต้องเข้าสู่ระบบผู้จัด)</div>';
    }
    const q = setup.query.trim().toLowerCase();
    const list = roster()
      .filter(
        p =>
          !q ||
          [p.name, p.thai].some(n =>
            String(n || '')
              .toLowerCase()
              .includes(q),
          ),
      )
      .map(
        p =>
          `<div class="team-pick-row"><span>${h(p.name)} <small>${h(p.thai || '')}</small></span><span class="lv">${h(p.lv)}</span><span class="team-pick-btns">${[
            0, 1,
          ]
            .map(
              s =>
                `<button type="button" class="${setup.side[p.id] === s ? 'on s' + s : ''}" data-tc="assign" data-id="${h(p.id)}" data-side="${s}" aria-pressed="${setup.side[p.id] === s}">${SIDE[s]}</button>`,
            )
            .join('')}</span></div>`,
      )
      .join('');
    const team = s => {
      const { ids, opts, pair } = finalState(s);
      const rows = ids
        .map(
          id =>
            `<div class="team-member"><button type="button" class="team-leader-btn ${setup.leaders[s] === id ? 'on' : ''}" data-tc="leader" data-id="${h(id)}" data-side="${s}" title="ตั้งเป็นหัวหน้า">👑</button><span>${h(roster().find(p => p.id === id)?.name)}</span><span class="lv">${h(lvOf(id))}</span></div>`,
        )
        .join('');
      let final = '<p class="hint">เลือกคนเข้าทีมก่อน</p>';
      if (opts) {
        const name = i => h(roster().find(p => p.id === ids[i])?.name);
        if (opts.need === 0)
          final = `<p>🔒 ${pair.map(name).join(' / ')} <small>ล็อกอัตโนมัติ (LV สูงสุด)</small></p>`;
        else
          final = `<p>${opts.fixed.length ? '🔒 ' + opts.fixed.map(name).join(' / ') + ' + ' : ''}หัวหน้าเลือก ${opts.need} คน จาก: <b>${opts.choose.map(name).join(', ')}</b> <small>(LV ${h(lvOf(ids[opts.choose[0]]))} · ผู้จัดไม่เห็นว่าเลือกใคร)</small></p>`;
      }
      return `<div class="team-col s${s}"><h4>${SIDE[s]} ทีม ${s ? 'B' : 'A'} <small>${ids.length} คน</small></h4>${rows || '<p class="hint">ยังไม่มีคน</p>'}<div class="team-final"><b>Final Showdown</b>${final}</div></div>`;
    };
    const problem = setupProblem();
    return `<div class="team-setup"><h3>จัดทีม <small>กด 🔵/🔴 ใส่คนเข้าทีม · 👑 = หัวหน้า</small></h3><div class="team-cols">${team(0)}${team(1)}</div><p class="hint">${h(problem || 'พร้อมแล้ว ✓')}</p><label class="team-test-toggle"><input type="checkbox" data-tc="test" ${setup.test ? 'checked' : ''}> 🧪 โหมดทดลอง <small>ลองครบทุกขั้นได้ แต่บันทึกเข้า Leaderboard ไม่ได้ และไม่แจ้งกลุ่ม LINE</small></label><button type="button" class="primary" data-tc="confirm" ${problem || busy ? 'disabled' : ''}>${setup.test ? '🧪 ยืนยันทีม · เริ่มดราฟ (ทดลอง)' : 'ยืนยันทีม · เริ่มดราฟ'}</button><p class="hint">${setup.test ? 'โหมดทดลอง: Badbot ไม่โพสต์และไม่แท็กใคร' : 'Badbot แท็กหัวหน้าทั้งสองคน การ์ดในกลุ่มไม่บอกคู่ Final'}</p><details class="team-roster" open><summary>รายชื่อก๊วน</summary><input type="search" data-tc="query" placeholder="🔍 ค้นหาชื่อ" value="${h(setup.query)}" aria-label="ค้นหาผู้เล่น"><div class="team-pick">${list}</div></details></div>`;
  }

  function teamsView(c) {
    return `<div class="team-cols">${[0, 1]
      .map(
        s =>
          `<div class="team-col s${s}"><h4>${h(teamLabel(c, s))}</h4>${c.teams[s]
            .map(
              p =>
                `<div class="team-member"><span>${p.id === c.leaders[s] ? '👑 ' : ''}${h(p.name)}</span></div>`,
            )
            .join('')}<div class="team-final">🔒 Final: ${finalText(c, s)}</div></div>`,
      )
      .join('')}</div>`;
  }
  // Before the reveal: the fixed pair, the leader's own pick, who may be picked (organizer
  // and that leader), or nothing at all (everyone else).
  function finalText(c, s) {
    if (c.finals?.[s]) return `<b>${h(pairText(c, s, c.finals[s]))}</b>`;
    if (c.side === s && c.myFinal)
      return `<b>${h(pairText(c, s, c.myFinal))}</b> <small>(ที่คุณเลือก)</small>`;
    const o = c.finalOptions?.[s];
    if (!o) return 'ล็อกแล้ว · เปิดพร้อมผลดราฟ 🤫';
    const names = list => list.map(i => h(nameIn(c, s, i))).join(', ');
    return `${o.fixed.length ? '<b>' + names(o.fixed) + '</b> + ' : ''}หัวหน้าเลือก ${o.need} จาก ${names(o.choose)} 🤫`;
  }
  function draftView(c) {
    const admin = isAdmin();
    let out = `<div class="team-status">${[0, 1]
      .map(
        s =>
          `<div class="${c.submitted[s] ? 'ok' : 'wait'}"><span>${h(teamLabel(c, s))}</span><span>${c.submitted[s] ? '✓ ส่งแล้ว' : '⏳ ยังไม่ส่ง'}</span>${admin && !c.submitted[s] && c.side !== s ? `<button type="button" class="secondary" data-tc="edit" data-side="${s}">✍️ กรอกแทน</button>` : ''}</div>`,
      )
      .join('')}</div>`;
    if (c.side !== null && c.side !== undefined && !editing)
      out += `<button type="button" class="primary" data-tc="edit" data-side="${c.side}">${c.submitted[c.side] ? '✏️ แก้ลำดับทีมฉัน' : '📝 เรียงคู่ทีมฉัน'}</button><p class="hint">แก้ได้จนกว่าผู้จัดจะกดเปิดผล</p>`;
    if (editing) out += editorView(c);
    if (admin) {
      const ready = c.submitted.every(Boolean);
      out += `<button type="button" class="primary" data-tc="reveal" ${ready && !busy ? '' : 'disabled'}>🎬 เปิดผลดราฟ${ready ? '' : ' (รอส่งครบ)'}</button><p class="hint">กดตอนเริ่มแข่งที่สนาม · กดแล้วล็อกถาวร · ผู้จัดไม่เห็นลำดับก่อนเปิด</p><button type="button" class="secondary" data-tc="redraft">↺ เริ่มดราฟใหม่ (ล้างทั้งสองฝั่ง แก้ทีมได้)</button>`;
    }
    return out;
  }
  function editorView(c) {
    const s = editing.side,
      final = editing.final,
      n = c.teams[s].length,
      o = c.finalOptions?.[s];
    // The leader (or the organizer filling in) picks the Final when the level rule leaves a choice.
    const picker =
      c.finals?.[s] || !o
        ? ''
        : `<div class="team-final team-final-choose"><b>เลือกคู่ Final Showdown</b><p>${o.fixed.length ? '🔒 ' + o.fixed.map(i => h(nameIn(c, s, i))).join(' / ') + ' + ' : ''}เลือก ${o.need} คน:</p><div class="team-final-pick">${o.choose
            .map(
              i =>
                `<label><input type="checkbox" data-tc="pick" data-i="${i}" ${editing.pick.includes(i) ? 'checked' : ''}> ${h(nameIn(c, s, i))}</label>`,
            )
            .join('')}</div></div>`;
    if (!final)
      return `<div class="team-editor s${s}"><h3>${h(teamLabel(c, s))} · เรียงคู่ลงแข่ง</h3>${picker}<p class="hint">เลือกคู่ Final ก่อน แล้วค่อยเรียงคู่ที่เหลือ</p><div class="actions"><button type="button" class="secondary" data-tc="cancel">ยกเลิก</button></div></div>`;
    const counts = Array(n).fill(0);
    for (const p of [...editing.order, final]) p.forEach(i => counts[i]++);
    const rows = editing.order
      .map(
        (p, k) =>
          `<div class="team-row"><span class="mno">M${k + 1}</span><span class="pair">${h(pairText(c, s, p))}</span><button type="button" data-tc="up" data-k="${k}" ${k ? '' : 'disabled'} aria-label="เลื่อนขึ้น">↑</button><button type="button" data-tc="down" data-k="${k}" ${k < editing.order.length - 1 ? '' : 'disabled'} aria-label="เลื่อนลง">↓</button></div>`,
      )
      .join('');
    return `<div class="team-editor s${s}"><h3>${h(teamLabel(c, s))} · เรียงคู่ลงแข่ง</h3>${picker}<p class="hint">ลำดับและคู่ Final ของอีกฝั่งยังเป็นความลับ 🤫</p>${rows}<div class="team-row final"><span class="mno">M${n === 5 ? 10 : 15}</span><span class="pair">🔒 ${h(pairText(c, s, final))}</span><b>FINAL</b></div><div class="team-quota">${counts.map((x, i) => `<span>${h(nameIn(c, s, i))} ${x} ✓</span>`).join('')}</div><div class="actions"><button type="button" class="primary" data-tc="submit" ${busy ? 'disabled' : ''}>ส่งลำดับ</button><button type="button" class="secondary" data-tc="shuffle">🎲 สุ่ม</button><button type="button" class="secondary" data-tc="cancel">ยกเลิก</button></div></div>`;
  }

  // Scoreboard + champion banner, and the finish buttons: redrawn on their own after each
  // score save (patchScores), so the score inputs are never rebuilt while someone types.
  function summaryHtml(c) {
    const r = R.result(c.matches);
    const score = `<div class="team-score"><div class="s0"><b>${r.wins[0]}</b><small>${h(teamLabel(c, 0))}<br>${r.points[0]} แต้ม</small></div><div class="vs">ชนะ<br>match</div><div class="s1"><b>${r.wins[1]}</b><small>${h(teamLabel(c, 1))}<br>${r.points[1]} แต้ม</small></div></div>`;
    let champ = '';
    if (r.winner !== null)
      champ = `<div class="team-champ"><div>🏆</div><h3>${h(teamLabel(c, r.winner))} แชมป์!</h3><p>ชนะ ${r.wins[r.winner]} – ${r.wins[1 - r.winner]}${r.byFinal ? ' · ตัดสินด้วย Final' : ''} · คะแนนรวม ${r.points[r.winner]} – ${r.points[1 - r.winner]}</p><p>🥇 ${h(c.teams[r.winner].map(p => p.name).join(' '))}<br>💩 ${h(c.teams[1 - r.winner].map(p => p.name).join(' '))}</p></div>`;
    return champ + score;
  }
  function finishHtml(c) {
    if (!isAdmin()) return '';
    const r = R.result(c.matches);
    // A test cup can only be cleared, never saved to the leaderboard.
    const finish = c.test
      ? `<button type="button" class="primary" data-tc="reset">🧪 จบการทดลอง (ล้างทิ้ง ไม่บันทึกผล)</button>`
      : r.complete
        ? `<button type="button" class="primary" data-tc="archive" ${busy ? 'disabled' : ''}>จบการแข่งขันและอัปเดต Leaderboard</button>`
        : '';
    return (
      finish +
      (c.test
        ? ''
        : '<button type="button" class="textbtn" data-tc="reset">ล้าง Team Cup นี้</button>')
    );
  }
  function revealedView(c) {
    const admin = isAdmin();
    const name = (k, team, slot, m) => {
      const s = team === 'a' ? 0 : 1,
        i = m[team][slot];
      const tag = m.subs?.[team]?.[slot] ? '<span class="sub-tag">แทน</span>' : '';
      const open = m.sa === '' && m.sb === '';
      if (subPick && subPick.match === k && subPick.team === team && subPick.slot === slot) {
        const options = c.teams[s]
          .map((p, j) => (m[team].includes(j) ? '' : `<option value="${j}">${h(p.name)}</option>`))
          .join('');
        return `<select data-tc="subpick" aria-label="เลือกคนลงแทน"><option value="">แทน ${h(nameIn(c, s, i))} ด้วย…</option>${options}</select>`;
      }
      return admin && open
        ? `<button type="button" class="team-name" data-tc="sub" data-k="${k}" data-team="${team}" data-slot="${slot}">${h(nameIn(c, s, i))}</button>${tag}`
        : `<span>${h(nameIn(c, s, i))}</span>${tag}`;
    };
    const rows = c.matches
      .map((m, k) => {
        const val = side =>
          admin
            ? `<input type="number" min="0" max="999" step="1" inputmode="numeric" value="${m[side]}" data-tc="score" data-k="${k}" data-side="${side}" aria-label="คะแนน${side === 'sa' ? 'ทีมแรก' : 'ทีมสอง'} match ${k + 1}">`
            : `<b>${m[side] === '' ? '–' : m[side]}</b>`;
        const won = R.played(m) ? (m.sa > m.sb ? 'wa' : 'wb') : '';
        return `<div class="team-match ${m.final ? 'final' : ''} ${won}" data-k="${k}"><span class="mno">${m.final ? '🔒' : 'M' + (k + 1)}</span><span class="na">${name(k, 'a', 0, m)} / ${name(k, 'a', 1, m)}</span>${val('sa')}<span>:</span>${val('sb')}<span class="nb">${name(k, 'b', 0, m)} / ${name(k, 'b', 1, m)}</span></div>`;
      })
      .join('');
    return `<div class="team-summary">${summaryHtml(c)}</div><div class="team-matches">${rows}</div>${admin ? '<p class="hint">แตะชื่อใน match ที่ยังไม่มีผลเพื่อเปลี่ยนตัว (เพื่อนร่วมทีมเท่านั้น) · Leaderboard นับตามคนที่ลงจริง</p>' : ''}<div class="team-finish">${finishHtml(c)}</div>`;
  }
  // After a score save: update everything but the inputs (whose element may hold focus).
  function patchScores() {
    const c = cup(),
      summary = box.querySelector('.team-summary');
    if (!c?.matches || !summary) return render();
    summary.innerHTML = summaryHtml(c);
    box.querySelector('.team-finish').innerHTML = finishHtml(c);
    c.matches.forEach((m, k) => {
      const row = box.querySelector(`.team-match[data-k="${k}"]`);
      const won = R.played(m) ? (m.sa > m.sb ? 'wa' : 'wb') : '';
      row?.classList.toggle('wa', won === 'wa');
      row?.classList.toggle('wb', won === 'wb');
    });
    const msg = box.querySelector('.team-msg');
    if (msg) msg.textContent = message;
  }

  // ---- actions ----
  function shuffle(list) {
    const a = list.map(p => [...p]);
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }
  async function archive() {
    const c = cup();
    const payload = {
      id: c.id,
      mode: 'team',
      teams: c.teams.map(t => t.map(p => p.name)),
      leaders: c.leaders.map((id, s) =>
        Math.max(
          0,
          c.teams[s].findIndex(p => p.id === id),
        ),
      ),
      matches: c.matches,
    };
    busy = true;
    message = 'กำลังบันทึกผลและอัปเดต Leaderboard…';
    render();
    try {
      await SenaCupHistory.sync(payload, {
        title: cupName + ' · Team',
        date: new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10),
        request: async (path, body) => {
          const r = await venueFetch(
              path,
              body
                ? {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(body),
                  }
                : { cache: 'no-store' },
            ),
            d = await r.json();
          if (!r.ok) throw Error(d.error);
          return d;
        },
      });
      busy = false;
      await post({ action: 'reset' });
      message = 'จบการแข่งขันแล้ว ✓ บันทึกประวัติและอัปเดต Leaderboard แล้ว';
      window.SenaLeaderboardReload?.();
    } catch (error) {
      message = error.message;
    } finally {
      busy = false;
      render();
    }
  }
  box.addEventListener('click', async e => {
    const b = e.target.closest('[data-tc]');
    if (!b || b.disabled || b.tagName === 'INPUT' || b.tagName === 'SELECT') return;
    const c = cup(),
      act = b.dataset.tc;
    if (act === 'refresh') {
      refreshing = true;
      message = '';
      render();
      await load();
      refreshing = false;
      return render();
    }
    if (act === 'assign') {
      const id = b.dataset.id,
        s = +b.dataset.side;
      if (setup.side[id] === s) delete setup.side[id];
      else setup.side[id] = s;
      for (const t of [0, 1]) if (setup.side[setup.leaders[t]] !== t) setup.leaders[t] = null;
    } else if (act === 'leader') setup.leaders[+b.dataset.side] = b.dataset.id;
    else if (act === 'confirm') {
      const teams = [members(0), members(1)];
      const ok = await post({
        action: 'setup',
        teams,
        leaders: setup.leaders,
        test: setup.test,
      });
      if (ok) setup = null;
      return;
    } else if (act === 'edit') {
      const s = +b.dataset.side,
        n = c.teams[s].length;
      const own = s === c.side && c.myOrder;
      const final = c.finals?.[s] || (own ? c.myFinal : null);
      const o = c.finalOptions?.[s];
      editing = {
        side: s,
        final,
        pick: final && o ? final.filter(i => o.choose.includes(i)) : [],
        order: own ? c.myOrder.map(p => [...p]) : final ? R.draftPairs(n, final) : R.pairs(n),
      };
    } else if (act === 'up' || act === 'down') {
      const k = +b.dataset.k,
        j = act === 'up' ? k - 1 : k + 1;
      [editing.order[k], editing.order[j]] = [editing.order[j], editing.order[k]];
    } else if (act === 'shuffle') editing.order = shuffle(editing.order);
    else if (act === 'cancel') editing = null;
    else if (act === 'submit') {
      const ok = await post({
        action: 'draft',
        side: editing.side,
        order: editing.order,
        ...(c.finals?.[editing.side] ? {} : { final: editing.final }),
      });
      if (ok) {
        editing = null;
        message = 'ส่งลำดับแล้ว ✓ แก้ได้จนกว่าผู้จัดจะกดเปิดผล';
      }
    } else if (act === 'reveal') {
      if (
        !(await window.SenaConfirm({
          title: 'เปิดผลดราฟเลยไหม?',
          message: 'เปิดแล้วล็อกลำดับคู่ถาวร ไม่สามารถย้อนกลับได้',
          confirmText: 'เปิดผลดราฟ',
          danger: true,
        }))
      )
        return;
      editing = null;
      await post({ action: 'reveal' });
      return;
    } else if (act === 'redraft') {
      if (
        !(await window.SenaConfirm({
          title: 'ล้างลำดับและกลับไปแก้ทีม?',
          message: 'ลำดับที่ส่งมาแล้วของทั้งสองทีมจะถูกล้าง',
          confirmText: 'ล้างลำดับและแก้ทีม',
          danger: true,
        }))
      )
        return;
      editing = null;
      setup = null;
      await post({ action: 'redraft' });
      return;
    } else if (act === 'sub')
      subPick = { match: +b.dataset.k, team: b.dataset.team, slot: +b.dataset.slot };
    else if (act === 'archive') {
      const r = R.result(c.matches);
      if (
        !(await window.SenaConfirm({
          title: 'บันทึกผลเข้า Leaderboard จริงไหม?',
          message: `${teamLabel(c, r.winner)} แชมป์ (ชนะ ${r.wins[r.winner]}–${r.wins[1 - r.winner]}${r.byFinal ? ' · ตัดสินด้วย Final' : ''})\n🥇/💩 จะขึ้นหน้าชื่อทุกคนทันที`,
          warning: '⚠️ บันทึกแล้วลบในเว็บไม่ได้',
          confirmText: 'บันทึกจบการแข่งขัน',
        }))
      )
        return;
      return archive();
    } else if (act === 'reset') {
      if (
        !(await window.SenaConfirm(
          c?.test
            ? {
                title: 'จบการทดลองและล้าง Team Cup นี้ทิ้ง?',
                message: 'ไม่มีอะไรถูกบันทึกเข้า Leaderboard',
                confirmText: 'ล้างการทดลอง',
                danger: true,
              }
            : {
                title: 'ล้าง Team Cup นี้ทั้งหมด?',
                message: 'ผลที่ยังไม่บันทึกจะหายไป',
                confirmText: 'ล้าง Team Cup',
                danger: true,
              },
        ))
      )
        return;
      setup = null;
      await post({ action: 'reset' });
      return;
    } else if (act === 'copy') {
      try {
        await navigator.clipboard.writeText(shareText);
        message = 'คัดลอกแล้ว ✓ ไปวางในกลุ่ม LINE ได้เลย';
      } catch {
        message = 'คัดลอกไม่สำเร็จ กดค้างที่ข้อความเพื่อคัดลอกเอง';
      }
    }
    render();
  });
  box.addEventListener('change', async e => {
    const t = e.target;
    if (t.dataset.tc === 'test') {
      setup.test = t.checked;
      return render();
    }
    if (t.dataset.tc === 'pick') {
      // Keep the latest `need` picks; the pairs to order are every pair but the Final.
      const c = cup(),
        o = c.finalOptions[editing.side],
        i = +t.dataset.i;
      const pick = editing.pick.filter(x => x !== i);
      if (t.checked) pick.push(i);
      editing.pick = pick.slice(-o.need);
      const next =
        editing.pick.length === o.need ? [...o.fixed, ...editing.pick].sort((x, y) => x - y) : null;
      const pool = editing.final ? [...editing.order, editing.final] : editing.order;
      editing.order = next ? pool.filter(p => R.pairKey(p) !== R.pairKey(next)) : pool;
      editing.final = next;
      render();
    } else if (t.dataset.tc === 'score') {
      const k = +t.dataset.k,
        v = t.value === '' ? '' : Number(t.value);
      if (v !== '' && (!Number.isInteger(v) || v < 0 || v > 999)) {
        message = 'คะแนนต้องเป็นจำนวนเต็ม 0–999';
        return render();
      }
      await saveScore(k, t.dataset.side, v);
    } else if (t.dataset.tc === 'subpick') {
      const pick = subPick;
      subPick = null;
      if (t.value === '') return render();
      await post({
        action: 'sub',
        match: pick.match,
        team: pick.team,
        slot: pick.slot,
        player: +t.value,
      });
    }
  });
  box.addEventListener('input', e => {
    if (e.target.dataset.tc !== 'query') return;
    setup.query = e.target.value;
    const at = e.target.selectionStart;
    render();
    const input = box.querySelector('[data-tc="query"]');
    input?.focus();
    input?.setSelectionRange(at, at);
  });

  document.querySelector('[data-tab="cup"]')?.addEventListener('click', () => {
    if (!editing && !setup) load();
  });
  window.addEventListener(
    'focus',
    () => !cupSection.hidden && mode === 'team' && !editing && !setup && load(),
  );
  if (!cupSection.hidden) load();
})();
