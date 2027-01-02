import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import worker from './worker.js';
import { stagingSlotPlayerId, stagingSlotUserId } from './staging-tools.js';

const STAGING_ORIGIN = 'https://sena-web-staging.thegsbnut.workers.dev';
const PROD_ORIGIN = 'https://sena-web.thegsbnut.workers.dev';
const ADMIN_KEY = 'staging-admin-secret-key';
const REAL_UID = 'U' + 'a'.repeat(32);

function fixture(t, { envOverrides = {}, fetchHandler = null } = {}) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(
    'CREATE TABLE club_state(id INTEGER PRIMARY KEY,revision INTEGER,payload TEXT,updated_at TEXT);' +
      'CREATE TABLE club_state_88(id INTEGER PRIMARY KEY,revision INTEGER,payload TEXT,updated_at TEXT);' +
      'CREATE TABLE login_attempts(ip TEXT PRIMARY KEY,window INTEGER,attempts INTEGER);',
  );
  const initialState = JSON.stringify({
    players: [
      { id: 'p0', name: 'Nut', thai: '', lv: 8, gender: 'M' },
      { id: 'p1', name: 'Pete', thai: '', lv: 7, gender: 'M' },
    ],
    selected: [],
    rounds: 10,
    locks: [],
    result: null,
    cup: null,
  });
  db.prepare('INSERT INTO club_state VALUES(1,1,?,?)').run(initialState, 'initial');
  db.prepare('INSERT INTO club_state_88 VALUES(1,1,?,?)').run(initialState, 'initial');

  const binding = {
    prepare(sql) {
      let args = [];
      return {
        bind(...v) {
          args = v.map(x => (x instanceof ArrayBuffer ? new Uint8Array(x) : x));
          return this;
        },
        first() {
          return db.prepare(sql).get(...args);
        },
        all() {
          return { results: db.prepare(sql).all(...args) };
        },
        run() {
          return { meta: { changes: db.prepare(sql).run(...args).changes } };
        },
      };
    },
    batch(statements) {
      db.exec('BEGIN');
      try {
        const results = statements.map(s => s.run());
        db.exec('COMMIT');
        return results;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
  };

  const env = {
    DB: binding,
    SLIPS_DB: binding,
    ADMIN_KEY,
    STAGING_TEST_AUTH_ENABLED: 'true',
    LINE_LOGIN_ENABLED: 'true',
    LINE_MEMBER_AUTH_ENABLED: 'true',
    LINE_LOGIN_CHANNEL_ID: '2012537788',
    LINE_LIFF_ID: '2012537788-1400LN1h',
    LINE_BOOKING_URL: STAGING_ORIGIN + '/court#booking',
    LINE_CHANNEL_ACCESS_TOKEN: 'staging-oa-token',
    ...envOverrides,
  };

  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push({ url: String(url), options });
    if (fetchHandler) return fetchHandler(String(url), options);
    if (String(url).startsWith('https://api.line.me/v2/bot/group/')) {
      const uid = String(url).split('/').at(-1);
      if (uid === REAL_UID) return Response.json({ userId: REAL_UID, displayName: 'Nut Real' });
      return new Response('not found', { status: 404 });
    }
    if (String(url) === 'https://api.line.me/v2/bot/message/validate/reply')
      return Response.json({});
    throw Error('Unexpected outbound fetch: ' + url);
  });

  const post = (path, body, { origin = STAGING_ORIGIN, cookie = '', headers = {} } = {}) =>
    worker.fetch(
      new Request(origin + path, {
        method: 'POST',
        headers: {
          Origin: origin,
          'Content-Type': 'application/json',
          ...(cookie ? { Cookie: cookie } : {}),
          ...headers,
        },
        body: typeof body === 'string' ? body : JSON.stringify(body),
      }),
      env,
    );

  const get = (path, { origin = STAGING_ORIGIN, cookie = '' } = {}) =>
    worker.fetch(
      new Request(origin + path, {
        method: 'GET',
        headers: cookie ? { Cookie: cookie } : {},
      }),
      env,
    );

  return { db, env, calls, post, get };
}

const cookiePair = res => (res.headers.get('Set-Cookie') || '').split(';')[0];

