// Bottom tab bar: only adds presentation (tab icons, active-tab marker).
// All behaviour still comes from the original scripts (venue.js, navigation.js, booking.js …).
(function () {
  'use strict';
  const icons = {
    booking:
      '<rect x="3.5" y="5" width="17" height="15" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
    session: '<path d="M4 6h16M4 12h16M4 18h10"/><circle cx="19" cy="18" r="1.5"/>',
    bills: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6"/>',
    roster:
      '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c1-3.5 3.5-5.5 6.5-5.5s5.5 2 6.5 5.5"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14.8c1.8.8 3 2.6 3.5 5.2"/>',
    cup: '<path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M7 6H4a3 3 0 0 0 3 4M17 6h3a3 3 0 0 1-3 4"/>',
    leaderboard: '<path d="M4 20V11M10 20V5M16 20v-7M22 20H2"/>',
  };
  const svg = d => '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">' + d + '</svg>';

  // Measure the bottom tab bar excluding env(safe-area-inset-bottom) so CSS can add the live
  // safe-area inset directly: when iOS LIFF WebView resolves safe-area-inset-bottom after load,
  // #bills adjusts in the same CSS layout pass and never covers the tab bar.
  function measureNavBaseHeight(nav) {
    const rectH = nav.getBoundingClientRect?.().height;
    const totalH = rectH > 0 ? rectH : nav.offsetHeight || 0;
    if (!(totalH > 0)) return 0;
    if (typeof getComputedStyle === 'function') {
      const cs = getComputedStyle(nav);
      const padBottom = parseFloat(cs.paddingBottom);
      const basePadBottom = parseFloat(cs.getPropertyValue('--nav-pad-b'));
      if (Number.isFinite(padBottom) && Number.isFinite(basePadBottom))
        return Math.max(0, Math.floor(totalH - padBottom + basePadBottom + 0.01));
    }
    return Math.floor(totalH + 0.01);
  }

  function syncBillsBounds(includeHeader = false) {
    const nav = document.querySelector('.next-tabbar');
    if (nav) {
      const navH = measureNavBaseHeight(nav);
      if (navH > 0) document.documentElement.style.setProperty('--nav-h', navH + 'px');
    }
    if (!includeHeader && !document.documentElement.classList.contains('bills-open')) return;
    const header = document.querySelector('body > header, main > header, header');
    document.documentElement.style.setProperty(
      '--head-h',
      Math.max(0, Math.round(header?.getBoundingClientRect().bottom ?? 0)) + 'px',
    );
  }

  // Bills live in an iframe inside the page, so switching tabs never reloads the page.
  function billsFrame() {
    const frame = document.querySelector('#billsFrame');
    if (!frame) return;
    // Keep the court header (brand + profile chip) visible above the frame, like the other tabs.
    window.scrollTo({ top: 0 });
    syncBillsBounds(true);
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => syncBillsBounds());
    const club = typeof activeClub !== 'undefined' ? activeClub : '';
    if (!frame.getAttribute('src')) {
      // ?bills=collect (from Badbot "เก็บเงิน") opens the collect page once, then is dropped
      // so a reload or a later tap shows the normal bills page.
      const url = new URL(location.href);
      const collect = url.searchParams.get('bills') === 'collect';
      const bill = url.searchParams.get('bill');
      if (collect) {
        url.searchParams.delete('bills');
        history.replaceState(history.state, '', url.pathname + url.search + url.hash);
      }
      const query = new URLSearchParams();
      if (club === '88') query.set('club', club);
      if (collect) query.set('collect', '1');
      else if (/^[a-f0-9]{32}$/.test(bill ?? '')) query.set('focusBill', bill);
      const search = query.toString();
      frame.src = '/billing.html' + (search ? '?' + search : '');
    } else frame.contentWindow?.postMessage('bills-refresh', location.origin);
  }

  let watchingBounds = false;
  function watchBillsBounds() {
    if (watchingBounds) return;
    watchingBounds = true;
    const sync = () => syncBillsBounds();
    for (const ev of ['resize', 'orientationchange', 'pageshow', 'load', 'sena-auth-change'])
      window.addEventListener(ev, sync);
    window.visualViewport?.addEventListener?.('resize', sync);
    document.fonts?.ready?.then?.(sync);
    if (typeof ResizeObserver === 'function') {
      const observer = new ResizeObserver(sync);
      for (const el of [
        document.querySelector('.next-tabbar'),
        document.querySelector('body > header, main > header, header'),
        document.querySelector('#senaAuthBar'),
      ]) {
        if (!el) continue;
        try {
          observer.observe(el, { box: 'border-box' });
        } catch {
          observer.observe(el);
        }
      }
    }
  }

  // Red "!" on the bills tab while the player has an unpaid (or re-send) bill. Quiet on any error.
  function markDue(count) {
    window.SenaBillsDue = count; // read by the profile sheet (booking.js)
    const tab = document.querySelector('.next-tabbar .tab[data-tab="bills"]');
    if (!tab) return;
    if (count > 0) {
      tab.dataset.due = '1';
      tab.setAttribute('aria-label', 'บิล มีบิลค้างจ่าย');
    } else {
      delete tab.dataset.due;
      tab.removeAttribute('aria-label');
    }
  }
  async function checkDue() {
    try {
      const club = typeof activeClub !== 'undefined' ? activeClub : 'sena';
      const response = await fetch('/api/member/bills?club=' + club, { cache: 'no-store' });
      if (!response.ok) return markDue(0);
      const data = await response.json();
      if (!Array.isArray(data.bills)) return markDue(0);
      markDue(data.bills.filter(b => ['unpaid', 'rejected'].includes(b.status)).length);
    } catch {
      markDue(0);
    }
  }
  window.addEventListener('message', async event => {
    if (event.origin !== location.origin) return;
    if (event.data?.type === 'bills-due') markDue(Number(event.data.count) || 0);
    if (event.data?.type === 'bills-club') {
      const next = event.data.club === '88' ? '88' : 'sena';
      if (typeof switchClub === 'function') {
        if (!(await switchClub(next, 'bills')))
          event.source?.postMessage({ type: 'bills-club-cancel' }, location.origin);
      } else {
        location.href = (next === '88' ? '/court?club=88' : '/court') + '#bills';
      }
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) checkDue();
  });

  function tabs() {
    document.querySelectorAll('.next-tabbar .tab').forEach(tab => {
      const id = tab.dataset.tab;
      if (icons[id] && !tab.querySelector('svg')) {
        const label = document.createElement('span');
        label.textContent = tab.textContent;
        tab.textContent = '';
        tab.insertAdjacentHTML('afterbegin', svg(icons[id]));
        tab.append(label);
      }
      tab.addEventListener('click', () => {
        if (id === 'bills') billsFrame();
        setTab(id);
        window.scrollTo({ top: 0 });
      });
    });
    const active = document.querySelector('.next-tabbar .tab.active');
    if (active?.dataset.tab === 'bills') billsFrame();
    setTab(active ? active.dataset.tab : 'booking');
    watchBillsBounds();
  }

  // While the bills frame covers the screen, lock the page behind it. Otherwise iOS / LINE's
  // browser sometimes hands a swipe to the (still scrollable) page underneath instead of the frame.
  function setTab(id) {
    document.body.dataset.tab = id;
    document.documentElement.classList.toggle('bills-open', id === 'bills');
  }

  tabs();
  checkDue();
})();
