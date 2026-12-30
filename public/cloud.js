let cloudRevision = 0,
  cloudEditable = false,
  cloudDirty = false,
  cloudBusy = false,
  cloudLoadedAt = 0;
let legacyBackup = null;
try {
  localStorage.removeItem(clubStorage('sena-v1'));
} catch {}
const bar = document.createElement('section');
bar.className = 'panel';
bar.innerHTML =
  '<b>☁ ข้อมูลกลางของก๊วน</b><p id="cloudStatus" role="status">กำลังเชื่อมต่อ…</p><div class="actions"><a class="secondary" href="/admin" target="_top">เข้าสู่ระบบผู้จัด</a><a class="secondary" id="cloudHealth" href="/admin#adminHealth" target="_top" data-admin-only hidden>🩺 สุขภาพระบบ</a><button class="secondary" id="cloudRefresh">โหลดข้อมูลกลางใหม่</button><button class="primary" id="cloudSave" hidden>บันทึกขึ้นออนไลน์</button><button class="secondary" id="cloudImport" hidden>นำเข้าข้อมูลเดิมในเครื่อง</button></div><small>เพื่อนจัดคู่ เล่น OneShot Cup และเก็บคะแนนในเครื่องได้ทันที • แก้รายชื่อ หรือบันทึกข้อมูลกลาง ต้องล็อกอินผู้จัด</small>';
