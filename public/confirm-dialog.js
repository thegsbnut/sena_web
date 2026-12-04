// Shared app-styled <dialog> confirmation helper (replaces native browser confirm()).
(() => {
  let parts = null;
  let pending = null;

  function finish(result) {
    if (!pending) return;
    const resolve = pending;
    pending = null;
    if (parts?.dialog.open) parts.dialog.close();
    resolve(Boolean(result));
  }

  function ensureDialog() {
    if (parts) return parts;
    if (
      typeof document === 'undefined' ||
      typeof document.createElement !== 'function' ||
      !document.body
    )
      return null;
    const dialog = document.createElement('dialog');
    dialog.id = 'senaConfirmDialog';
    dialog.className = 'sena-confirm-dialog';
    dialog.setAttribute('aria-labelledby', 'senaConfirmTitle');
    dialog.setAttribute('aria-describedby', 'senaConfirmMessage senaConfirmWarning');

    const titleEl = document.createElement('h2');
    titleEl.id = 'senaConfirmTitle';
    titleEl.className = 'sena-confirm-title';

    const msgEl = document.createElement('p');
    msgEl.id = 'senaConfirmMessage';
    msgEl.className = 'sena-confirm-message';

    const warnEl = document.createElement('p');
    warnEl.id = 'senaConfirmWarning';
    warnEl.className = 'sena-confirm-warning';
    warnEl.hidden = true;

    const actions = document.createElement('div');
    actions.className = 'sena-confirm-actions';

    const okBtn = document.createElement('button');
    okBtn.id = 'senaConfirmOk';
    okBtn.type = 'button';
    okBtn.className = 'sena-confirm-ok';

    const cancelBtn = document.createElement('button');
    cancelBtn.id = 'senaConfirmCancel';
    cancelBtn.type = 'button';
    cancelBtn.className = 'sena-confirm-cancel';

    actions.append(okBtn, cancelBtn);
    dialog.append(titleEl, msgEl, warnEl, actions);
    document.body.append(dialog);

    if (typeof dialog.showModal !== 'function') {
      dialog.remove?.();
      return null;
    }

    okBtn.addEventListener('click', () => finish(true));
    cancelBtn.addEventListener('click', () => finish(false));
    dialog.addEventListener('click', event => {
      if (event.target === dialog) finish(false);
    });
    dialog.addEventListener('cancel', event => {
      event.preventDefault?.();
      finish(false);
    });
    dialog.addEventListener('close', () => finish(false));

    parts = { dialog, titleEl, msgEl, warnEl, okBtn, cancelBtn };
    return parts;
  }

  window.SenaConfirm = function senaConfirm(input) {
    const opts =
      typeof input === 'string' ? { title: 'ยืนยันการทำรายการ', message: input } : input || {};
    const title = opts.title || 'ยืนยันการทำรายการ';
    const message = opts.message || '';
    const warning = opts.warning || '';
    const confirmText = opts.confirmText || 'ยืนยัน';
    const cancelText = opts.cancelText || 'กลับ';
    const danger = Boolean(opts.danger);

    const ui = ensureDialog();
    if (!ui) {
      const text = [title, message, warning].filter(Boolean).join('\n\n');
      return Promise.resolve(typeof confirm === 'function' ? confirm(text) : true);
    }
    if (ui.dialog.open || pending) return Promise.resolve(false);

    ui.titleEl.textContent = title;
    ui.msgEl.textContent = message;
    ui.warnEl.textContent = warning;
    ui.warnEl.hidden = !warning;
    ui.okBtn.textContent = confirmText;
    ui.cancelBtn.textContent = cancelText;
    ui.okBtn.classList.toggle('is-danger', danger);

    return new Promise(resolve => {
      pending = resolve;
      ui.dialog.showModal();
      (danger ? ui.cancelBtn : ui.okBtn).focus?.({ preventScroll: true });
    });
  };
})();
