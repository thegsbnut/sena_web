(() => {
  const box = document.querySelector('#lvSuggestBox');
  if (!box) return;

  const html = s =>
    String(s ?? '').replace(
      /[&<>"']/g,
      c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
    );
  const fmtLv = v => (Number.isInteger(v) ? v.toFixed(1) : String(v));
  const fmtSigned = (v, digits = 1) => `${v >= 0 ? '+' : ''}${Number(v).toFixed(digits)}`;
  const fmtDate = iso => {
    if (!iso) return '';
    try {
      return new Date(iso).toLocaleDateString('th-TH', { day: 'numeric', month: 'short' });
    } catch {
      return '';
    }
  };

  let data = null;
  let busy = false;
  let statusText = '';
  let statusError = false;
  let lastSeenRevision = -1;

  function setTabBadge(count) {
    const tab = document.querySelector('[data-tab="roster"]');
    if (!tab) return;
    if (count > 0) tab.setAttribute('data-lv-badge', count > 99 ? '99+' : String(count));
    else tab.removeAttribute('data-lv-badge');
  }

  function render({ autoToggle = false } = {}) {
    if (typeof cloudEditable === 'undefined' || !cloudEditable || !data) {
      box.hidden = true;
      box.open = false;
      setTabBadge(0);
      return;
    }

    const pending = Array.isArray(data.pending) ? data.pending : [];
    const history = Array.isArray(data.history) ? data.history : [];
    const count = pending.length;

    box.hidden = false;
    setTabBadge(count);

    // Collapsible UX: collapsed by default when empty so roster stays clean;
    // auto-expands whenever there are pending suggestions (initial scan or after Cup finishes).
    if (autoToggle) {
      box.open = count > 0;
    }

    const cupLabel = data.lastCup?.title
      ? `คำนวณหลัง ${data.lastCup.title} (เทียบ LV คู่หู/คู่แข่ง)`
      : 'คำนวณจากประวัติ Cup (เทียบ LV คู่หู/คู่แข่ง)';

    const cardsHtml = count
      ? `<div class="lv-suggest-list">${pending
          .map(item => {
            const up = item.delta > 0;
            const cls = up ? 'is-up' : 'is-down';
            const arrow = up ? '▲' : '▼';
            const deltaText = `${arrow} ${item.delta > 0 ? '+' : ''}${fmtLv(item.delta)}`;
            const s = item.stats || {};
            const statLine = `${s.played || 0} เกม · ชนะ ${s.wins || 0} (คาด ${Number(s.expected || 0).toFixed(1)} · ${fmtSigned(s.over || 0, 1)}) · แต้มต่าง ${fmtSigned(s.avgDiff || 0, 1)}/เกม`;
            return `<article class="lv-suggest-card">
              <div class="lv-suggest-card-head">
                <span class="lv-suggest-name">${html(item.name)}</span>
                <span class="lv-delta-badge ${cls}">${html(deltaText)}</span>
              </div>
              <div class="lv-suggest-transition">LV ${html(fmtLv(item.currentLv))} → <span class="${cls}">${html(fmtLv(item.suggestedLv))}</span></div>
              <p class="lv-suggest-stats">${html(statLine)}</p>
              <div class="lv-suggest-actions">
                <button type="button" class="lv-btn-approve" data-lv-action="approve" data-player-id="${html(item.playerId)}"${busy ? ' disabled' : ''}>✓ อนุมัติ</button>
                <button type="button" class="lv-btn-reject" data-lv-action="reject" data-player-id="${html(item.playerId)}"${busy ? ' disabled' : ''}>✕ ไม่ปรับ</button>
              </div>
            </article>`;
          })
          .join('')}</div>`
      : `<p class="lv-suggest-empty">ยังไม่มีผู้เล่นที่เข้าเกณฑ์ปรับ LV เพิ่มเติม — ระบบจะคำนวณให้อัตโนมัติอีกครั้งเมื่อจบ Cup ถัดไป</p>`;

    const historyHtml = history.length
      ? `<details class="lv-history"><summary>ประวัติการปรับ LV (${history.length})</summary><ul class="lv-history-list">${history
          .slice(0, 15)
          .map(h => {
            const approved = h.decision === 'approved';
            const tag = approved
              ? `<span class="lv-history-tag is-approved">✓ อนุมัติ ${html(fmtLv(h.fromLv))} → ${html(fmtLv(h.toLv))}</span>`
              : `<span class="lv-history-tag is-rejected">✕ ไม่ปรับ (คง ${html(fmtLv(h.fromLv))})</span>`;
            const meta = [h.cupTitle, fmtDate(h.decidedAt)].filter(Boolean).join(' · ');
            return `<li><span><b>${html(h.name)}</b> ${tag}</span><span>${html(meta)}</span></li>`;
          })
          .join('')}</ul></details>`
      : '';

    box.innerHTML = `<summary class="lv-suggest-summary">
        <span class="lv-suggest-title"><span class="lv-suggest-caret">▸</span>แนะนำปรับ LV หลัง Cup</span>
        <span class="lv-suggest-pill${count ? '' : ' is-empty'}">${count ? `เฉพาะผู้จัด · รอตรวจ ${count}` : 'ไม่มีรายการรอตรวจ'}</span>
      </summary>
      <p class="lv-suggest-sub">${html(cupLabel)}</p>
      ${statusText ? `<p class="lv-suggest-status${statusError ? ' is-error' : ''}" role="status">${html(statusText)}</p>` : ''}
      ${cardsHtml}
      ${historyHtml}`;
  }

  async function loadSuggestions({ forceAutoToggle = false } = {}) {
    if (typeof cloudEditable === 'undefined' || !cloudEditable) {
      data = null;
      render({ autoToggle: true });
      return;
    }
    try {
      const res = await venueFetch('/api/lv-suggestions', { cache: 'no-store' });
      if (!res.ok) return;
      const next = await res.json();
      const changed = next.revision !== lastSeenRevision;
      lastSeenRevision = next.revision;
      data = next;
      render({ autoToggle: forceAutoToggle || changed });
    } catch {
      // Non-blocking: roster tab still works even if suggestion fetch fails.
    }
  }

  async function decide(action, playerId) {
    if (busy || !data) return;
    busy = true;
    statusText = '';
    statusError = false;
    render();
    try {
      const res = await venueFetch('/api/lv-suggestions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, playerId, revision: data.revision }),
      });
      const result = await res.json();
      if (!res.ok) throw Error(result.error || 'ดำเนินการไม่สำเร็จ');
      data = { ...result.state, revision: result.revision };
      lastSeenRevision = result.revision;

      if (action === 'approve' && result.updatedPlayer) {
        if (typeof state !== 'undefined' && Array.isArray(state.players)) {
          const target = state.players.find(p => p.id === result.updatedPlayer.id);
          if (target) target.lv = result.updatedPlayer.lv;
        }
        if (typeof result.clubRevision === 'number' && typeof cloudRevision !== 'undefined') {
          cloudRevision = result.clubRevision;
        }
        if (typeof renderRoster === 'function') renderRoster();
        if (typeof renderPlayers === 'function') renderPlayers();
        statusText = `อนุมัติแล้ว ✓ ปรับ LV ของ ${result.updatedPlayer.name} เป็น ${fmtLv(result.updatedPlayer.lv)}`;
      } else {
        statusText = 'บันทึกว่าไม่ปรับ LV แล้ว ✓';
      }

      // Collapse automatically once the last pending item is resolved.
      const remaining = (data.pending || []).length;
      render({ autoToggle: remaining === 0 });
    } catch (error) {
      statusText = error.message;
      statusError = true;
      render();
      // If stale revision, refresh quietly so the admin can retry.
      if (error.message.includes('เปลี่ยนแปลงแล้ว')) loadSuggestions();
    } finally {
      busy = false;
      render();
    }
  }

  box.addEventListener('click', event => {
    const btn = event.target.closest('[data-lv-action]');
    if (!btn) return;
    decide(btn.dataset.lvAction, btn.dataset.playerId);
  });

  window.SenaLvSuggestionsReload = opts => loadSuggestions(opts);

  window.addEventListener('sena:cloud', () => {
    statusText = '';
    statusError = false;
    loadSuggestions({ forceAutoToggle: true });
  });

  // Whenever leaderboard reloads (including right after a Cup finishes), refresh suggestions
  // so newly computed recommendations expand automatically.
  window.addEventListener('sena:leaderboard', () => {
    if (typeof cloudEditable !== 'undefined' && cloudEditable) loadSuggestions();
  });

  // If cloudLoad already completed before this script ran, load immediately.
  if (typeof cloudEditable !== 'undefined' && cloudEditable) {
    loadSuggestions({ forceAutoToggle: true });
  }
})();