test('production hostname and missing flag always reject all staging endpoints with 404', async t => {
  const { post } = fixture(t);
  for (const path of [
    '/api/member/staging-login',
    '/api/member/staging-cleanup',
    '/api/line/staging-simulate',
  ]) {
    const prodRes = await post(path, { key: ADMIN_KEY, text: 'badbot' }, { origin: PROD_ORIGIN });
    assert.equal(prodRes.status, 404, `prod host must return 404 for ${path}`);

    const otherHost = await post(
      path,
      { key: ADMIN_KEY, text: 'badbot' },
      { origin: 'https://evil.example' },
    );
    assert.equal(otherHost.status, 404, `unknown host must return 404 for ${path}`);
  }

  const disabled = fixture(t, { envOverrides: { STAGING_TEST_AUTH_ENABLED: undefined } });
  const offRes = await disabled.post('/api/member/staging-login', { key: ADMIN_KEY });
  assert.equal(offRes.status, 404);

  // /staging-test UI page is also 404 on prod / disabled, and 200 HTML with noindex on staging.
  const prodPage = await fixture(t).get('/staging-test', { origin: PROD_ORIGIN });
  assert.equal(prodPage.status, 404);
  const offPage = await disabled.get('/staging-test');
  assert.equal(offPage.status, 404);
  const stagingPage = await fixture(t).get('/staging-test');
  assert.equal(stagingPage.status, 200);
  assert.match(stagingPage.headers.get('Content-Type') || '', /text\/html/);
  assert.equal(stagingPage.headers.get('X-Robots-Tag'), 'noindex, nofollow');
  const html = await stagingPage.text();
  assert.match(html, /Staging Test Panel/);
});

test('staging endpoints enforce Origin, ADMIN_KEY, rate limit, and disallow member-admin escalation', async t => {
  const { post } = fixture(t);

  // Cross-origin blocked by worker Origin check.
  const crossOrigin = await worker.fetch(
    new Request(STAGING_ORIGIN + '/api/member/staging-login', {
      method: 'POST',
      headers: { Origin: 'https://attacker.example', 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: ADMIN_KEY }),
    }),
    fixture(t).env,
  );
  assert.equal(crossOrigin.status, 403);

  // Wrong key -> 401; 11th attempt -> 429.
  for (let i = 0; i < 10; i++) {
    const bad = await post(
      '/api/member/staging-login',
      { key: 'wrong-key' },
      { headers: { 'CF-Connecting-IP': '203.0.113.9' } },
    );
    assert.equal(bad.status, 401);
  }
  const locked = await post(
    '/api/member/staging-login',
    { key: ADMIN_KEY },
    { headers: { 'CF-Connecting-IP': '203.0.113.9' } },
  );
  assert.equal(locked.status, 429);
  assert.equal(locked.headers.get('Retry-After'), '900');

  // Bearer header auth works on a clean IP.
  const bearerLogin = await post(
    '/api/member/staging-login',
    { slot: 1, admin: true },
    { headers: { Authorization: 'Bearer ' + ADMIN_KEY, 'CF-Connecting-IP': '203.0.113.10' } },
  );
  assert.equal(bearerLogin.status, 200);
  const memberAdminCookie = cookiePair(bearerLogin);

  // A member-admin cookie alone cannot mint other staging slots without ADMIN_KEY or __Host-sena.
  const escalate = await post(
    '/api/member/staging-login',
    { slot: 2 },
    { cookie: memberAdminCookie, headers: { 'CF-Connecting-IP': '203.0.113.11' } },
  );
  assert.equal(escalate.status, 401);

  // An existing __Host-sena admin session (from /api/login) CAN switch slots without re-sending key.
  const adminLogin = await post(
    '/api/login',
    { key: ADMIN_KEY },
    { headers: { 'CF-Connecting-IP': '203.0.113.12' } },
  );
  assert.equal(adminLogin.status, 200);
  const adminCookie = cookiePair(adminLogin);
  const viaCookie = await post('/api/member/staging-login', { slot: 2 }, { cookie: adminCookie });
  assert.equal(viaCookie.status, 200);
});

