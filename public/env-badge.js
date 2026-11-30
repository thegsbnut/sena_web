// Marks the staging site (sena-web-staging.*) so nobody mistakes it for production:
// orange "🧪 STAGING" bar across the top, 🧪 in the browser tab, orange theme-color.
// Production does nothing. Loaded (not deferred) in the <head> of every page in public/;
// test-env-badge.mjs checks each HTML page includes it. Inside the bills iframe only the
// parent page draws the bar.
(() => {
  if (!/(^|[.-])staging[.-]/.test(location.hostname)) return;
  const root = document.documentElement;
  root.classList.add('is-staging');
  if (!document.title.startsWith('🧪')) document.title = '🧪 ' + document.title;
  const theme = () => {
    let meta = document.querySelector('meta[name="theme-color"]');
    if (!meta) {
      meta = document.createElement('meta');
      meta.name = 'theme-color';
      document.head.appendChild(meta);
    }
    meta.content = '#c2410c';
  };
  theme();
  let embedded = false;
  try {
    embedded = window.self !== window.top;
  } catch {
    embedded = true;
  }
  if (embedded) return;
  const style = document.createElement('style');
  // A 20px bar across the top; the page is pushed down by the same height so nothing hides under it.
  style.textContent =
    '.staging-bar{position:fixed;top:0;left:0;right:0;z-index:2147483647;pointer-events:none;box-sizing:border-box;' +
    'height:calc(20px + env(safe-area-inset-top));padding-top:env(safe-area-inset-top);text-align:center;' +
    'background:repeating-linear-gradient(-45deg,#c2410c 0 12px,#ea580c 12px 24px);color:#fff;' +
    'font:700 11px/20px system-ui,sans-serif;letter-spacing:.06em;box-shadow:0 1px 4px rgba(0,0,0,.3)}' +
    'html.is-staging body{margin-top:20px}';
  document.head.appendChild(style);
  const draw = () => {
    if (document.querySelector('.staging-bar')) return;
    const bar = document.createElement('div');
    bar.className = 'staging-bar';
    bar.textContent = '🧪 STAGING · เว็บทดสอบ';
    bar.setAttribute('aria-hidden', 'true');
    document.body.append(bar);
  };
  if (document.body) draw();
  else document.addEventListener('DOMContentLoaded', draw);
})();
