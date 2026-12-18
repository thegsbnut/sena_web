(async () => {
  // LINE hands this landing page its credentials in the URL hash (access_token,
  // context_token…). We leave for /court without the SDK, so keep them for
  // line-notice.js, which posts group notices from /court later.
  if (/[#&]access_token=/.test(location.hash))
    try {
      sessionStorage.setItem('sena-liff-launch', location.hash);
    } catch {}
  let club = 'sena',
    pay = false,
    collect = false,
    cup = false,
    bill = null,
    date = null,
    open = null;
  function readTarget() {
    let params = new URLSearchParams(location.search);
    const state = params.get('liff.state');
    if (state) {
      const target = new URL(state, location.origin);
      if (target.origin === location.origin) params = target.searchParams;
    }
    club = params.get('club') === '88' ? '88' : 'sena';
    pay = params.get('page') === 'pay';
    collect = params.get('page') === 'collect';
    cup = params.get('page') === 'cup';
    bill = params.get('bill');
    // The card's round (and its sponsor form): only exact values go on to /court.
    date = /^\d{4}-\d{2}-\d{2}$/.test(params.get('date') ?? '') ? params.get('date') : null;
    open = params.get('open') === 'sponsor' ? 'sponsor' : null;
  }
  function openCourt() {
    const query = new URLSearchParams();
    if (club === '88') query.set('club', club);
    if (collect) query.set('bills', 'collect');
    if (pay && /^[a-f0-9]{32}$/.test(bill ?? '')) query.set('bill', bill);
    if (!pay && !collect && date) {
      query.set('date', date);
      if (open) query.set('open', open);
    }
    const search = query.toString();
    location.replace(
      '/court' +
        (search ? '?' + search : '') +
        (pay || collect ? '#bills' : cup ? '#cup' : '#booking'),
    );
  }
  const q = id => document.getElementById(id),
    message = text => (q('message').textContent = text);
  const api = async (action = '', body, csrf) => {
    const response = await fetch(
      '/api/member' +
        action +
        '?club=' +
        club +
        (bill && action === '/bills' ? '&bill=' + encodeURIComponent(bill) : ''),
      {
        method: body ? 'POST' : 'GET',
        headers: {
          ...(body ? { 'Content-Type': 'application/json' } : {}),
          ...(csrf ? { 'X-Member-CSRF': csrf } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
        cache: 'no-store',
      },
    );
    const data = await response.json();
    if (!response.ok) throw Error(data.error || 'ดำเนินการไม่สำเร็จ');
    return data;
  };
  const button = (text, onclick) => {
    const el = document.createElement('button');
    el.textContent = text;
    el.onclick = onclick;
    q('actions').append(el);
    return el;
  };
  // The LINE SDK is only needed to sign in. A visitor who already has a valid
  // session cookie (the common case) skips loading and initialising it.
  const sdkUrl = 'https://static.line-scdn.net/liff/edge/2/sdk.js';
  let liffReady = null;
  const ensureLiff = liffId =>
    (liffReady =
      liffReady ||
      (async () => {
        if (!window.liff)
          await new Promise((resolve, reject) => {
            const script = document.createElement('script');
            script.src = sdkUrl;
            script.onload = resolve;
            script.onerror = () => reject(Error('โหลด LINE ไม่สำเร็จ กรุณาลองใหม่'));
            document.head.append(script);
          });
        await liff.init({ liffId });
        readTarget();
      })());
  try {
    readTarget();
    let session = await api();
    if (!session.enabled || !session.configured) {
      message('ระบบ LINE Login ยังไม่ได้เปิดใช้งาน กรุณาติดต่อผู้จัด');
      return;
    }
    if (session.loggedIn && session.link?.status === 'approved' && !session.mappingError) {
      return openCourt();
    }
    if (!session.loggedIn) {
      message('กำลังเข้าสู่ระบบด้วย LINE…');
      await ensureLiff(session.liffId);
      if (liff.isLoggedIn()) {
        await api('/login', { idToken: liff.getIDToken() }, session.csrf);
        session = await api();
      }
    }
    if (!session.loggedIn) {
      const startLogin = () => {
        const redirect = new URL('/liff.html', location.origin);
        redirect.searchParams.set('club', club);
        redirect.searchParams.set('page', pay ? 'pay' : collect ? 'collect' : cup ? 'cup' : 'book');
        if (bill) redirect.searchParams.set('bill', bill);
        if (date) redirect.searchParams.set('date', date);
        if (open) redirect.searchParams.set('open', open);
        liff.login({ redirectUri: redirect.href });
      };
      // The visitor already pressed a login button to get here, so go straight to LINE instead of
      // asking again. One automatic try per two minutes: after a failed or cancelled login, or right after
      // "ออกจากระบบ", the button stays so the page never loops.
      // auto only turns true once the flag is saved: a browser that reads but cannot write
      // sessionStorage would otherwise be sent to LINE again every time it came back.
      let auto = false;
      try {
        if (Date.now() - Number(sessionStorage.getItem('sena-liff-login-tried') || 0) > 120000) {
          sessionStorage.setItem('sena-liff-login-tried', String(Date.now()));
          auto = true;
        }
      } catch {}
      if (auto) {
        message('กำลังพาไปเข้าสู่ระบบด้วย LINE…');
        startLogin();
        return;
      }
      message('เข้าสู่ระบบเพื่อจอง ถอน หรือชำระบิลของคุณ');
      button('เข้าสู่ระบบด้วย LINE', startLogin);
      return;
    }
    try {
      sessionStorage.removeItem('sena-liff-login-tried');
    } catch {}
    button('ออกจากระบบ', async () => {
      try {
        await api('/logout', {});
        // Leave the flag set: after logging out the page shows the button instead of signing in again.
        try {
          sessionStorage.setItem('sena-liff-login-tried', String(Date.now()));
        } catch {}
        await ensureLiff(session.liffId);
        if (liff.isLoggedIn()) liff.logout();
        location.reload();
      } catch (e) {
        message(e.message);
      }
    });
    if (session.mappingError) {
      message(session.mappingError + ' · ให้ผู้จัดตรวจการแมพทั้งสองสนาม');
      return;
    }
    if (session.link?.status !== 'approved') {
      const data = await api('/choices');
      if (data.linked) {
        location.reload();
        return;
      }
      for (const player of data.players) {
        const option = document.createElement('option');
        option.value = JSON.stringify({ playerId: player.id, sourceClub: player.club });
        option.textContent = player.name;
        q('existing').append(option);
      }
      if (!data.players.length) {
        q('mapForm').hidden = true;
        q('newForm').hidden = false;
        q('mapStatus').textContent = 'ยังไม่มีชื่อว่างให้เลือก สมัครเป็นสมาชิกใหม่ได้เลย';
      }
      q('newMemberToggle').onclick = () => {
        q('newForm').hidden = !q('newForm').hidden;
        if (!q('newForm').hidden) q('newName').focus();
      };
      q('newForm').onsubmit = async event => {
        event.preventDefault();
        const submit = q('newForm').querySelector('button[type=submit]');
        submit.disabled = true;
        q('mapStatus').textContent = 'กำลังสมัคร…';
        try {
          await api('/link', {
            newMember: {
              name: q('newName').value,
              gender: q('newForm').querySelector('input[name=newGender]:checked')?.value,
            },
          });
          location.reload();
        } catch (e) {
          q('mapStatus').textContent = e.message;
          submit.disabled = false;
        }
      };
      q('mapForm').onsubmit = async event => {
        event.preventDefault();
        const submit = q('mapForm').querySelector('button');
        submit.disabled = true;
        try {
          await api('/link', JSON.parse(q('existing').value));
          location.reload();
        } catch (e) {
          q('mapStatus').textContent = e.message;
          submit.disabled = false;
        }
      };
      message('เลือกชื่อครั้งเดียว ใช้ได้ทั้ง OneShot และ 88');
      q('mapping').showModal();
      return;
    }
    openCourt();
  } catch (error) {
    message(error.message || 'เข้าสู่ระบบไม่สำเร็จ กรุณาลองใหม่');
  }
})();