test('staging-login creates isolated admin, player, and unlinked test sessions across both clubs', async t => {
  const { db, post, get } = fixture(t);

  // Slot 1: organizer/admin test account.
  const adminRes = await post('/api/member/staging-login', {
    key: ADMIN_KEY,
    slot: 1,
    name: 'Test Boss',
    admin: true,
  });
  assert.equal(adminRes.status, 200);
  const adminSetCookie = adminRes.headers.get('Set-Cookie');
  assert.match(adminSetCookie, /^__Host-sena-member=[a-f0-9]{64};/);
  assert.match(adminSetCookie, /Max-Age=3600/);
  const adminBody = await adminRes.json();
  assert.equal(adminBody.userId, stagingSlotUserId(1));
  assert.equal(adminBody.playerId, stagingSlotPlayerId(1));
  assert.equal(adminBody.admin, true);
  assert.equal(adminBody.expiresInSeconds, 3600);

  const adminCookie = cookiePair(adminRes);
  const sess = await (await get('/api/session', { cookie: adminCookie })).json();
  assert.deepEqual(sess, { canEdit: true, via: 'line' });

  // Re-logging into slot 1 with identical details does not rewrite club_state revision.
  const revBefore = db.prepare('SELECT revision FROM club_state WHERE id=1').get().revision;
  const relogin = await post('/api/member/staging-login', {
    key: ADMIN_KEY,
    slot: 1,
    name: 'Test Boss',
    admin: true,
  });
  assert.equal(relogin.status, 200);
  const revAfter = db.prepare('SELECT revision FROM club_state WHERE id=1').get().revision;
  assert.equal(revAfter, revBefore);

  // Name colliding with a real player is rejected (409).
  const clash = await post('/api/member/staging-login', {
    key: ADMIN_KEY,
    slot: 2,
    name: 'nut',
  });
  assert.equal(clash.status, 409);

  // Slot 2: regular player linked to both sena and 88.
  const playerRes = await post('/api/member/staging-login', {
    key: ADMIN_KEY,
    slot: 2,
    name: 'Test Regular',
    gender: 'F',
    admin: false,
  });
  assert.equal(playerRes.status, 200);
  const playerCookie = cookiePair(playerRes);
  assert.deepEqual(await (await get('/api/session', { cookie: playerCookie })).json(), {
    canEdit: false,
    via: null,
  });
  for (const club of ['sena', '88']) {
    const me = await (await get('/api/member?club=' + club, { cookie: playerCookie })).json();
    assert.equal(me.loggedIn, true);
    assert.equal(me.link?.player_id, stagingSlotPlayerId(2));
    assert.equal(me.link?.status, 'approved');
  }

  // Slot 3: unlinked account for onboarding tests.
  const unlinkedRes = await post('/api/member/staging-login', {
    key: ADMIN_KEY,
    slot: 3,
    unlinked: true,
  });
  assert.equal(unlinkedRes.status, 200);
  const unlinkedCookie = cookiePair(unlinkedRes);
  const me3 = await (await get('/api/member', { cookie: unlinkedCookie })).json();
  assert.equal(me3.loggedIn, true);
  assert.equal(me3.link, null);
  const choices = await (await get('/api/member/choices', { cookie: unlinkedCookie })).json();
  assert.ok(choices.players.some(p => p.name === 'Nut'));
});

test('staging-cleanup removes test sessions/links and optionally prunes test players from rosters', async t => {
  const { db, post, get } = fixture(t);

  const login1 = await post('/api/member/staging-login', {
    key: ADMIN_KEY,
    slot: 1,
    admin: true,
  });
  const cookie1 = cookiePair(login1);
  assert.equal((await (await get('/api/member', { cookie: cookie1 })).json()).loggedIn, true);

  const cleanup = await post(
    '/api/member/staging-cleanup',
    { key: ADMIN_KEY, slots: [1], removeFromRoster: true },
    { cookie: cookie1 },
  );
  assert.equal(cleanup.status, 200);
  const body = await cleanup.json();
  assert.deepEqual(body.cleanedSlots, [1]);
  assert.deepEqual(body.removedFromRoster, ['sena', '88']);
  assert.match(cleanup.headers.get('Set-Cookie') || '', /Max-Age=0/);

  // Session is revoked and test player removed while real players remain intact.
  assert.equal((await (await get('/api/member', { cookie: cookie1 })).json()).loggedIn, false);
  const state = JSON.parse(db.prepare('SELECT payload FROM club_state WHERE id=1').get().payload);
  assert.deepEqual(
    state.players.map(p => p.id),
    ['p0', 'p1'],
  );
});

