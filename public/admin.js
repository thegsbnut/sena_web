const statusEl = document.querySelector('#status');
const mainEl = document.querySelector('#adminMain');
const healthSection = document.querySelector('#adminHealth');
const healthContent = document.querySelector('#healthContent');
const healthMessage = document.querySelector('#healthMessage');

const esc = s =>
  String(s ?? '').replace(
    /[&<>"']/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );

const fmtMb = bytes => ((Number(bytes) || 0) / 1e6).toFixed(1);
const fmtTime = ms => {
  if (!ms) return '-';
  try {
    return (
      new Intl.DateTimeFormat('th-TH', {
        timeZone: 'Asia/Bangkok',
        day: 'numeric',
        month: 'short',
        year: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      }).format(new Date(ms)) + ' น.'
    );
  } catch {
    return new Date(ms).toISOString();
  }
};
const fmtAge = minutes => {
  if (minutes == null) return '';
  if (minutes < 60) return `${minutes} นาที`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} ชม.`;
  return `${Math.floor(hours / 24)} วัน`;
};

function showHealthMessage(text, isError = false) {
  if (!healthMessage) return;
  healthMessage.hidden = !text;
  healthMessage.textContent = text || '';
  healthMessage.className = 'health-msg' + (isError ? ' is-error' : '');
}

let healthBusy = false;
let healthLoaded = false;

function renderHealth(data) {
  if (!healthContent) return;
  const warnCount = (data.alerts || []).filter(a => a.level === 'warn').length;
  const bannerClass = warnCount ? 'health-banner is-warn' : 'health-banner';
  const bannerIcon = warnCount ? '⚠️' : '✅';
  const bannerText = warnCount ? `พบจุดที่ควรตรวจสอบ ${warnCount} รายการ` : 'ระบบทำงานปกติทั้งหมด';

  const storagePct = Math.min(100, Number(data.storage?.pct || 0));
  const storageWarn = storagePct >= 80;
  const slipIssues = [...(data.slipChecks?.stuckPending || []), ...(data.slipChecks?.errors || [])];
  const holidayStatus = data.holidays?.status || 'ok';
  const holidayBadge =
    holidayStatus === 'expired'
      ? '<span class="health-badge is-err">หมดช่วงแล้ว</span>'
      : holidayStatus === 'warn'
        ? `<span class="health-badge is-warn">เหลือ ${esc(data.holidays.daysRemaining)} วัน</span>`
        : '<span class="health-badge is-ok">ปกติ</span>';

  const prunable = data.prune?.prunable || { slips: 0, bytes: 0 };
  const prunableText = prunable.slips
    ? `มี ${prunable.slips} รูป (${fmtMb(prunable.bytes)} MB) ที่ครบกำหนดลบได้ตอนนี้`
    : 'ยังไม่มีสลิปเก่าที่ครบกำหนดลบ (cron ลบอัตโนมัติทุกวัน 01:00 น.)';

  const slipRowsHtml = slipIssues.length
    ? slipIssues
        .map(item => {
          const badge =
            item.state === 'pending'
              ? '<span class="health-badge is-warn">ค้างรอตรวจ</span>'
              : '<span class="health-badge is-err">ตรวจไม่สำเร็จ</span>';
          const clubLabel = item.club === '88' ? 'ก๊วน 88' : 'ก๊วน OneShot';
          const shortBill = String(item.billId || '').slice(0, 8);
          const age = item.ageMinutes != null ? ` · ค้างมา ${fmtAge(item.ageMinutes)}` : '';
          const datePart = item.billDate ? ` · บิล ${esc(item.billDate)}` : '';
          return `<div class="health-row">
            <div class="health-row-info">
              <div class="health-row-title">${badge} ${esc(clubLabel)}${datePart}</div>
              <div class="health-row-sub">รหัสบิล #${esc(shortBill)} · อัปเดต ${esc(fmtTime(item.checkedAt))}${esc(age)}</div>
            </div>
            <div class="health-row-actions">
              <button type="button" class="health-btn is-primary" data-health-action="recheck-slip" data-slip-key="${esc(item.slipKey)}">ตรวจ AI ใหม่</button>
              <button type="button" class="health-btn" data-health-action="dismiss-slip-check" data-slip-key="${esc(item.slipKey)}">ล้างรายการค้าง</button>
            </div>
          </div>`;
        })
        .join('')
    : '<p class="health-empty">ไม่มีสลิปค้างตรวจหรือผิดพลาด</p>';

  const staleBills = data.bills?.staleOpen || [];
  const staleHtml = staleBills.length
    ? staleBills
        .map(b => {
          const clubLabel = b.club === '88' ? 'ก๊วน 88' : 'ก๊วน OneShot';
          const billUrl = `/billing.html?club=${encodeURIComponent(b.club)}&bill=${encodeURIComponent(b.id)}`;
          return `<div class="health-row">
            <div class="health-row-info">
              <div class="health-row-title">${esc(clubLabel)} · ${esc(b.sessionDate)}${b.title ? ` (${esc(b.title)})` : ''}</div>
              <div class="health-row-sub">เปิดค้างมาแล้ว ${esc(b.ageDays)} วัน · ค้างจ่าย ${esc(b.unpaidCount)}/${esc(b.totalCount)} คน</div>
            </div>
            <div class="health-row-actions">
              <a class="health-btn" href="${esc(billUrl)}">เปิดดูบิล ↗</a>
            </div>
          </div>`;
        })
        .join('')
    : '';

  const bindings = data.config?.bindings || {};
  const secrets = data.config?.secrets || {};
  const flags = data.config?.flags || {};
  const lineGroups = data.config?.lineGroups || [];
  const okBadge = (ok, yesText = 'พร้อม', noText = 'ไม่พร้อม') =>
    `<span class="health-badge ${ok ? 'is-ok' : 'is-warn'}">${esc(ok ? yesText : noText)}</span>`;

  healthContent.innerHTML = `
    <div class="${bannerClass}">
      <span class="health-banner-main">${bannerIcon} ${esc(bannerText)}</span>
      <span class="health-banner-right">
        <span class="health-banner-time">อัปเดต ${esc(fmtTime(data.checkedAt))}</span>
        <button type="button" class="health-btn" data-health-action="refresh">↻ รีเฟรช</button>
      </span>
    </div>

    <div class="health-grid">
      <div class="health-kpi">
        <div class="health-kpi-label">พื้นที่เก็บสลิป (SLIPS_DB)</div>
        <div class="health-kpi-val">${esc(fmtMb(data.storage?.usedBytes))} / ${esc(fmtMb(data.storage?.limitBytes))} MB</div>
        <div class="health-bar ${storageWarn ? 'is-warn' : ''}"><span style="width:${storagePct}%"></span></div>
        <div class="health-kpi-sub">${esc(data.storage?.slipCount || 0)} รูป · ใช้ไป ${esc(storagePct)}%</div>
      </div>

      <div class="health-kpi">
        <div class="health-kpi-label">AI ตรวจสลิป</div>
        <div class="health-kpi-val">
          <span>ตรวจแล้ว ${esc(data.slipChecks?.counts?.done || 0)}</span>
          ${slipIssues.length ? `<span class="health-badge is-warn">ค้าง/พลาด ${esc(slipIssues.length)}</span>` : '<span class="health-badge is-ok">ปกติ</span>'}
        </div>
        <div class="health-kpi-sub">${flags.slipAiEnabled ? esc(data.slipChecks?.model || '') : 'ปิดใช้งาน AI อยู่'}</div>
      </div>

      <div class="health-kpi">
        <div class="health-kpi-label">สถานะบิล</div>
        <div class="health-kpi-val">
          <span>เปิดอยู่ ${esc(data.bills?.activeOpen || 0)} ใบ</span>
          ${staleBills.length ? `<span class="health-badge is-warn">ค้างนาน ${esc(staleBills.length)}</span>` : ''}
        </div>
        <div class="health-kpi-sub">บิลที่ยกเลิกแล้ว ${esc(data.bills?.cancelledOpen || 0)} ใบ (รอลบสลิปอัตโนมัติ)</div>
      </div>

      <div class="health-kpi">
        <div class="health-kpi-label">ปฏิทินวันหยุด</div>
        <div class="health-kpi-val">
          <span>${esc(data.holidays?.minYear)} – ${esc(data.holidays?.maxYear)}</span>
          ${holidayBadge}
        </div>
        <div class="health-kpi-sub">เหลืออีก ${esc(Math.max(0, data.holidays?.daysRemaining || 0))} วันก่อนหมดช่วงวันหยุด</div>
      </div>
    </div>

    <div class="health-card">
      <h3>AI ตรวจสลิปค้าง / ผิดพลาด (${esc(slipIssues.length)})</h3>
      <div class="health-list">${slipRowsHtml}</div>
    </div>

    ${
      staleBills.length
        ? `<div class="health-card">
            <h3>บิลที่เปิดค้างเกิน 14 วัน (${esc(staleBills.length)})</h3>
            <div class="health-list">${staleHtml}</div>
          </div>`
        : ''
    }

    <div class="health-card">
      <h3>การดูแลพื้นที่สลิป (Cron 01:00 น.)</h3>
      <div class="health-row">
        <div class="health-row-info">
          <div class="health-row-title">ลบสลิปบิลปิด/ยกเลิกที่ครบกำหนด</div>
          <div class="health-row-sub">${esc(prunableText)}</div>
        </div>
        <div class="health-row-actions">
          <button type="button" class="health-btn" data-health-action="prune-dry">จำลองลบ (Dry-run)</button>
          <button type="button" class="health-btn is-primary" data-health-action="prune-now"${prunable.slips ? '' : ' disabled'}>ลบสลิปเก่าตอนนี้</button>
        </div>
      </div>
    </div>

    <div class="health-card">
      <h3>ความพร้อมการตั้งค่าและการเชื่อมต่อ</h3>
      <table class="health-check-table">
        <tbody>
          <tr>
            <td>Bindings (DB / SLIPS_DB / AI)</td>
            <td>${okBadge(bindings.db && bindings.slipsDb && bindings.ai, 'ครบ 3/3', 'ไม่ครบ')}</td>
          </tr>
          <tr>
            <td>Secrets (ADMIN_KEY / LINE Secret &amp; Token)</td>
            <td>${okBadge(secrets.adminKey && secrets.lineSecret && secrets.lineToken, 'ครบ 3/3', 'ตั้งค่าไม่ครบ')}</td>
          </tr>
          ${lineGroups
            .map(
              g => `<tr>
                <td>กลุ่ม LINE · ${esc(g.label)}</td>
                <td>${okBadge(g.linked, 'เชื่อมต่อแล้ว', 'ยังไม่ผูกกลุ่ม')}</td>
              </tr>`,
            )
            .join('')}
          <tr>
            <td>โหมดล็อกอินสมาชิก LINE (LINE_MEMBER_AUTH)</td>
            <td>${okBadge(flags.lineMemberAuthEnabled, 'เปิดใช้งาน', 'ปิดอยู่')}</td>
          </tr>
        </tbody>
      </table>
    </div>
  `;
}

const setRefreshDisabled = disabled => {
  const btn = healthContent?.querySelector('[data-health-action="refresh"]');
  if (btn) btn.disabled = disabled;
};

async function loadHealth(silent = false) {
  if (!healthSection || healthBusy) return;
  healthBusy = true;
  setRefreshDisabled(true);
  if (!silent) showHealthMessage('');
  try {
    const res = await fetch('/api/admin/health', { cache: 'no-store' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Error(data.error || 'โหลดข้อมูลสุขภาพระบบไม่สำเร็จ');
    healthLoaded = true;
    renderHealth(data);
  } catch (e) {
    showHealthMessage(e.message, true);
  } finally {
    healthBusy = false;
    setRefreshDisabled(false);
  }
}

async function runHealthAction(payload, confirmText) {
  if (healthBusy) return;
  if (confirmText) {
    const ok = window.SenaConfirm ? await window.SenaConfirm(confirmText) : true;
    if (!ok) return;
  }
  healthBusy = true;
  setRefreshDisabled(true);
  showHealthMessage('กำลังดำเนินการ…');
  try {
    const res = await fetch('/api/admin/health', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Error(data.error || 'ดำเนินการไม่สำเร็จ');
    showHealthMessage(data.message || 'ดำเนินการเรียบร้อยแล้ว');
  } catch (e) {
    showHealthMessage(e.message, true);
  } finally {
    healthBusy = false;
    setRefreshDisabled(false);
  }
  await loadHealth(true);
}

healthContent?.addEventListener('click', e => {
  const btn = e.target.closest('[data-health-action]');
  if (!btn || btn.disabled) return;
  const action = btn.dataset.healthAction;
  const slipKey = btn.dataset.slipKey;
  if (action === 'refresh') {
    loadHealth(false);
  } else if (action === 'recheck-slip' && slipKey) {
    runHealthAction({ action: 'recheck-slip', slipKey });
  } else if (action === 'dismiss-slip-check' && slipKey) {
    runHealthAction(
      { action: 'dismiss-slip-check', slipKey },
      'ล้างรายการตรวจสลิปที่ค้างนี้ออกจากคิว AI? (ไม่ลบสลิปและไม่เปลี่ยนสถานะการจ่ายเงิน)',
    );
  } else if (action === 'prune-dry') {
    runHealthAction({ action: 'prune-slips', dryRun: true });
  } else if (action === 'prune-now') {
    runHealthAction(
      { action: 'prune-slips', dryRun: false },
      'ยืนยันลบสลิปของบิลที่ปิดหรือยกเลิกครบกำหนดแล้วตอนนี้?',
    );
  }
});

document.querySelector('#login').onsubmit = async e => {
  e.preventDefault();
  const btn = e.target.querySelector('button');
  btn.disabled = true;
  try {
    const res = await venueFetch('/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: document.querySelector('#key').value }),
    });
    const data = await res.json();
    document.querySelector('#key').value = '';
    if (!res.ok) throw Error(data.error);
    try {
      localStorage.setItem('sena-auth-changed', String(Date.now()));
    } catch {}
    location.href = venueUrl('/court.html');
  } catch (e) {
    statusEl.textContent = e.message;
  } finally {
    btn.disabled = false;
  }
};

window.addEventListener('sena-auth-change', event => {
  const admin = event.detail.canEdit;
  const viaLine = event.detail.via === 'line';
  document.querySelector('#login').hidden = admin;
  document.querySelector('#adminIntro').hidden = admin;
  document.querySelector('#adminTitle').textContent = admin
    ? viaLine
      ? 'คุณอยู่ในสถานะผู้ดูแลระบบ (LINE)'
      : 'คุณอยู่ในสถานะผู้ดูแลระบบ'
    : 'เข้าสู่ระบบผู้จัด';
  if (admin)
    statusEl.textContent = viaLine
      ? 'จัดการก๊วนได้ทุกส่วนด้วยสิทธิ์ผู้จัดจากบัญชี LINE ของคุณ'
      : 'จัดการก๊วนได้ทุกส่วน หรือออกจากระบบได้จากแถบด้านบน';
  if (mainEl) mainEl.classList.toggle('is-admin', admin);
  if (healthSection) healthSection.hidden = !admin;
  if (admin && !healthLoaded) loadHealth(false);
});
