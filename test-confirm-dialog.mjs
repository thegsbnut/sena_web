import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import vm from 'node:vm';

function loadDialogSandbox({ hasShowModal = true, nativeConfirm = () => false } = {}) {
  const byId = new Map();
  const makeNode = tag => {
    const listeners = new Map();
    const classes = new Set();
    const node = {
      tagName: tag.toUpperCase(),
      id: '',
      className: '',
      type: '',
      hidden: false,
      open: false,
      textContent: '',
      focused: false,
      removed: false,
      setAttribute() {},
      append(...children) {
        for (const c of children) if (c.id) byId.set(c.id, c);
      },
      classList: {
        toggle(name, on) {
          if (on) classes.add(name);
          else classes.delete(name);
        },
        contains: name => classes.has(name),
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      dispatch(type, event = {}) {
        for (const fn of listeners.get(type) || []) fn(event);
      },
      focus() {
        for (const el of byId.values()) el.focused = false;
        node.focused = true;
      },
      remove() {
        node.removed = true;
      },
    };
    if (tag === 'dialog' && hasShowModal) {
      node.showModal = () => {
        node.open = true;
      };
      node.close = () => {
        node.open = false;
      };
    }
    return node;
  };
  const body = makeNode('body');
  const confirmCalls = [];
  const sandbox = {
    document: {
      body,
      createElement: tag => makeNode(tag),
    },
    confirm: text => {
      confirmCalls.push(text);
      return nativeConfirm(text);
    },
  };
  sandbox.window = sandbox;
  vm.runInNewContext(readFileSync('./public/confirm-dialog.js', 'utf8'), sandbox);
  return { sandbox, byId, confirmCalls };
}

test('SenaConfirm renders via textContent, resolves button clicks, backdrop, cancel, and focus safety', async () => {
  const { sandbox, byId } = loadDialogSandbox();
  const okBtn = () => byId.get('senaConfirmOk');
  const cancelBtn = () => byId.get('senaConfirmCancel');
  const dialog = () => byId.get('senaConfirmDialog');

  // Normal confirmation: OK focused, no danger class, warning hidden, resolves true on OK click.
  const p1 = sandbox.window.SenaConfirm({
    title: 'จัดคู่ใหม่?',
    message: '<img src=x onerror=alert(1)>',
    confirmText: 'จัดคู่เลย',
  });
  assert.equal(dialog().open, true);
  assert.equal(byId.get('senaConfirmTitle').textContent, 'จัดคู่ใหม่?');
  assert.equal(byId.get('senaConfirmMessage').textContent, '<img src=x onerror=alert(1)>');
  assert.equal(byId.get('senaConfirmWarning').hidden, true);
  assert.equal(okBtn().classList.contains('is-danger'), false);
  assert.equal(okBtn().focused, true);

  // Double-opening while dialog is open resolves false immediately without replacing text.
  assert.equal(await sandbox.window.SenaConfirm({ title: 'ซ้อนทับ' }), false);
  assert.equal(byId.get('senaConfirmTitle').textContent, 'จัดคู่ใหม่?');

  okBtn().dispatch('click');
  assert.equal(await p1, true);
  assert.equal(dialog().open, false);

  // Danger mode: Cancel focused, warning shown, .is-danger set, resolves false on Cancel/backdrop/Esc.
  const p2 = sandbox.window.SenaConfirm({
    title: 'ยกเลิกรอบ?',
    message: 'มีคนลงชื่อ 8 คน',
    warning: '⚠ วันนี้เป็นวันแข่ง Cup',
    confirmText: 'ยืนยันยกเลิก',
    danger: true,
  });
  assert.equal(okBtn().classList.contains('is-danger'), true);
  assert.equal(cancelBtn().focused, true);
  assert.equal(byId.get('senaConfirmWarning').hidden, false);
  assert.equal(byId.get('senaConfirmWarning').textContent, '⚠ วันนี้เป็นวันแข่ง Cup');
  cancelBtn().dispatch('click');
  assert.equal(await p2, false);

  // Backdrop click and cancel (Escape) event both resolve false.
  const p3 = sandbox.window.SenaConfirm('ยืนยัน?');
  dialog().dispatch('click', { target: dialog() });
  assert.equal(await p3, false);

  const p4 = sandbox.window.SenaConfirm('ยืนยันอีกครั้ง?');
  let prevented = false;
  dialog().dispatch('cancel', {
    preventDefault() {
      prevented = true;
    },
  });
  assert.equal(prevented, true);
  assert.equal(await p4, false);
});

test('SenaConfirm falls back to native confirm() when showModal is unavailable', async () => {
  const { sandbox, confirmCalls } = loadDialogSandbox({
    hasShowModal: false,
    nativeConfirm: () => true,
  });
  const ok = await sandbox.window.SenaConfirm({
    title: 'ยืนยัน?',
    message: 'รายละเอียด',
    warning: 'คำเตือน',
  });
  assert.equal(ok, true);
  assert.equal(confirmCalls.length, 1);
  assert.match(confirmCalls[0], /ยืนยัน\?/);
  assert.match(confirmCalls[0], /รายละเอียด/);
  assert.match(confirmCalls[0], /คำเตือน/);
});

test('pages load confirm-dialog assets and no public script uses raw browser confirm() directly', () => {
  for (const file of ['court.html', 'billing.html', 'queue.html']) {
    const html = readFileSync(new URL('./public/' + file, import.meta.url), 'utf8');
    assert.match(html, /\/confirm-dialog\.css\?v=20261203-confirm/, file);
    assert.match(html, /\/confirm-dialog\.js\?v=20261203-confirm/, file);
  }
  const allowedFallback = new Set(['confirm-dialog.js', 'leaderboard.js']);
  for (const file of readdirSync('./public').filter(f => f.endsWith('.js'))) {
    if (allowedFallback.has(file)) continue;
    const src = readFileSync(new URL('./public/' + file, import.meta.url), 'utf8');
    assert.doesNotMatch(src, /\bconfirm\s*\(/, file + ' still calls raw confirm()');
  }
});