test('staging-simulate runs Badbot commands, postbacks, booking notices, and LINE validate without replying', async t => {
  const { db, post, get, calls } = fixture(t);

  // Menu command works even before a LINE group is paired.
  const menuRes = await post('/api/line/staging-simulate', {
    key: ADMIN_KEY,
    text: 'badbot',
    validate: true,
  });
  assert.equal(menuRes.status, 200);
  const menuBody = await menuRes.json();
  assert.equal(menuBody.matched, true);
  assert.equal(menuBody.handled, true);
  assert.equal(menuBody.pairedGroup, false);
  assert.equal(menuBody.action.kind, 'menu');
  assert.deepEqual(menuBody.messageTypes, ['flex']);
  assert.equal(menuBody.validation.ok, true);
  assert.equal(menuBody.validation.status, 200);
  // Never called Reply or Push API.
  assert.ok(!calls.some(c => c.url.includes('/message/reply') || c.url.includes('/message/push')));

  // Postback works.
  const pbRes = await post('/api/line/staging-simulate', {
    key: ADMIN_KEY,
    postback: 'badbot:roster:sena',
  });
  assert.equal(pbRes.status, 200);
  const pbBody = await pbRes.json();
  assert.equal(pbBody.action.kind, 'roster');
  assert.deepEqual(pbBody.messageTypes, ['flex']);

  // Real booking -> notice #xxxxx -> simulate preserves notice when consumeNotice=false.
  const login = await post('/api/member/staging-login', {
    key: ADMIN_KEY,
    slot: 1,
    name: 'Test Booker',
    admin: true,
  });
  const cookie = cookiePair(login);
  const bookingState = await (await get('/api/booking', { cookie })).json();
  const enableRes = await post(
    '/api/booking',
    {
      action: 'settings',
      settingsVersion: bookingState.settingsVersion,
      settings: { ...bookingState.settings, enabled: true },
    },
    { cookie },
  );
  const enabledData = await enableRes.json();
  assert.equal(enableRes.status, 200, JSON.stringify(enabledData));

  // Pick an upcoming Saturday so the test never depends on a hardcoded calendar year
  // and never collides with Sena's regular Tue/Thu slots.
  const d = new Date(Date.now() + 86400000);
  while (d.getUTCDay() !== 6) d.setUTCDate(d.getUTCDate() + 1);
  const specialDate = d.toISOString().slice(0, 10);
  const saveSpecial = await post(
    '/api/booking',
    {
      action: 'specialSave',
      revision: enabledData.revision,
      date: specialDate,
      title: 'ตีพิเศษทดสอบ',
      start: '18:00',
      end: '20:00',
      capacity: 12,
      rounds: 10,
      venue: 'Test Court',
    },
    { cookie },
  );
  const specialData = await saveSpecial.json();
  assert.equal(saveSpecial.status, 200, JSON.stringify(specialData));
  assert.ok(specialData.notice?.text, 'specialSave should emit a LINE notice with #code');

  const sim1 = await post('/api/line/staging-simulate', {
    key: ADMIN_KEY,
    text: specialData.notice.text,
    consumeNotice: false,
  });
  assert.equal(sim1.status, 200);
  const sim1Body = await sim1.json();
  assert.equal(sim1Body.handled, true);
  assert.equal(sim1Body.notice?.kind, 'specialNew');
  assert.deepEqual(sim1Body.messageTypes, ['flex']);

  // Running again still works because consumeNotice was false; now consume it.
  const sim2 = await post('/api/line/staging-simulate', {
    key: ADMIN_KEY,
    text: specialData.notice.text,
    consumeNotice: true,
  });
  assert.equal((await sim2.json()).handled, true);

  // Third run sees the consumed notice as already handled.
  const sim3 = await post('/api/line/staging-simulate', {
    key: ADMIN_KEY,
    text: specialData.notice.text,
  });
  assert.equal((await sim3.json()).handled, false);

  // Unmatched text returns matched: false cleanly.
  const plain = await post('/api/line/staging-simulate', {
    key: ADMIN_KEY,
    text: 'สวัสดีทุกคน',
  });
  assert.equal(plain.status, 200);
  assert.equal((await plain.json()).matched, false);

  // Real member LINE userIds are redacted in simulated bill mention responses.
  db.prepare('INSERT OR REPLACE INTO line_groups VALUES(?,?,NULL,NULL)').run(
    'sena',
    'C_real_group',
  );
  db.prepare(
    "INSERT OR REPLACE INTO member_links VALUES(?,'sena','p0','Nut','existing','approved','t')",
  ).run(REAL_UID);
  db.prepare(
    'INSERT INTO bills (id,club,session_date,revision,payload,closed_at,slips_removed) VALUES(?,?,?,?,?,NULL,0)',
  ).run(
    'bill-1',
    'sena',
    '2027-01-02',
    1,
    JSON.stringify({
      id: 'bill-1',
      sessionDate: '2027-01-02',
      payers: [
        {
          id: 'pay-1',
          payerKey: 'member:p0',
          name: 'Nut',
          amount: 15000,
          status: 'unpaid',
          token: 'tok-1',
        },
      ],
    }),
  );

  const billSim = await post('/api/line/staging-simulate', {
    key: ADMIN_KEY,
    text: 'badbot bill oneshot',
  });
  assert.equal(billSim.status, 200);
  const billBody = await billSim.json();
  assert.equal(billBody.pairedGroup, true);
  assert.ok(billBody.mentionCount >= 1);
  assert.ok(
    !JSON.stringify(billBody).includes(REAL_UID),
    'real member LINE userId must never appear in simulation output',
  );
});
