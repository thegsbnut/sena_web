(() => {
  const section = document.querySelector('#leaderboard');
  document
    .querySelector('#historyForm')
    .addEventListener(
      'input',
      () => (document.querySelector('#historyEditor').dataset.dirty = '1'),
    );
  let data = { history: [], standings: [], canEdit: false },
    editing = null,
    draft = null,
    busy = false,
    picked = [];
  const today = () =>
    new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Bangkok',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  const status = text => {
    document.querySelector('#leaderboardStatus').textContent = text;
    document.querySelector('#historyFormStatus').textContent = text;
  };
  const nameOf = team => team.join(' / ');
  const JSON_HEADERS = { 'Content-Type': 'application/json' };
  async function postBoard(body) {
    const response = await venueFetch('/api/leaderboard', {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify(body),
      }),
      result = await response.json();
    if (!response.ok) throw Object.assign(Error(result.error), { code: result.code, result });
    return result;
  }
  const askConfirm = opts =>
    window.SenaConfirm
      ? window.SenaConfirm(opts)
      : Promise.resolve(
          confirm([opts.title, opts.message, opts.warning].filter(Boolean).join('\n')),
        );

  // Saving a cup asks the server to check the names. A spelling it has never seen is
  // usually a typo of a known player (Bo/Beau): offer the close names to swap in, or
  // confirm it is a new / former player. The swap edits the teams in place, so the
  // live Cup and the history form keep the corrected name too.
  async function saveCup(body) {
    try {
      return await postBoard({ ...body, checkNames: true });
    } catch (error) {
      if (error.code !== 'UNKNOWN_NAMES') throw error;
      for (const { name, suggestions } of error.result.unknown) {
        let pick = null;
        for (const suggestion of suggestions) {
          if (
            await askConfirm({
              title: `หมายถึง “${suggestion}” หรือไม่?`,
              message: `“${name}” ไม่อยู่ในรายชื่อ\nกดยืนยันเพื่อเปลี่ยนเป็น ${suggestion}`,
              confirmText: `ใช้ชื่อ ${suggestion}`,
              cancelText: 'ไม่ใช่',
            })
          ) {
            pick = suggestion;
            break;
          }
        }
        if (pick)
          for (const team of body.cup.teams)
            team.forEach((value, i) => value === name && (team[i] = pick));
        else if (
          !(await askConfirm({
            title: `บันทึก “${name}” เป็นชื่อใหม่?`,
            message: 'ไม่พบชื่อนี้ในรายชื่อปัจจุบัน',
            confirmText: 'บันทึกชื่อนี้',
          }))
        )
          throw Error('ยังไม่ได้บันทึก — แก้ชื่อ “' + name + '” ให้ตรงกับรายชื่อก่อน');
      }
      return await postBoard({ ...body, checkNames: true, acceptUnknown: true });
    }
  }
  const changeText = value =>
    value === 'NEW'
      ? 'NEW'
      : value === null || value === 0
        ? '—'
        : value > 0
          ? '↑ ' + value
          : '↓ ' + Math.abs(value);
  function draw() {
    const rows = data.standings;
    const meKey = data.me ? data.me.trim().toLowerCase() : '';
    document.querySelector('#leaderboardRows').innerHTML = rows
      .map(p => {
        const isMe = Boolean(meKey) && p.name.trim().toLowerCase() === meKey;
        return `<tr${isMe ? ' class="is-me"' : ''}><td class="rank-${p.position}">${p.position}</td><th scope="row">${esc(p.name)}${isMe ? ' <span class="me-tag">คุณ</span>' : ''}</th><td>${p.played}</td><td>${p.w}</td><td>${p.l}</td><td>${p.pf}</td><td>${p.pa}</td><td>${p.diff > 0 ? '+' : ''}${p.diff}</td><td>${p.winPercent.toFixed(2)}%</td><td>${p.crown || '—'}</td><td>${p.poo || '—'}</td><td class="${typeof p.change === 'number' ? (p.change > 0 ? 'up' : p.change < 0 ? 'down' : '') : ''}">${esc(changeText(p.change))}</td></tr>`;
      })
      .join('');
    document.querySelector('#manualHistory').hidden = !data.canEdit;
    document.querySelector('#cupArchiveHint').textContent = data.canEdit
      ? 'กรอกคะแนนครบ แล้วกดจบการแข่งขันเพื่อบันทึกประวัติและอัปเดต Leaderboard ได้ทันที ไม่ต้องกดบันทึกออนไลน์'
      : 'ผู้จัดที่เข้าสู่ระบบสามารถบันทึกจบการแข่งขันได้';
    document.querySelector('#archiveCup').hidden = !data.canEdit;
    document.querySelector('#historyList').innerHTML = data.history.length
      ? data.history
          .slice()
          .reverse()
          .map(c => {
            if (c.mode === 'team') return teamHistoryCard(c, esc, nameOf);
            const standings = Sena.standings(c.teams, c.matches);
            // Same tie rule as the leaderboard crowns: 🥇 = champion team, 💩 = last place team.
            const medals = Sena.cupAwards(c);
            const byMedal = badge =>
              c.teams
                .flat()
                .filter(n => medals.get(String(n).trim().toLowerCase()) === badge)
                .map(esc)
                .join(' / ');
            const champ = byMedal('🥇'),
              last = byMedal('💩');
            const awards =
              champ || last
                ? `<p class="cup-awards">${champ ? `<span>👑 แชม: <b>${champ}</b></span>` : ''}${last ? `<span>💩 อุนจิ: <b>${last}</b></span>` : ''}</p>`
                : '';
            return `<article class="panel"><div class="sectionhead"><h2>${esc(c.title)}</h2><span>${esc(c.date)}</span></div>${awards}<p class="hint">${c.inBaseline ? 'รวมอยู่ในยอดตั้งต้นแล้ว' : 'นับเพิ่มในสถิติสะสม'} · ${c.matches.length} เกม</p><details><summary>ดูอันดับและคะแนน</summary><ol>${standings.map(row => `<li>${esc(row.name)} · ชนะ ${row.w} · แต้ม ${row.pf}–${row.pa}</li>`).join('')}</ol>${c.matches.map((m, i) => `<p>เกม ${i + 1} · ${esc(nameOf(c.teams[m.a]))} <b>${m.sa} : ${m.sb}</b> ${esc(nameOf(c.teams[m.b]))}</p>`).join('')}</details>${data.canEdit ? `<button class="secondary" data-edit-history="${esc(c.id)}">แก้ไขรายการนี้</button>` : ''}</article>`;
          })
          .join('')
      : activeClub === '88'
        ? '<div class="panel">ยังไม่มีประวัติ 88 Cup • เริ่มบันทึกการแข่งขันแรกได้เลย</div>'
        : '<div class="panel">ยังไม่มีผลแยกรายการ • สถิติจากภาพเก็บเป็นยอดสะสมตั้งต้นแล้ว</div>';
  }
  let loading = null;
  window.SenaLeaderboardReload = () => load().catch(error => status(error.message));
  function load() {
    if (loading) return loading;
    if (!window.SenaLeaderboardSnapshot) status('กำลังโหลดสถิติ…');
    loading = (async () => {
      try {
        const res = await venueFetch('/api/leaderboard', { cache: 'no-store' }),
          body = await res.json();
        if (!res.ok) throw Error(body.error);
        data = body;
        draw();
        window.SenaLeaderboardSnapshot = {
          history: data.history,
          standings: data.standings,
          me: data.me || null,
        };
        window.dispatchEvent(
          new CustomEvent('sena:leaderboard', { detail: window.SenaLeaderboardSnapshot }),
        );
        // Loaded fine: no caption (the line only shows progress and errors).
        status('');
      } finally {
        loading = null;
      }
    })();
    return loading;
  }
  function openEditor(record = null, current = false) {
    if (!data.canEdit) return;
    window.dispatchEvent(new CustomEvent('sena:board-tab', { detail: 'history' }));
    editing = record;
    draft = record ? structuredClone(record) : current ? structuredClone(state.cup) : null;
    const form = document.querySelector('#historyForm');
    form.reset();
    form.elements.title.value = record?.title || cupName;
    form.elements.date.value = record?.date || today();
    form.elements.inBaseline.checked = record?.inBaseline || false;
    form.elements.inBaseline.closest('label').hidden = activeClub === '88';
    form.elements.teams.value = draft ? draft.teams.map(nameOf).join('\n') : '';
    document.querySelector('#historyEditor').hidden = false;
    document.querySelector('#historyEditor').dataset.dirty = '0';
    picked = [];
    renderPicker();
    renderScoreEditor();
    document.querySelector('#historyFormStatus').textContent =
      'เลือกคู่ → สร้างช่องคะแนน → กรอกคะแนนครบ → บันทึกจบการแข่งขัน';
    form.elements.title.focus();
  }
  function renderPicker() {
    const form = document.querySelector('#historyForm'),
      teams = SenaHistoryForm.parseTeams(form.elements.teams.value);
    const used = new Set(teams.flat().map(n => n.toLowerCase()));
    picked = picked.filter(n => !used.has(n.toLowerCase()));
    const pool = new Map();
    for (const name of [
      ...state.players.map(p => p.name),
      ...data.standings.map(p => p.name),
      ...data.history.flatMap(c => c.teams.flat()),
      ...teams.flat(),
    ])
      if (!pool.has(name.toLowerCase())) pool.set(name.toLowerCase(), name);
    const search = document.querySelector('#historyPlayerSearch').value.trim().toLowerCase();
    document.querySelector('#historyPlayerPicker').innerHTML =
      [...pool.values()]
        .filter(n => n.toLowerCase().includes(search))
        .map(name => {
          const taken = used.has(name.toLowerCase()),
            selected = picked.includes(name);
          return `<button type="button" class="${selected ? 'primary' : 'secondary'}" data-history-player="${esc(name)}" aria-pressed="${selected}" ${taken ? 'disabled' : ''}>${esc(name)}${taken ? ' ✓' : ''}</button>`;
        })
        .join('') ||
      '<p class="hint">ไม่พบรายชื่อ • เพิ่มผู้เล่นในก๊วน หรือเปิดช่องพิมพ์ผู้เล่นเก่าด้านล่าง</p>';
    document.querySelector('#historyPickStatus').textContent = picked.length
      ? picked.join(' + ')
      : 'เลือกผู้เล่น 2 คนเพื่อเพิ่มคู่';
    document.querySelector('#addHistoryPair').disabled = picked.length !== 2;
    document.querySelector('#historyPairList').innerHTML = teams
      .map(
        (team, i) =>
          `<p><b>คู่ ${i + 1} · ${esc(nameOf(team))}</b> <button type="button" class="secondary" data-remove-history-pair="${i}" aria-label="นำคู่ ${i + 1} ออก">นำคู่นี้ออก</button></p>`,
      )
      .join('');
  }
  function changeTeams(teams) {
    document.querySelector('#historyForm').elements.teams.value = teams.map(nameOf).join('\n');
    document.querySelector('#historyEditor').dataset.dirty = '1';
    renderPicker();
    status(
      draft
        ? 'รายชื่อทีมเปลี่ยนแล้ว กดสร้างช่องคะแนนใหม่ก่อนบันทึก'
        : 'เพิ่มครบอย่างน้อย 2 คู่ แล้วกดสร้างช่องคะแนน',
    );
  }
  document.querySelector('#historyPlayerSearch').oninput = renderPicker;
  document.querySelector('#historyPlayerPicker').onclick = event => {
    const name = event.target.closest('[data-history-player]')?.dataset.historyPlayer;
    if (!name) return;
    if (picked.includes(name)) picked = picked.filter(n => n !== name);
    else if (picked.length < 2) picked.push(name);
    renderPicker();
  };
  document.querySelector('#addHistoryPair').onclick = () => {
    if (picked.length !== 2) return;
    const teams = SenaHistoryForm.parseTeams(
      document.querySelector('#historyForm').elements.teams.value,
    );
    if (teams.length >= 20) return status('เพิ่มได้สูงสุด 20 คู่ต่อรายการ');
    teams.push([...picked]);
    picked = [];
    changeTeams(teams);
  };
  document.querySelector('#historyPairList').onclick = event => {
    const button = event.target.closest('[data-remove-history-pair]');
    if (!button) return;
    const teams = SenaHistoryForm.parseTeams(
      document.querySelector('#historyForm').elements.teams.value,
    );
    teams.splice(Number(button.dataset.removeHistoryPair), 1);
    changeTeams(teams);
  };
  document.querySelector('#historyForm').elements.teams.addEventListener('input', renderPicker);
  function renderScoreEditor() {
    document.querySelector('#historyScores').innerHTML = draft
      ? draft.matches
          .map(
            (m, i) =>
              `<div class="cupmatch"><span>เกม ${i + 1} · ${esc(nameOf(draft.teams[m.a]))}</span><input type="number" min="0" max="999" required data-history-score="${i}" data-side="sa" aria-label="คะแนนทีมแรกเกม ${i + 1}" value="${m.sa}"><span>:</span><input type="number" min="0" max="999" required data-history-score="${i}" data-side="sb" aria-label="คะแนนทีมสองเกม ${i + 1}" value="${m.sb}"><span>${esc(nameOf(draft.teams[m.b]))}</span></div>`,
          )
          .join('')
      : '';
  }
  document
    .querySelector('[data-tab="leaderboard"]')
    .addEventListener('click', () => load().catch(e => status(e.message)));
  // The refresh icon lives inside the <summary>: keep the click from folding the stats panel.
  document.querySelector('#leaderboardRefresh').onclick = event => {
    event?.preventDefault?.();
    event?.stopPropagation?.();
    load().catch(e => status(e.message));
  };
  document.querySelector('#manualHistory').onclick = () => openEditor();
  document.querySelector('#historyList').onclick = e => {
    const id = e.target.dataset.editHistory;
    if (id) openEditor(data.history.find(c => c.id === id));
  };
  document.querySelector('#cancelHistory').onclick = () => {
    document.querySelector('#historyEditor').hidden = true;
    document.querySelector('#historyEditor').dataset.dirty = '0';
  };
  document.querySelector('#buildHistoryScores').onclick = async () => {
    const teams = SenaHistoryForm.parseTeams(
      document.querySelector('#historyForm').elements.teams.value,
    );
    if (
      teams.length < 2 ||
      teams.length > 20 ||
      teams.some(t => t.length !== 2 || t.some(n => !n)) ||
      new Set(teams.flat().map(n => n.toLowerCase())).size !== teams.flat().length
    )
      return status('กรอก 2–20 ทีม ชื่อไม่ซ้ำ ทีมละ 2 คน คั่นด้วย /');
    if (
      draft &&
      !(await askConfirm({
        title: 'สร้างช่องคะแนนใหม่?',
        message: 'คะแนนที่กำลังแก้ในแบบฟอร์มนี้จะถูกล้าง',
        confirmText: 'สร้างช่องคะแนนใหม่',
        danger: true,
      }))
    )
      return;
    draft = { teams, matches: Sena.roundRobin(teams) };
    renderScoreEditor();
    status(
      'สร้างช่องคะแนนแล้ว กรอกคะแนนให้ครบ ' +
        draft.matches.length +
        ' เกม แล้วกดบันทึกจบการแข่งขัน',
    );
  };
  document.querySelector('#viewCupLeaderboard').onclick = () =>
    document.querySelector('[data-tab="leaderboard"]').click();
  document.querySelector('#archiveCup').onclick = async () => {
    if (busy || cloudBusy) return;
    const button = document.querySelector('#archiveCup'),
      hint = document.querySelector('#cupArchiveHint');
    busy = true;
    cloudBusy = true;
    button.disabled = true;
    document.querySelector('#cup').inert = true;
    try {
      if (!state.cup) throw Error('ยังไม่มีตารางการแข่งขัน');
      const cup = structuredClone(state.cup);
      for (const input of document.querySelectorAll('#cupResults input[data-match]'))
        cup.matches[Number(input.dataset.match)][input.dataset.side] =
          input.value === '' ? '' : Number(input.value);
      if (!SenaCupHistory.complete(cup))
        throw Error(
          'กรอกคะแนนให้ครบทุกเกม เป็นจำนวนเต็ม 0–999 และไม่เสมอ แล้วกดจบการแข่งขันอีกครั้ง',
        );
      hint.textContent = 'กำลังบันทึกผลการแข่งขันและอัปเดต Leaderboard…';
      await SenaCupHistory.ensureId(cup);
      // Keep the same id locally for safe retries, even when online-state Save is skipped.
      state.cup = cup;
      save();
      await SenaCupHistory.sync(cup, {
        title: cupName,
        date: today(),
        request: async (path, body) => {
          if (body) return saveCup(body);
          const response = await venueFetch(path, { cache: 'no-store' });
          const result = await response.json();
          if (!response.ok) throw Error(result.error);
          return result;
        },
      });
      renderCup();
      refreshAwards();
      cloudStatus(
        'ประวัติและ Leaderboard บันทึกออนไลน์แล้ว ✓ • ปุ่มบันทึกออนไลน์ใช้แชร์รายชื่อและตารางปัจจุบันเพิ่มเติม',
      );
      try {
        await load();
        hint.textContent =
          'จบการแข่งขันแล้ว ✓ บันทึกประวัติและอัปเดต Leaderboard แล้ว กด “ดู Leaderboard” ได้เลย';
      } catch {
        hint.textContent =
          'บันทึกประวัติแล้ว ✓ แต่โหลดตารางล่าสุดไม่สำเร็จ กดดู Leaderboard เพื่อลองโหลดอีกครั้ง';
      }
    } catch (error) {
      hint.textContent = error.message;
    } finally {
      busy = false;
      cloudBusy = false;
      button.disabled = false;
      document.querySelector('#cup').inert = false;
      hint.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  };
  document.querySelector('#historyForm').onsubmit = async event => {
    event.preventDefault();
    if (busy) return;
    if (!draft) return status('กดสร้างช่องคะแนนก่อนบันทึก');
    const form = event.target;
    if (!SenaHistoryForm.sameTeams(form.elements.teams.value, draft.teams))
      return status('แก้รายชื่อแล้ว กรุณาสร้างช่องคะแนนใหม่');
    const matches = draft.matches.map(m => ({ ...m }));
    for (const input of form.querySelectorAll('[data-history-score]'))
      matches[Number(input.dataset.historyScore)][input.dataset.side] =
        input.value === '' ? '' : Number(input.value);
    if (
      matches.some(
        m =>
          !Number.isInteger(m.sa) ||
          !Number.isInteger(m.sb) ||
          m.sa < 0 ||
          m.sb < 0 ||
          m.sa > 999 ||
          m.sb > 999 ||
          m.sa === m.sb,
      )
    )
      return status('กรอกคะแนนครบทุกเกม เป็นจำนวนเต็ม 0–999 และไม่เสมอ');
    const cup = {
      title: form.elements.title.value,
      date: form.elements.date.value,
      inBaseline: form.elements.inBaseline.checked,
      teams: draft.teams,
      matches,
    };
    busy = true;
    const button = form.querySelector('[type="submit"]');
    button.disabled = true;
    status('กำลังบันทึกประวัติออนไลน์…');
    try {
      if (!draft.id) draft.id = SenaHistoryForm.newId();
      const id = editing?.id || draft.id;
      await saveCup({ id, revision: editing?.revision || 0, cup });
      document.querySelector('#historyEditor').hidden = true;
      document.querySelector('#historyEditor').dataset.dirty = '0';
      try {
        await load();
        status(
          cup.inBaseline
            ? 'บันทึกประวัติแล้ว ✓ รายการนี้รวมในยอดตั้งต้นแล้ว จึงไม่บวกสถิติซ้ำ'
            : 'บันทึกประวัติและคำนวณยอดสะสมแล้ว ✓',
        );
      } catch {
        status('บันทึกประวัติแล้ว แต่โหลดตารางล่าสุดไม่สำเร็จ กดปุ่ม ↻ ในกรอบสถิติสะสมอีกครั้ง');
      }
      document
        .querySelector('#leaderboardStatus')
        .scrollIntoView({ block: 'center', behavior: 'smooth' });
    } catch (error) {
      status(error.message);
    } finally {
      busy = false;
      button.disabled = false;
    }
  };
  document
    .querySelector('#historyForm')
    .addEventListener(
      'invalid',
      event => status('กรอกข้อมูลให้ครบ: ' + event.target.validationMessage),
      true,
    );
  if (!section.hidden) load().catch(e => status(e.message));
})();
// A Team Cup in the history list: champion team, wins and the Final. Its scores are fixed
// in the Cup page before saving, so there is no edit button (the manual form is Duo only).
function teamHistoryCard(c, esc, nameOf) {
  const r = SenaTeamCup.result(c.matches),
    label = t => 'ทีม ' + c.teams[t][c.leaders?.[t] ?? 0];
  const pair = (t, p) => nameOf(p.map(i => c.teams[t][i]));
  const awards =
    r.winner === null
      ? ''
      : `<p class="cup-awards"><span>👑 แชม: <b>${esc(c.teams[r.winner].join(' / '))}</b></span><span>💩 อุนจิ: <b>${esc(c.teams[1 - r.winner].join(' / '))}</b></span></p>`;
  const summary = `${esc(label(0))} ชนะ ${r.wins[0]} – ${r.wins[1]} ${esc(label(1))}${r.byFinal ? ' · ตัดสินด้วย Final' : ''} · แต้มรวม ${r.points[0]}–${r.points[1]}`;
  return `<article class="panel"><div class="sectionhead"><h2>${esc(c.title)} <small class="team-cup-tag">Team</small></h2><span>${esc(c.date)}</span></div>${awards}<p class="hint">${c.inBaseline ? 'รวมอยู่ในยอดตั้งต้นแล้ว' : 'นับเพิ่มในสถิติสะสม'} · ${c.matches.length} match</p><details><summary>ดูผลแต่ละ match</summary><p>${summary}</p>${c.matches.map((m, i) => `<p>${m.final ? '🔒 Final' : 'M' + (i + 1)} · ${esc(pair(0, m.a))} <b>${m.sa} : ${m.sb}</b> ${esc(pair(1, m.b))}</p>`).join('')}</details></article>`;
}
