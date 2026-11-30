import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('./public/env-badge.js', import.meta.url), 'utf8');

test('every page in public/ loads env-badge.js', () => {
  const pages = readdirSync(new URL('./public/', import.meta.url)).filter(f => f.endsWith('.html'));
  assert.ok(pages.length >= 5);
  for (const page of pages) {
    const html = readFileSync(new URL('./public/' + page, import.meta.url), 'utf8');
    assert.match(html, /<script src="\/env-badge\.js[^"]*"><\/script>/, page);
  }
});

function run(hostname, { embedded = false } = {}) {
  const added = [];
  const classes = new Set();
  const meta = { content: '#153b32' };
  const el = () => ({ setAttribute() {}, className: '', textContent: '' });
  const document = {
    title: 'SENA Court',
    documentElement: { classList: { add: c => classes.add(c) } },
    head: { appendChild: n => added.push(n) },
    body: { append: (...n) => added.push(...n) },
    querySelector: sel => (sel.startsWith('meta') ? meta : null),
    createElement: el,
    addEventListener() {},
  };
  const window = {};
  window.self = window;
  window.top = embedded ? {} : window;
  vm.runInNewContext(source, { document, window, location: { hostname } });
  return { document, classes, meta, added };
}

test('production is left untouched', () => {
  for (const host of [
    'sena-web.thegsbnut.workers.dev',
    'localhost',
    'sena-web-next.thegsbnut.workers.dev',
  ]) {
    const r = run(host);
    assert.equal(r.document.title, 'SENA Court', host);
    assert.equal(r.classes.size, 0, host);
    assert.equal(r.meta.content, '#153b32', host);
    assert.equal(r.added.length, 0, host);
  }
});

test('staging gets the bar and title mark', () => {
  const r = run('sena-web-staging.thegsbnut.workers.dev');
  assert.equal(r.document.title, '🧪 SENA Court');
  assert.ok(r.classes.has('is-staging'));
  assert.equal(r.meta.content, '#c2410c');
  assert.equal(r.added.filter(n => n.className === 'staging-bar').length, 1);
});

test('staging inside the bills iframe marks the title only', () => {
  const r = run('sena-web-staging.thegsbnut.workers.dev', { embedded: true });
  assert.equal(r.document.title, '🧪 SENA Court');
  assert.equal(r.added.length, 0);
});
