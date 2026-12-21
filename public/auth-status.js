(function () {
  'use strict';
  const bar = document.createElement('aside');
  bar.id = 'senaAuthBar';
  bar.className = 'sena-authbar';
  bar.hidden = true;
  bar.dataset.role = 'pending';
  bar.setAttribute('aria-label', 'สถานะการเข้าสู่ระบบ');
  bar.innerHTML =
    '<div class="sena-auth-inner"><span class="sena-auth-state" role="status" aria-live="polite"><i aria-hidden="true"></i><b id="senaAuthLabel">กำลังตรวจสอบสถานะ…</b></span><div class="sena-auth-actions"><a id="senaAuthLogin" href="' +
    venueUrl('/admin') +
    '" hidden>เข้าสู่ระบบผู้จัด</a><a id="senaAuthHealth" href="' +
    venueUrl('/admin') +
    '#adminHealth" hidden>🩺 สุขภาพระบบ</a><button id="senaAuthLogout" type="button" hidden>ออกจากระบบ</button><button id="senaAuthRetry" type="button" hidden>ตรวจสอบอีกครั้ง</button></div><p id="senaAuthError" role="alert" hidden></p></div>';
  document.body.prepend(bar);
  const label = bar.querySelector('#senaAuthLabel'),
    login = bar.querySelector('#senaAuthLogin'),
    health = bar.querySelector('#senaAuthHealth'),
    logout = bar.querySelector('#senaAuthLogout'),
    retry = bar.querySelector('#senaAuthRetry'),
    error = bar.querySelector('#senaAuthError');
  let role = null,
    checking = false,
    loggingOut = false;
  function leavePage() {
    if (typeof leavingClub !== 'undefined') leavingClub = true;
    location.reload();
  }
  function announceChange() {
    try {
      localStorage.setItem('sena-auth-changed', String(Date.now()));
    } catch {}
  }
  async function check(fresh = false) {
    if (checking || loggingOut) return;
    checking = true;
    try {
      const d = await venueSession(fresh === true);
      const changed = role !== null && role !== d.canEdit;
      role = d.canEdit;
      const passwordAdmin = role && d.via !== 'line';
      const onAdminPage = location.pathname === '/admin' || location.pathname === '/admin.html';
      bar.dataset.role = role ? 'admin' : 'guest';
      // LINE logins (e.g. from the Badbot menu) reach club tools from the profile sheet,
      // so the header "จัดการก๊วน" pill is only for password admins (cloud.js reads this).
      document.body.classList.toggle('via-line', d.via === 'line');
      // Show the sticky auth bar only for password admins (who need the logout button);
      // regular members and LINE admins see a single compact profile strip on the booking page.
      bar.hidden = !passwordAdmin;
      label.textContent = role
        ? d.via === 'line'
          ? 'ผู้ดูแลระบบ (LINE)'
          : 'ผู้ดูแลระบบ'
        : 'ผู้ใช้งานทั่วไป';
      health.hidden = !passwordAdmin || onAdminPage;
      logout.hidden = !passwordAdmin;
      login.hidden = role;
      retry.hidden = true;
      error.hidden = true;
      document
        .querySelectorAll('#club-tools a[href*="/admin"]:not([data-admin-only])')
        .forEach(link => (link.hidden = role));
      window.dispatchEvent(
        new CustomEvent('sena-auth-change', { detail: { canEdit: role, via: d.via || null } }),
      );
      // Refresh all protected views when a session expires or changes in another tab.
      if (changed) leavePage();
    } catch {
      bar.dataset.role = 'unknown';
      bar.hidden = role !== true;
      label.textContent = 'ตรวจสอบสถานะไม่ได้';
      retry.hidden = false;
      logout.hidden = role !== true;
      login.hidden = role !== false;
    } finally {
      checking = false;
    }
  }
  logout.onclick = async () => {
    if (loggingOut) return;
    const unsaved =
      (typeof cloudDirty !== 'undefined' && cloudDirty) ||
      document.querySelector('#historyEditor')?.dataset.dirty === '1';
    if (
      unsaved &&
      !(await window.SenaConfirm({
        title: 'ออกจากระบบ?',
        message: 'มีข้อมูลที่ยังไม่บันทึก ต้องการออกจากระบบหรือไม่?',
        confirmText: 'ออกจากระบบ',
        danger: true,
      }))
    )
      return;
    loggingOut = true;
    logout.disabled = true;
    label.textContent = 'กำลังออกจากระบบ…';
    error.hidden = true;
    try {
      const r = await venueFetch('/api/logout', { method: 'POST' });
      if (!r.ok) throw Error();
      announceChange();
      leavePage();
    } catch {
      label.textContent = role ? 'ผู้ดูแลระบบ' : 'ตรวจสอบสถานะไม่ได้';
      error.textContent = 'ออกจากระบบไม่สำเร็จ กรุณาลองอีกครั้ง';
      error.hidden = false;
      loggingOut = false;
      logout.disabled = false;
    }
  };
  retry.onclick = () => check(true);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) check();
  });
  window.addEventListener('focus', check);
  window.addEventListener('storage', e => {
    if (e.key === 'sena-auth-changed') check(true);
  });
  document.querySelectorAll('nav .tab').forEach(tab => tab.addEventListener('click', check));
  check();
  setInterval(() => {
    if (!document.hidden) check();
  }, 60000);
})();