bar.id = 'club-tools';
// Players see only a one-line "for organizers" link; the full panel is for organizers,
// or for a friend who has a private game saved on this device (they may need "reload").
const barLabel = document.createElement('span');
barLabel.className = 'club-tools-label';
barLabel.textContent = '🛠 สำหรับผู้จัด';
bar.prepend(barLabel);
let cupToolsRole = null;
document.querySelector('footer').before(bar);
const cloudStatus = s => ($('#cloudStatus').textContent = s);
function cloudLock() {
  canManage = cloudEditable;
  // Attribute changes only: the MutationObserver below calls this on every DOM change.
  bar.classList.toggle('is-compact', !cloudEditable && !cloudDirty);
  const headerTools = document.querySelector('header a[href="#club-tools"]');
  // A linked member reaches the club tools from the profile sheet (booking.js #meChip).
  if (headerTools)
    headerTools.hidden =
      !cloudEditable ||
      document.body.classList.contains('has-me') ||
      document.body.classList.contains('via-line');
  if (cupToolsRole !== cloudEditable) {
    cupToolsRole = cloudEditable;
    $('#cupTools').open = cloudEditable;
    $('#cupTools').classList.toggle('is-organizer', cloudEditable);
  }
  renderCupNext();
  const rosterTab = document.querySelector('[data-tab="roster"]');
  rosterTab.hidden = !cloudEditable;
  if (!cloudEditable) {
    $('#roster').hidden = true;
    if (rosterTab.classList.contains('active'))
      document.querySelector('[data-tab="booking"]').click();
  } else if (location.hash === '#roster' && !rosterTab.classList.contains('active')) {
    // The tab is revealed only after the admin check, which is later than the first tab pick.
    rosterTab.click();
  }

  document.querySelectorAll('main button, main input, main select, main textarea').forEach(el => {
    const protectedControl = !!el.closest('#roster') && el.id !== 'export';
    if (protectedControl && !cloudEditable) {
      if (!el.disabled) el.dataset.cloudDisabled = '1';
      el.disabled = true;
    } else if (el.dataset.cloudDisabled) {
      el.disabled = false;
      delete el.dataset.cloudDisabled;
    }
  });
  $('#cloudHealth').hidden = !cloudEditable;
  $('#cloudSave').hidden = !cloudEditable;
  $('#cloudImport').hidden = !cloudEditable;
}
const localSave = save;
save = function () {
  if (!cloudEditable) state = guestLocalState(state);
  localSave();
  cloudDirty = true;
  if (cloudEditable) {
    cloudStatus('มีการแก้ไขที่ยังไม่บันทึกขึ้นออนไลน์');
  } else {
    try {
      localStorage.setItem(clubStorage('sena-guest-session'), JSON.stringify(state));
    } catch {}
    cloudStatus('โหมดเพื่อน • จัดเกมส่วนตัวในเครื่องนี้ ไม่เปลี่ยนข้อมูลกลาง');
  }
  cloudLock();
};
function redrawCloud() {
  cloudLock();
  renderPlayers();
  renderRoster();
  renderLocks();
  renderResults();
  renderCup();
  $('#teams').value = state.cup ? state.cup.teams.map(t => t.join(' / ')).join('\n') : '';
  $('#rounds').value = state.rounds;
  cupPicked = [];
  renderCupPicker();
  cloudLock();
}
async function cloudLoad(force = false) {
  if (cloudBusy || (cloudDirty && !force)) return;
  if (
    force &&
    cloudDirty &&
    !(await window.SenaConfirm({
      title: 'โหลดข้อมูลกลางแทน?',
      message: 'การแก้ไขที่ยังไม่ได้บันทึกในเครื่องนี้จะถูกแทนที่',
      confirmText: 'โหลดข้อมูลกลาง',
      danger: true,
    }))
  )
    return;
  cloudBusy = true;
  try {
    const r = await venueFetch('/api/state', { cache: 'no-store' }),
      d = await r.json();
    if (!r.ok) throw Error(d.error);
    state = d.state;
    cloudRevision = d.revision;
    cloudEditable = d.canEdit;
    canManage = cloudEditable;
    if (!cloudEditable) {
      state = guestLocalState(state);
      try {
        localStorage.removeItem(clubStorage('sena-v1'));
      } catch {}
    }
    cloudDirty = false;
    cloudLoadedAt = Date.now();
    if (!cloudEditable && !force) {
      try {
        const guest = JSON.parse(localStorage.getItem(clubStorage('sena-guest-session')));
        if (guest && Array.isArray(guest.players) && Array.isArray(guest.selected)) {
          state = guestLocalState(guest);
          state.players = d.state.players;
          cloudDirty = true;
        }
      } catch {}
    }
    if (force) {
      try {
        localStorage.removeItem(clubStorage('sena-guest-session'));
      } catch {}
    }
    redrawCloud();
    window.dispatchEvent(
      new CustomEvent('sena:cloud', {
        detail: { canEdit: cloudEditable, revision: cloudRevision },
      }),
    );
    cloudStatus(
      (cloudEditable ? 'ผู้จัด • ' : 'โหมดเพื่อน • จัดคู่และ OneShot Cup ได้ ไม่ต้องล็อกอิน • ') +
        (cloudDirty && !cloudEditable
          ? 'เกมส่วนตัวที่เก็บในเครื่อง • อ้างอิงข้อมูลกลางรุ่น '
          : 'ข้อมูลกลางรุ่น ') +
        cloudRevision +
        (d.updatedAt
          ? ' • ' + new Date(d.updatedAt).toLocaleString('th-TH')
          : d.setupRequired
            ? ' • ยังไม่ตั้งค่า DB: ใช้จัดเกมในเครื่องได้'
            : ' • ยังไม่บันทึกครั้งแรก'),
    );
  } catch (e) {
    cloudEditable = false;
    canManage = false;
    state = guestLocalState(state);
    redrawCloud();
    cloudStatus('เชื่อมต่อไม่ได้: ' + e.message + ' — ยังไม่ยืนยันว่าเป็นข้อมูลล่าสุด');
  } finally {
    cloudBusy = false;
  }
}
$('#cloudSave').onclick = async () => {
  if (!cloudEditable || cloudBusy) return;
  for (const el of document.querySelectorAll('#cupResults input[data-match]')) {
    const stored = state.cup?.matches[+el.dataset.match]?.[el.dataset.side];
    if (String(stored ?? '') !== el.value) {
      cloudStatus('กรุณากดบันทึกคะแนนก่อนบันทึกขึ้นออนไลน์');
      return;
    }
  }
  cloudBusy = true;
  $('#cloudSave').disabled = true;
  try {
    const snapshot = JSON.stringify(state);
    const r = await venueFetch('/api/state', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ state: JSON.parse(snapshot), revision: cloudRevision }),
      }),
      d = await r.json();
    if (!r.ok) throw Error(d.error);
    cloudRevision = d.revision;
    cloudDirty = JSON.stringify(state) !== snapshot;
    const notes = [];
    if (d.synced) notes.push('อัปเดตอีกสนามให้ ' + d.synced + ' คน');
    for (const s of d.skipped || [])
      notes.push(
        s.reason === 'name_taken'
          ? 'ไม่ได้เปลี่ยนชื่อเป็น "' + s.name + '" ใน ' + s.club + ' เพราะมีชื่อนี้แล้ว'
          : 'อัปเดตอีกสนามไม่สำเร็จ กรุณาตรวจรายชื่ออีกสนาม',
      );
    cloudStatus(
      (cloudDirty
        ? 'บันทึกชุดก่อนแล้ว ยังมีการแก้ไขใหม่ค้างอยู่'
        : 'บันทึกออนไลน์แล้ว ✓ รุ่น ' + cloudRevision) +
        (notes.length ? ' · ' + notes.join(' · ') : ''),
    );
  } catch (e) {
    cloudStatus(e.message);
  } finally {
    cloudBusy = false;
    $('#cloudSave').disabled = false;
  }
};
$('#cloudRefresh').onclick = () => cloudLoad(true);
$('#cloudImport').onclick = async () => {
  if (!legacyBackup) return alert('ไม่มีข้อมูลเดิมในเบราว์เซอร์นี้');
  if (
    !(await window.SenaConfirm({
      title: 'นำข้อมูลเดิมในเครื่องมาใช้?',
      message: 'จะเตรียมข้อมูลเดิมมาแทนข้อมูลกลาง จากนั้นกดบันทึกขึ้นออนไลน์เพื่อยืนยัน',
      confirmText: 'นำเข้าข้อมูลเดิม',
    }))
  )
    return;
  try {
    let s = JSON.parse(legacyBackup);
    if (!Array.isArray(s.players)) throw Error();
    state = s;
    redrawCloud();
    save();
  } catch {
    alert('ข้อมูลเดิมอ่านไม่ได้');
  }
};
document.querySelectorAll('.tab').forEach(el => el.addEventListener('click', cloudLock));
window.addEventListener('beforeunload', e => {
  if (
    !leavingClub &&
    (cloudDirty || document.querySelector('#historyEditor')?.dataset.dirty === '1')
  ) {
    e.preventDefault();
    e.returnValue = '';
  }
});
cloudLock();
cloudLoad();
// Refresh the shared data only while someone can see a tab that shows it.
// The booking and bills tabs read their own APIs, and a role change reloads
// the page (auth-status.js), so polling there or in a hidden tab is wasted.
const CLOUD_POLL_MS = 20000;
function cloudPoll() {
  if (document.hidden) return;
  if (
    document.querySelector('nav .tab.active[data-tab="booking"], nav .tab.active[data-tab="bills"]')
  )
    return;
  if (Date.now() - cloudLoadedAt >= CLOUD_POLL_MS) cloudLoad();
}
setInterval(cloudPoll, CLOUD_POLL_MS);
document.addEventListener('visibilitychange', cloudPoll);
// After navigation.js has marked the new tab active.
document
  .querySelectorAll('nav .tab')
  .forEach(el => el.addEventListener('click', () => setTimeout(cloudPoll)));
new MutationObserver(() => cloudLock()).observe(document.querySelector('main'), {
  childList: true,
  subtree: true,
});
document.querySelector('#cup').addEventListener('input', e => {
  cloudDirty = true;
  cloudStatus(
    cloudEditable
      ? 'มีการแก้ไขค้าง: กดบันทึกคะแนน แล้วบันทึกขึ้นออนไลน์'
      : 'เกมส่วนตัว • กดบันทึกคะแนนเพื่อเก็บผลในเครื่อง',
  );
});

$('#addCupPair').addEventListener('click', () => {
  cloudDirty = true;
  cloudStatus(
    cloudEditable
      ? 'กำลังเตรียมทีม • สร้างตารางก่อนบันทึกออนไลน์'
      : 'กำลังเตรียมทีมส่วนตัว • สร้างตารางเพื่อเก็บทีมในเครื่อง',
  );
});
const backupLabel = document.createElement('label');
backupLabel.className = 'secondary';
backupLabel.textContent = 'นำเข้าไฟล์สำรองจากเว็บเดิม';
const backupFile = document.createElement('input');
backupFile.type = 'file';
backupFile.accept = '.json';
backupFile.hidden = true;
backupLabel.append(backupFile);
bar.querySelector('.actions').append(backupLabel);
backupFile.onchange = async () => {
  try {
    if (!cloudEditable) throw Error('เข้าสู่ระบบผู้จัดก่อนนำเข้าข้อมูล');
    const file = backupFile.files[0];
    if (!file) return;
    if (file.size > 500000) throw Error('ไฟล์ใหญ่เกิน 500 KB');
    const data = JSON.parse(await file.text());
    if (!Array.isArray(data.players) || !Array.isArray(data.selected))
      throw Error('ไฟล์สำรองไม่ถูกต้อง');
    if (
      !(await window.SenaConfirm({
        title: 'นำเข้าข้อมูลจากไฟล์?',
        message: 'จะนำเข้าทั้งรายชื่อ ตาราง และคะแนนจากไฟล์ จากนั้นต้องกดบันทึกขึ้นออนไลน์อีกครั้ง',
        confirmText: 'นำเข้าข้อมูล',
        danger: true,
      }))
    )
      return;
    state = data;
    redrawCloud();
    save();
  } catch (e) {
    alert(e.message);
  } finally {
    backupFile.value = '';
  }
};

function guestLocalState(value) {
  return {
    ...value,
    players: value.players.map(({ id, name, thai, gender }) => ({ id, name, thai, gender })),
    result: value.result
      ? {
          counts: value.result.counts,
          schedule: value.result.schedule.map(({ round, ids, locked }) => ({ round, ids, locked })),
        }
      : null,
  };
}
window.addEventListener('pageshow', event => {
  if (event.persisted) location.reload();
});
