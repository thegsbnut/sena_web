(() => {
  const params = new URLSearchParams(location.search);
  const club = params.get('club') === '88' ? '88' : 'sena';
  let id = params.get('bill');
  const manage = params.get('manage') === '1';
  const collect = params.get('collect') === '1';
  const requestedBill = params.get('focusBill');
  const focusBill = /^[a-f0-9]{32}$/.test(requestedBill ?? '') ? requestedBill : null;
  const payerToken = new URLSearchParams(location.hash.slice(1)).get('pay');
  const root = document.querySelector('#billing');
  const status = document.querySelector('#status');
  const receipt = document.querySelector('#receipt');
  const paymentQr = document.querySelector('#paymentQr');
  const qrImage = paymentQr.querySelector('img');
  const qrSaveHint = paymentQr.querySelector('#paymentQrSaveHint');
  const qrPhotoFallback =
    'กดค้างที่รูป QR แล้วเลือกบันทึกรูปภาพ ถ้าเปิดจาก LINE แล้วไม่มีตัวเลือกนี้ ให้เปิดหน้าบิลใน Safari หรือ Chrome';
  let qrPhoto, qrPhotoUrl;
  const clubName = value => (value === '88' ? '88' : 'OneShot');
  const money = cents =>
    (cents / 100).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const escape = value =>
    String(value ?? '').replace(
      /[&<>"']/g,
      c =>
        ({
          '&': '&amp;',
          '<': '&lt;',
          '>': '&gt;',
          '"': '&quot;',
          "'": '&#39;',
        })[c],
    );
  const dateLabel = value =>
    new Intl.DateTimeFormat('th-TH', { dateStyle: 'medium', timeZone: 'Asia/Bangkok' }).format(
      new Date(value + 'T12:00:00+07:00'),
    );
  const withdrawalTime = value =>
    new Date(value).toLocaleString('th-TH', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      timeZone: 'Asia/Bangkok',
    }) + ' น.';
  const states = {
    unpaid: 'ยังไม่จ่าย',
    review: 'รอตรวจสลิป',
    rejected: 'ส่งสลิปใหม่',
    paid: 'จ่ายแล้ว',
  };
  const order = { unpaid: 0, rejected: 1, review: 2, paid: 3 };
  let memberSession = null;
  let busy = false,
    slipUrl,
    bill,
    adminList,
    sessions = [],
    attendees = [],
    memberList = [],
    editing = false;
  const validPromptPay = value => /^(?:0[0-9]{9}|[0-9]{13})$/.test(value);
  const clubQuery = club === '88' ? '?club=88' : '';
  let embedded = false;
  try {
    embedded = window.self !== window.top;
  } catch {
    embedded = true;
  }
  document.body.classList.toggle('embedded', embedded);
  // In the court page's frame: keep swipes at the top/bottom edge inside the frame.
  document.documentElement.classList.toggle('embedded', embedded);
  const isHomeInit = !id && !collect && params.get('custom') !== 'new';
  if (isHomeInit) document.body.classList.add('home');
  document.querySelector('#back').href = '/court' + clubQuery + '#booking';
  const picker = document.querySelector('#venuePicker');
  const clubSelect = picker.querySelector('select');
  clubSelect.value = club;
  clubSelect.addEventListener('change', () => {
    const next = clubSelect.value === '88' ? '88' : 'sena';
    if (next === club) return;
    if (embedded) {
      parent.postMessage({ type: 'bills-club', club: next }, location.origin);
      return;
    }
    location.assign('/billing.html?club=' + encodeURIComponent(next));
  });
  for (const link of document.querySelectorAll('.next-tabbar [data-go]'))
    link.href = '/court' + clubQuery + '#' + link.dataset.go;
  document.querySelector('.next-tabbar .tab.active').href = '/billing.html' + clubQuery;
  const slipPreview = document.querySelector('#slipPreview');
  const receiptInfo = receipt.querySelector('#receiptInfo');
  const receiptAi = receipt.querySelector('#receiptAi');
  const receiptActions = receipt.querySelector('#receiptActions');
  let receiptContext = null;
  receipt.addEventListener('close', () => {
    if (slipUrl) URL.revokeObjectURL(slipUrl);
    slipUrl = undefined;
    receiptContext = null;
    receipt.querySelector('img').removeAttribute('src');
    receiptInfo.textContent = '';
    receiptAi.innerHTML = '';
    receiptActions.innerHTML = '<button type="button" data-receipt-action="close">ปิดสลิป</button>';
  });
  receiptActions.addEventListener('click', event => {
    const btn = event.target.closest('[data-receipt-action]');
    if (!btn) return;
    const act = btn.dataset.receiptAction;
    const ctx = receiptContext;
    receipt.close();
    if (act === 'approve') ctx?.onApprove?.();
    if (act === 'reject') ctx?.onReject?.();
  });
  function openReceiptModal(blob, ctx = {}) {
    if (slipUrl) URL.revokeObjectURL(slipUrl);
    slipUrl = URL.createObjectURL(blob);
    receiptContext = ctx;
    receiptInfo.textContent = ctx.title || '';
    receiptAi.innerHTML = ctx.aiHtml || '';
    receipt.querySelector('img').src = slipUrl;
    const buttons = [];
    if (ctx.onApprove)
      buttons.push(
        '<button type="button" class="primary" data-receipt-action="approve">ยืนยันจ่าย</button>',
      );
    if (ctx.onReject)
      buttons.push('<button type="button" data-receipt-action="reject">ให้ส่งใหม่</button>');
    buttons.push('<button type="button" data-receipt-action="close">ปิดสลิป</button>');
    receiptActions.innerHTML = buttons.join('');
    receipt.showModal();
    message('');
  }
  let previewUrl, previewResolve, previewOnRetake;
  slipPreview.addEventListener('close', () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = undefined;
    previewOnRetake = undefined;
    slipPreview.querySelector('img').removeAttribute('src');
    const resolve = previewResolve;
    previewResolve = undefined;
    resolve?.('cancel');
  });
  for (const [id, result] of [
    ['#slipPreviewConfirm', 'confirm'],
    ['#slipPreviewRetake', 'retake'],
    ['#slipPreviewCancel', 'cancel'],
  ])
    slipPreview.querySelector(id).addEventListener('click', () => {
      const resolve = previewResolve;
      const onRetake = previewOnRetake;
      previewResolve = undefined;
      previewOnRetake = undefined;
      slipPreview.close();
      if (result === 'retake') onRetake?.();
      resolve?.(result);
    });
  function previewSlip(file, metaText, onRetake) {
    if (!file || file.size > 20 * 1024 * 1024)
      return Promise.reject(Error('เลือกรูปสลิปขนาดไม่เกิน 20 MB'));
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = URL.createObjectURL(file);
    previewOnRetake = onRetake;
    slipPreview.querySelector('#slipPreviewMeta').textContent = metaText;
    slipPreview.querySelector('img').src = previewUrl;
    window.SenaLineNotice?.preload();
    slipPreview.showModal();
    return new Promise(resolve => {
      previewResolve = resolve;
    });
  }
  paymentQr.addEventListener('close', () => {
    if (qrPhotoUrl) URL.revokeObjectURL(qrPhotoUrl);
    qrPhoto = qrPhotoUrl = undefined;
    qrImage.removeAttribute('src');
  });
  // Share/save the QR image: the system share sheet offers "Save Image"; otherwise show the hint.
  async function shareQrPhoto(photo, hint) {
    const data = { files: [photo] };
    if (!photo || !navigator.share || !navigator.canShare?.(data)) {
      hint.textContent = qrPhotoFallback;
      return;
    }
    try {
      await navigator.share(data);
    } catch (error) {
      if (error.name !== 'AbortError') hint.textContent = qrPhotoFallback;
    }
  }
  // The server draws the QR as SVG; turn it into a PNG File so it can be saved to Photos.
  async function qrPng(svgBlob) {
    const url = URL.createObjectURL(svgBlob);
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      canvas.getContext('2d').drawImage(image, 0, 0);
      const png = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
      if (!png) throw Error('เตรียมรูป QR ไม่สำเร็จ กรุณาลองอีกครั้ง');
      return new File([png], 'promptpay.png', { type: 'image/png' });
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  paymentQr
    .querySelector('#paymentQrSave')
    .addEventListener('click', () => shareQrPhoto(qrPhoto, qrSaveHint));

  function endpoint(action, payer) {
    const url = new URL('/api/billing', location.origin);
    url.searchParams.set('club', club);
    if (id) url.searchParams.set('bill', id);
    if (action) url.searchParams.set('action', action);
    if (payer) url.searchParams.set('payer', payer);
    return url;
  }
  // Payments and organizer bill changes answer with a LINE group notice (line-notice.js).
  const notifying = action =>
    ['upload', 'upload-batch', 'cash', 'review', 'cancel', 'restore', 'edit'].includes(action);
  const PAYMENT_NOTICE_STATUS = {
    pending: 'กำลังแจ้งในกลุ่ม LINE… รอสักครู่ก่อนปิดหน้านี้',
    sent: '✓ แจ้งในกลุ่ม LINE แล้ว',
    failed: 'แจ้งในกลุ่ม LINE ไม่สำเร็จ (บันทึกจ่ายแล้ว)',
  };
  const paymentFeedback = document.querySelector('#paymentFeedback');
  const paymentFeedbackTitle = paymentFeedback?.querySelector('#paymentFeedbackTitle');
  const paymentFeedbackMessage = paymentFeedback?.querySelector('#paymentFeedbackMessage');
  const paymentFeedbackNotice = paymentFeedback?.querySelector('#paymentFeedbackNotice');
  const paymentFeedbackResend = paymentFeedback?.querySelector('#paymentFeedbackResend');
  let noticeDeliveries = 0,
    lastNoticeDelivery = null,
    feedbackNotice = null;
  function showPaymentNoticeStatus(delivery) {
    if (!paymentFeedback || !paymentFeedbackNotice || !paymentFeedbackResend) return;
    const show = state => {
      if (paymentFeedback.dataset.delivery !== String(delivery.id)) return;
      paymentFeedbackNotice.hidden = !PAYMENT_NOTICE_STATUS[state];
      paymentFeedbackNotice.textContent = PAYMENT_NOTICE_STATUS[state] || '';
      paymentFeedbackNotice.className = 'payment-feedback-notice is-' + state;
      paymentFeedbackResend.hidden = state !== 'failed';
      paymentFeedbackResend.disabled = false;
    };
    paymentFeedback.dataset.delivery = String(delivery.id);
    feedbackNotice = delivery.notice;
    show('pending');
    delivery.done.then(
      result => show(result?.state),
      () => show('failed'),
    );
  }
  function showPaymentFeedback(titleText, detailText, delivery = null) {
    if (!paymentFeedback || typeof paymentFeedback.showModal !== 'function') {
      message(titleText);
      return;
    }
    message('');
    paymentFeedbackTitle.textContent = titleText;
    paymentFeedbackMessage.textContent = detailText;
    paymentFeedbackNotice.hidden = true;
    paymentFeedbackResend.hidden = true;
    delete paymentFeedback.dataset.delivery;
    if (delivery) showPaymentNoticeStatus({ ...delivery, id: ++noticeDeliveries });
    if (!paymentFeedback.open) paymentFeedback.showModal();
  }
  paymentFeedbackResend?.addEventListener('click', () => {
    if (!feedbackNotice || !window.SenaLineNotice) return;
    paymentFeedbackResend.disabled = true;
    showPaymentNoticeStatus({
      id: ++noticeDeliveries,
      notice: feedbackNotice,
      done: window.SenaLineNotice.send(feedbackNotice),
    });
  });
  function noticeFrom(action, value) {
    lastNoticeDelivery = null;
    if (notifying(action) && value?.notice && window.SenaLineNotice) {
      lastNoticeDelivery = {
        notice: value.notice,
        done: window.SenaLineNotice.send(value.notice),
      };
    }
    return value;
  }
  async function request(action, options = {}, payer, amount, paymentRevision) {
    if (notifying(action)) window.SenaLineNotice?.preload();
    const headers = new Headers(options.headers);
    if (payerToken) headers.set('X-Bill-Token', payerToken);
    const url = endpoint(action, payer);
    if (amount !== undefined) url.searchParams.set('amount', amount);
    if (paymentRevision !== undefined) url.searchParams.set('paymentRevision', paymentRevision);
    if (action === 'sessions') {
      url.searchParams.delete('bill');
      if (bill?.club) url.searchParams.set('club', bill.club);
      if (params.has('date')) url.searchParams.set('date', params.get('date'));
    }
    const response = await fetch(url, { ...options, headers, cache: 'no-store' });
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw Error(error.error || 'เชื่อมต่อระบบบิลไม่สำเร็จ');
    }
    return ['slip', 'qr'].includes(action)
      ? response.blob()
      : noticeFrom(action, await response.json());
  }
  function post(action, data) {
    return request(action, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
  }
  // Organizer-only AI slip check lines; all text is escaped before innerHTML.
  function aiLines(p) {
    const text = window.SlipCheckText,
      check = p.aiCheck;
    if (!text || !check || !p.hasSlip) return '';
    if (check.state !== 'done')
      return `<small class="ai-check info">${text.stale(check) ? '⏳ AI ตรวจไม่สำเร็จ' : '⏳ กำลังตรวจสลิปด้วย AI…'}</small>`;
    return check.reasons
      .map(reason => {
        const d = text.describe(reason, check);
        return `<small class="ai-check ${d.level}">🤖 ${d.icon} ${escape(d.text)}</small>`;
      })
      .join('');
  }
  const bundleTag = p =>
    p?.bundle?.count > 1
      ? `<small class="bundle-tag">โอนรวม ${p.bundle.count} บิล · ${money(p.bundle.total)} บ.</small>`
      : '';
  let statusTimer = null;
  function message(text, error = false, { persist = false } = {}) {
    clearTimeout(statusTimer);
    statusTimer = null;
    status.textContent = text;
    status.classList.toggle('error', error);
    if (text && !error && !persist) {
      statusTimer = setTimeout(() => {
        if (!busy && status.textContent === text) message('');
      }, 3500);
    }
  }
  status.addEventListener('click', () => {
    if (!busy) message('');
  });
  async function run(operation) {
    if (busy) return;
    busy = true;
    root.setAttribute('aria-busy', 'true');
    message('กำลังดำเนินการ…', false, { persist: true });
    try {
      await operation();
    } catch (error) {
      message(error.message, true);
    } finally {
      busy = false;
      root.removeAttribute('aria-busy');
      if (status.textContent === 'กำลังดำเนินการ…') message('');
    }
  }
  function linkToBill(billId, admin = false) {
    const url = new URL('/billing.html', location.origin);
    url.searchParams.set('bill', billId);
    if (admin) {
      url.searchParams.set('manage', '1');
      url.searchParams.set('club', club);
    }
    return url;
  }
  const copyFeedback = new WeakMap();
  function flashCopied(button, label = 'คัดลอกแล้ว ✓') {
    if (!button) return;
    const prev = copyFeedback.get(button);
    const originalText = prev ? prev.text : button.textContent;
    if (prev) clearTimeout(prev.timer);
    button.textContent = label;
    button.classList.add('is-copied');
    const timer = setTimeout(() => {
      button.textContent = originalText;
      button.classList.remove('is-copied');
      copyFeedback.delete(button);
    }, 2000);
    copyFeedback.set(button, { text: originalText, timer });
  }
  async function copy(value, trigger) {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      const box = document.createElement('textarea');
      box.value = value;
      box.setAttribute('aria-label', 'ข้อความพร้อมคัดลอก');
      box.readOnly = true;
      root.prepend(box);
      box.select();
      if (document.execCommand('copy')) box.remove();
      else {
        message('กดค้างในช่องข้อความเพื่อคัดลอก', false, { persist: true });
        return;
      }
    }
    if (trigger) flashCopied(trigger);
    message('คัดลอกแล้ว');
  }
  let additionalKey, additionalDate, originalBillId;
  const modeText = { even: 'หารเท่ากัน', manual: 'ใส่ยอดเอง', items: 'แยกรายการ' };
  // Under the bill title: badminton bills show court + shuttle, custom bills show how
  // they were split (and the items). Every name is escaped.
  function costLine(b) {
    if (b.kind !== 'custom')
      return `<p>ค่าคอร์ต ${money(b.court)} + ค่าลูก ${money(b.shuttle)} บาท · จ่ายแล้ว ${b.paid}/${b.count} บิล</p>`;
    const receiver = b.payers.find(p => p.payerKey === b.receiver)?.name;
    return `<p>${modeText[b.mode] || ''}${receiver ? ' · คนออกเงิน ' + escape(receiver) : ''} · จ่ายแล้ว ${b.paid}/${b.count} บิล</p>${(
      b.items || []
    )
      .map(
        item =>
          `<small class="cb-sub">${escape(item.name)} ${money(item.price)} บาท · ${item.names.length} คน</small>`,
      )
      .join('')}`;
  }
  function showBill() {
    if (memberSession?.requireLogin && !manage && !payerToken) {
      (embedded ? window.top : window).location.replace(
        '/liff.html?page=pay&club=' + bill.club + '&bill=' + bill.id,
      );
      return;
    }
    const organizer = manage && Number.isInteger(bill.revision);
    // The organizer sees everything; whoever opened a custom bill manages just that bill.
    const isAdmin = organizer && bill.viewer === 'admin';
    const rosterTab = document.querySelector('.next-tabbar [data-go=roster]');
    if (rosterTab) rosterTab.hidden = !isAdmin;
    const memberReadOnly = memberSession?.requireLogin && !memberSession.loggedIn && !organizer;
    if (bill.cancelled && !organizer) {
      root.innerHTML = '<h1>บิลนี้ถูกยกเลิกแล้ว</h1>';
      message('');
      return;
    }
    const rows = [...bill.payers].sort((a, b) => order[a.status] - order[b.status]);
    const who = payerToken ? rows[0] : null;
    const flagged = organizer ? window.SlipCheckText?.flaggedCount(bill.payers) || 0 : 0;
    const promptpay = validPromptPay(bill.transfer);
    root.innerHTML = `
   ${organizer || payerToken ? `<a class="back-link" href="/billing.html?club=${escape(bill.club)}">← กลับหน้าบิลหลัก</a>` : ''}
   ${isAdmin ? '<button type="button" data-action="mention-diagnostics">ตรวจแท็กบิล LINE</button>' : ''}
   <h1>${bill.kind === 'custom' ? escape(bill.title) : bill.additional ? 'บิลเพิ่มเติม' : 'ค่าใช้จ่าย'} · ${clubName(bill.club)}</h1>
   <p class="muted">${dateLabel(bill.date)} · ผู้ถูกเรียกเก็บ ${bill.people} คน</p>
   <section class="summary">
    <div class="card-title"><h2>ยอดเรียกเก็บ ${money(bill.collection)} บาท</h2><strong class="${bill.outstanding ? 'due' : 'paid'}">${bill.outstanding ? 'ค้าง ' + money(bill.outstanding) + ' บ.' : 'จ่ายครบแล้ว'}</strong></div>
    ${costLine(bill)}
    ${bill.collection > bill.total ? `<p class="muted">ปัดขึ้นรวม ${money(bill.collection - bill.total)} บาท</p>` : ''}
    ${flagged ? `<p class="ai-check warn">🤖 มีสลิปที่ควรตรวจ ${flagged} ใบ</p>` : ''}
   </section>
   ${memberReadOnly ? '<p><a class="button" href="/liff.html?page=pay&club=' + bill.club + '&bill=' + bill.id + '">เข้าสู่ระบบ LINE เพื่อจ่ายบิลของคุณ</a></p>' : ''}${bill.cancelled ? '<p class="error">บิลนี้ถูกยกเลิกแล้ว</p>' : ''}
   ${bill.transfer && !bill.cancelled ? `<section><h2>${promptpay ? 'พร้อมเพย์' : 'ช่องทางโอนเงิน'}</h2><div class="transfer actions"><strong>${escape(bill.transfer)}</strong>${promptpay ? '<button type="button" data-action="copy-promptpay">คัดลอกเลขพร้อมเพย์</button>' : ''}</div></section>` : ''}
   <section>
    <div class="card-title"><h2>${who ? 'ยอดของคุณ' : 'สถานะการชำระ'}</h2><button type="button" data-action="reload">อัปเดต</button></div>
    ${rows
      .map(
        p => `
     <div class="row"><div><strong>${escape(p.name)}</strong>${p.shares > 1 ? ` <small>รวม ${p.shares} คน</small>` : ''}
      <div class="${p.status === 'paid' ? 'paid' : 'due'}">${money(p.amount)} บาท · ${p.method === 'owner' ? 'คนออกเงิน ✓' : p.method === 'cash' ? (p.status === 'paid' ? 'จ่ายเงินสดแล้ว' : 'แจ้งจ่ายเงินสด รอผู้จัดยืนยัน') : states[p.status]}</div>
      ${bundleTag(p)}
      ${organizer ? aiLines(p) : ''}
      ${organizer && p.withdrawals?.length ? p.withdrawals.map(r => `<small class="withdrawal-time">${escape(r.name)} · ถอน ${escape(withdrawalTime(r.withdrawnAt))}</small>`).join('') : ''}${p.note && p.status !== 'paid' ? `<small>${escape(p.note)}</small>` : ''}${p.slipExpired ? '<small class="muted">สลิปถูกลบตามอายุการเก็บแล้ว</small>' : ''}${p.names && p.shares > 1 ? `<small>${escape(p.names.join(', '))}</small>` : ''}</div>
      <div class="actions">
       ${p.hasSlip ? `<button type="button" data-action="slip" data-payer="${p.id}">ดูสลิป</button>` : ''}
       ${organizer && p.hasSlip && p.aiCheck && window.SlipCheckText?.stale(p.aiCheck) ? `<button type="button" data-action="ai-recheck" data-payer="${p.id}">ตรวจอีกครั้ง</button>` : ''}
       ${!memberReadOnly && !bill.cancelled && promptpay && ['unpaid', 'rejected'].includes(p.status) ? `<button type="button" class="primary" data-action="qr" data-payer="${p.id}">จ่ายด้วย QR</button>` : ''}
       ${!memberReadOnly && !bill.cancelled && (promptpay || who) && ['unpaid', 'rejected'].includes(p.status) ? `<button type="button" data-action="upload" data-payer="${p.id}">แนบสลิป</button>` : ''}
       ${who && !organizer && !memberReadOnly && !bill.cancelled && ['unpaid', 'rejected'].includes(p.status) && !p.hasSlip ? `<button type="button" data-action="cash-request" data-payer="${p.id}">จ่ายด้วยเงินสด</button>` : ''}
       ${who && !organizer && !bill.cancelled && p.status === 'review' && p.method === 'cash' ? `<button type="button" data-action="cash-cancel" data-payer="${p.id}">ยกเลิกแจ้งจ่ายเงินสด</button>` : ''}
       ${organizer && !bill.cancelled && p.hasSlip && p.status === 'review' ? `<button type="button" class="primary" data-action="approve" data-payer="${p.id}">ยืนยันจ่าย</button>` : ''}
       ${organizer && !bill.cancelled && p.hasSlip && p.method !== 'cash' && ['review', 'paid'].includes(p.status) ? `<button type="button" data-action="reject" data-payer="${p.id}">ให้ส่งใหม่</button>` : ''}
       ${organizer && !bill.cancelled && (['unpaid', 'rejected'].includes(p.status) || (p.status === 'review' && p.method === 'cash' && !p.hasSlip)) ? `<button type="button" class="${p.status === 'review' ? 'primary' : ''}" data-action="cash" data-payer="${p.id}">รับเงินสด</button>` : ''}
       ${organizer && bill.canUndoCash && p.method === 'cash' ? `<button type="button" data-action="undo-cash" data-payer="${p.id}">${p.status === 'review' ? 'ยังไม่ได้รับเงิน' : 'ยกเลิกรับเงินสด'}</button>` : ''}
      </div></div>`,
      )
      .join('')}
    <input type="file" id="paymentSlip" accept="image/*" hidden>
    ${!memberReadOnly && !bill.cancelled && promptpay && !who ? '<p class="muted">แนบสลิปในแถวชื่อของคุณ ระบบจะบันทึกว่าจ่ายแล้วทันที</p>' : ''}
   </section>
   ${
     organizer
       ? `<div class="actions">${bill.cancelled ? '<button data-action="restore" type="button">เปิดบิลอีกครั้ง</button>' : `<button data-action="share" type="button">คัดลอกบิล / รายชื่อคนค้าง</button><button data-action="edit" type="button">${bill.editable ? 'แก้ไขบิล' : 'แก้เลขพร้อมเพย์'}</button><button data-action="cancel" type="button">ยกเลิกบิล</button>`}${
           isAdmin
             ? `<a class="button" href="/billing.html?manage=1&club=${club}">บิลทั้งหมด</a>`
             : `<a class="button" href="/billing.html?club=${club}">บิลของฉัน</a>`
         }</div>`
       : ''
   }`;
    message('');
  }
  function fillAttendees(date) {
    const previous =
      adminList.bills.find(
        b => b.club === club && b.date === date && !b.additional && b.kind !== 'custom',
      )?.id || (date === params.get('date') ? originalBillId : undefined);
    const notice = root.querySelector('#additionalNotice');
    notice.hidden = !previous;
    if (previous) notice.querySelector('a').href = linkToBill(previous, true).href;
    const source = sessions.find(s => s.date === date);
    attendees = [...(source?.attendees || []), ...(source?.withdrawals || [])].map(row => ({
      ...row,
      attended: !previous && !row.withdrawnAt && row.attended,
    }));
    renderAttendees();
  }
  function renderAttendees() {
    const row = (p, i) =>
      `<label class="attendee"><input type="checkbox" data-index="${i}" ${p.attended ? 'checked' : ''}><span>${escape(p.name)}${p.guest ? ` <small>แขกของ ${escape(p.payer)}</small>` : ''}${p.friend ? ` <small>เพื่อนของ ${escape(p.payer)} · จ่ายรวมกับคนชวน</small>` : ''}${p.withdrawnAt ? `<small class="withdrawal-time">ถอน ${escape(withdrawalTime(p.withdrawnAt))} · ${p.lateCancellation ? 'หลังกำหนด' : 'ในเวลาปลอดภัย'}</small>` : ''}</span></label>`;
    root.querySelector('#attendance').innerHTML = attendees.some(p => !p.withdrawnAt)
      ? attendees.map((p, i) => (p.withdrawnAt ? '' : row(p, i))).join('')
      : '<p class="muted">ยังไม่มีรายชื่อผู้ตีจริงสำหรับวันนี้ เพิ่มชื่อด้านล่างได้</p>';
    const withdrawn = attendees.filter(p => p.withdrawnAt).length;
    root.querySelector('#withdrawnCount').textContent = withdrawn ? `(${withdrawn} คน)` : '';
    root.querySelector('#withdrawnList').innerHTML =
      `<p class="muted">ไม่เลือกเก็บเงินไว้เป็นค่าเริ่มต้น ผู้จัดเลือกเพิ่มได้ตามที่ตกลงกัน · เวลาไทย</p>${withdrawn ? attendees.map((p, i) => (p.withdrawnAt ? row(p, i) : '')).join('') : '<p class="muted">ไม่มีรายชื่อคนถอนสำหรับวันนี้</p>'}`;
    preview();
  }
  function cents(value) {
    if (!/^\d+(?:\.\d{1,2})?$/.test(value)) return null;
    const [baht, fraction = ''] = value.split('.');
    const total = Number(baht) * 100 + Number(fraction.padEnd(2, '0'));
    return Number.isSafeInteger(total) ? total : null;
  }
  function costDraft() {
    const form = root.querySelector('#draft');
    const f = new FormData(form);
    const court = cents(f.get('court') || '0');
    const shuttle = f.has('perShuttle')
      ? cents(f.get('shuttle') || '0') * Number(f.get('shuttleCount'))
      : cents(f.get('shuttle') || '0');
    if (
      court === null ||
      !Number.isSafeInteger(shuttle) ||
      shuttle < 0 ||
      (f.has('perShuttle') && cents(f.get('shuttle') || '0') === null)
    )
      return null;
    return {
      date: f.get('date'),
      court,
      shuttle,
      transfer: f.get('transfer'),
      attendees: attendees
        .filter(p => p.attended)
        .map(({ name, payer, payerKey, withdrawnAt, lateCancellation }) => ({
          name,
          payer,
          payerKey,
          ...(withdrawnAt ? { withdrawnAt, lateCancellation } : {}),
        })),
    };
  }
  // Dropdown of people actually ticked as attended; a guest's cost merges into the chosen payer.
  function renderHostOptions() {
    const select = root.querySelector('#addHost');
    if (!select) return;
    const keep = select.value;
    const payers = new Map();
    for (const p of attendees)
      if (p.attended && !payers.has(p.payerKey)) payers.set(p.payerKey, p.payer);
    select.innerHTML =
      (payers.size
        ? '<option value="">— เลือกคนที่พามา —</option>'
        : '<option value="">ติ๊กผู้ตีจริงก่อน</option>') +
      [...payers]
        .map(([key, name]) => `<option value="${escape(key)}">${escape(name)}</option>`)
        .join('');
    if (payers.has(keep)) select.value = keep;
    const member = root.querySelector('#addMember');
    if (member) {
      const keepMember = member.value;
      const options = memberList.filter(m => !attendees.some(p => p.payerKey === m.payerKey));
      member.innerHTML =
        '<option value="">— เลือกสมาชิก —</option>' +
        options
          .map(m => `<option value="${escape(m.payerKey)}">${escape(m.name)}</option>`)
          .join('');
      if (options.some(m => m.payerKey === keepMember)) member.value = keepMember;
    }
  }
  function preview() {
    renderHostOptions();
    const draft = costDraft();
    const out = root.querySelector('#preview');
    if (!draft || !draft.attendees.length) {
      out.textContent = 'เลือกรายชื่อที่ต้องการเก็บเงินเพื่อดูยอด';
      return;
    }
    const total = draft.court + draft.shuttle;
    const byPayer = new Map();
    draft.attendees.forEach(p => {
      const row = byPayer.get(p.payerKey) || { name: p.payer, payerKey: p.payerKey, seats: 0 };
      row.seats++;
      byPayer.set(p.payerKey, row);
    });
    const ownerKey = editing ? bill.receiver : adminList?.me;
    const payers = [...byPayer.values()];
    for (const p of payers)
      p.amount = Math.ceil((total * p.seats) / (100 * draft.attendees.length)) * 100;
    const collection = payers.reduce((sum, p) => sum + p.amount, 0);
    out.innerHTML = `<strong>ยอดเรียกเก็บ ${money(collection)} บาท · ผู้ถูกเรียกเก็บ ${draft.attendees.length} คน</strong>
   <p>ค่าใช้จ่าย ${money(total)} บาท${collection > total ? ' · ปัดขึ้นรวม ' + money(collection - total) + ' บาท' : ''}</p>
   ${payers.map(p => `<div class="row"><span>${escape(p.name)}${p.seats > 1 ? ' · ' + p.seats + ' คน' : ''}${ownerKey && p.payerKey === ownerKey ? ' · จ่ายแล้ว (คนสร้างบิล)' : ''}</span><strong>${money(p.amount)} บ.</strong></div>`).join('')}`;
  }
  function loadMembers() {
    fetch('/api/billing?action=people&club=' + encodeURIComponent(editing ? bill.club : club), {
      cache: 'no-store',
    })
      .then(r => (r.ok ? r.json() : { members: [] }))
      .then(data => {
        memberList = data.members || [];
        renderHostOptions();
      })
      .catch(() => {});
  }
  function showDraft() {
    document.body.classList.remove('home');
    const today = new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
    const suppliedDate = params.get('date');
    const date = editing
      ? bill.date
      : /^\d{4}-\d{2}-\d{2}$/.test(suppliedDate || '')
        ? suppliedDate
        : sessions.find(s => s.date <= today)?.date || today;
    const last = editing
      ? null
      : adminList.bills
          .filter(b => !b.cancelled && b.club === club && b.court + b.shuttle > 0)
          .sort((a, b) => b.date.localeCompare(a.date))[0];
    root.innerHTML = `
   <a class="back-link" href="/billing.html?club=${club}">← กลับหน้าบิลหลัก</a>
   <h1>จบและคิดเงิน · ${clubName(club)}</h1>
   ${!editing && !adminList?.storageReady ? '<p class="error">ระบบเก็บสลิปยังไม่พร้อม เปิดบิลได้เมื่อเชื่อมพื้นที่เก็บสลิปแล้ว</p>' : ''}
   <form id="draft">
    <section>
     <h2>1. เช็กคนที่มาตีจริง</h2>
     ${
       editing
         ? ''
         : `<label>เลือกรอบที่จองไว้<select id="source"><option value="">เลือกวันที่เอง</option>${[
             ...sessions,
           ]
             .sort((a, b) => a.date.localeCompare(b.date))
             .map(
               s =>
                 `<option value="${s.date}" ${s.date === date ? 'selected' : ''}>${dateLabel(s.date)} · ${escape(s.time)}</option>`,
             )
             .join('')}</select></label>`
     }
     <label>วันที่ตี<input type="date" name="date" value="${date}" required ${editing ? 'readonly' : ''}></label>
     ${editing ? '' : '<p id="additionalNotice" class="error" hidden>วันนี้มีบิลแล้ว เลือกเฉพาะคนหรือรายการที่ตกหล่น <a>ดูบิลเดิม</a></p>'}
     <div id="attendance" class="attendee-columns"></div>
     <details class="tab-panel">
      <summary>+ เพิ่มสมาชิก / แขก</summary>
      <div class="tab-body">
     <div class="add-box">
      <h3>เพิ่มสมาชิกที่มาตี</h3>
      <p class="muted">แสดงเฉพาะสมาชิกที่ยังไม่อยู่ในบิลนี้</p>
      <select id="addMember" aria-label="เลือกสมาชิก"></select>
      <button type="button" data-action="add-member">+ เพิ่มสมาชิก</button>
     </div>
     <div class="add-box">
      <h3>เพิ่มแขก</h3>
      <p class="muted">แขก = คนที่ไม่ได้เป็นสมาชิก ยอดของแขกจะไปรวมกับคนที่พามา</p>
      <label>1. ชื่อแขก<input id="addGuest" maxlength="100" placeholder="พิมพ์ชื่อแขก"></label>
      <label>2. แขกมากับใคร<select id="addHost"></select></label>
      <button type="button" data-action="add-guest">+ เพิ่มแขก</button>
     </div>
      </div>
     </details>
     <details class="tab-panel">
      <summary>รายชื่อคนถอน <span id="withdrawnCount"></span></summary>
      <div class="tab-body" id="withdrawnList"></div>
     </details>
    </section>
    <section>
     <h2>2. ใส่ค่าใช้จ่ายและบัญชีรับเงิน</h2>
     <div class="grid"><label>ค่าคอร์ตรวม (บาท)<input name="court" type="number" min="0" max="1000000" step="0.01" value="${editing ? bill.court / 100 : (last?.court ?? 0) / 100}"></label>
     <label id="shuttleLabel">ค่าลูกรวม (บาท)<input name="shuttle" type="number" min="0" max="1000000" step="0.01" value="${editing ? bill.shuttle / 100 : (last?.shuttle ?? 0) / 100}"></label></div>
     ${!editing && last ? `<p class="muted">เติมค่าจากบิลล่าสุด (${dateLabel(last.date)}) ให้แล้ว — แก้ได้</p>` : ''}
     <label class="attendee"><input type="checkbox" name="perShuttle"> คิดจากจำนวนลูก × ราคาต่อลูก</label>
     <label id="countLabel" hidden>จำนวนลูก<input name="shuttleCount" type="number" min="1" max="999" step="1" value="1"></label>
     <label>เลขพร้อมเพย์<input name="transfer" required inputmode="numeric" pattern="0[0-9]{9}|[0-9]{13}" maxlength="13" value="${escape(editing ? bill.transfer : adminList.promptpay)}"></label>
    </section>
    <section class="summary"><h2>3. ตรวจยอดก่อนเปิดบิล</h2><div id="preview"></div></section>
    <div class="actions"><button class="primary" type="submit" ${!editing && !adminList.storageReady ? 'disabled' : ''}>${editing ? 'บันทึกการแก้ไข' : 'เปิดบิล'}</button>
    <button type="button" data-action="cancel-draft">กลับ</button></div>
   </form>`;
    if (editing) {
      attendees = bill.payers.flatMap(p =>
        p.names.map(name => ({
          name,
          payer: p.name,
          payerKey: p.payerKey,
          guest: name !== p.name,
          attended: true,
          ...(p.withdrawals?.find(row => row.name === name) || {}),
        })),
      );
      const source = sessions.find(s => s.date === date);
      for (const row of [...(source?.attendees || []), ...(source?.withdrawals || [])]) {
        if (!attendees.some(p => p.name === row.name && p.payerKey === row.payerKey))
          attendees.push({ ...row, attended: false });
      }
      renderAttendees();
    } else fillAttendees(date);
    loadMembers();
    message('');
  }
  function adminOverviewHtml() {
    const overview = window.BillingOverview;
    const rows = adminList.bills;
    const owe = overview.owing(rows);
    const open = rows.filter(b => !b.cancelled && b.outstanding);
    const finished = [
      ['จ่ายครบ', rows.filter(b => !b.cancelled && !b.outstanding)],
      ['ยกเลิก', rows.filter(b => b.cancelled)],
    ];
    const attrs = (r, name) =>
      `data-bill="${escape(r.billId)}" data-club="${escape(r.club)}" data-payer="${escape(r.payerId)}" data-revision="${r.revision}" data-receipt="${escape(r.receiptId || '')}" data-name="${escape(name)}" data-amount="${r.amount}"`;
    const person = g => {
      const cashRows = g.rows.filter(r => ['unpaid', 'rejected'].includes(r.status));
      return `<div class="owe-card"><div class="owe"><div><strong>${escape(g.name)}</strong><small>ค้าง ${g.bills} บิล</small>${g.review ? '<span class="chip">รอตรวจ</span>' : ''}</div>
       <div class="r">${money(g.totalCents)} บ.<button type="button" class="nag" data-action="nag" data-name="${escape(g.name)}">ทวง</button></div></div>
       ${
         cashRows.length
           ? `<details class="owe-rows"><summary>รับเงินสด</summary>${cashRows
               .map(
                 r =>
                   `<div class="owe-row"><span>${dateLabel(r.date)} · ${money(r.amount)} บ.</span><button type="button" data-action="rv-cash" ${attrs(r, g.name)}>รับเงินสดแล้ว</button></div>`,
               )
               .join('')}</details>`
           : ''
       }</div>`;
    };
    const review = overview.reviewRows(rows);
    const allSlips = overview.slipRows(rows);
    const isFlagged = r => (window.SlipCheckText?.flaggedCount([r]) || 0) > 0;
    // Flagged slips first (newest-first order kept inside each group), then only the latest 15 rows;
    // a flagged slip is never cut off by the limit.
    const slips = [...allSlips.filter(isFlagged), ...allSlips.filter(r => !isFlagged(r))];
    const flagged = window.SlipCheckText?.flaggedCount(allSlips) || 0;
    const shownSlips = slips.slice(0, Math.max(15, flagged));
    const slipCard = r =>
      `<div class="owe-row slip-row"><span><strong>${escape(r.name)}</strong> · ${dateLabel(r.date)} · ${money(r.amount)} บ.${bundleTag(r)}${aiLines(r)}</span>
       <span class="slip-buttons"><button type="button" data-action="rv-slip" ${attrs(r, r.name)}>ดูสลิป</button><button type="button" data-action="rv-reject" ${attrs(r, r.name)}>ให้ส่งใหม่</button></span></div>`;
    const reviewCard = r =>
      `<div class="review-card"><div class="owe"><div><strong>${escape(r.name)}</strong><small>${dateLabel(r.date)} · ${r.kind === 'cash' ? 'แจ้งจ่ายเงินสด' : 'ส่งสลิปแล้ว'}</small>${aiLines(r)}</div><div class="r">${money(r.amount)} บ.</div></div>
       <div class="pay-actions review-actions">${
         r.kind === 'cash'
           ? `<button type="button" class="primary" data-action="rv-cash" ${attrs(r, r.name)}>รับเงินสดแล้ว</button><button type="button" data-action="rv-undo-cash" ${attrs(r, r.name)}>ยังไม่ได้รับเงิน</button>`
           : `<button type="button" data-action="rv-slip" ${attrs(r, r.name)}>ดูสลิป</button><button type="button" class="primary" data-action="rv-approve" ${attrs(r, r.name)}>ยืนยันจ่าย</button><button type="button" data-action="rv-reject" ${attrs(r, r.name)}>ให้ส่งใหม่</button>`
       }</div>
       <a class="more" href="/billing.html?manage=1&club=${escape(r.club)}&bill=${escape(r.billId)}">รายละเอียดบิล</a></div>`;
    const billRow = b =>
      `<a class="bill" href="/billing.html?manage=1&club=${b.club}&bill=${b.id}"><span class="h"><strong>${clubName(b.club)} · ${dateLabel(b.date)}${b.title ? ' · ' + escape(b.title) : b.additional ? ' · บิลเพิ่มเติม' : ''}</strong><span>จ่ายแล้ว ${b.paid}/${b.count}</span></span>
       <span class="bar"><i style="width:${Math.round(overview.progress(b) * 100)}%"></i></span>
       <small>${b.cancelled ? 'ยกเลิกแล้ว' : b.outstanding ? 'ค้าง ' + money(b.outstanding) + ' บาท' : 'รวม ' + money(b.collection) + ' บาท'}</small></a>`;
    const inner = `
   <div class="hero"><small>ค้างรวมทั้งก๊วน</small>
    <div class="big">${money(owe.totalCents)} <span>บาท · ${owe.people} คน</span></div>
    ${review.length ? `<p class="flag">รอตรวจ ${review.length} รายการ</p>` : ''}</div>
   ${!adminList.storageReady ? '<p class="error">ระบบเก็บสลิปยังไม่พร้อม</p>' : ''}
   ${review.length ? `<h2 class="sec">รอตรวจ (${review.length})</h2>${review.map(reviewCard).join('')}` : ''}
   ${slips.length ? `<details class="slip-list"${flagged ? ' open' : ''}><summary>สลิปที่แนบแล้ว (${slips.length})${flagged ? ` · ⚠️ ควรเปิดดู ${flagged}` : ''} · ดูสลิป / ให้ส่งใหม่</summary>${shownSlips.map(slipCard).join('')}${slips.length > shownSlips.length ? `<p class="muted">แสดง ${shownSlips.length} รายการล่าสุด จากทั้งหมด ${slips.length}</p>` : ''}</details>` : ''}
   <h2 class="sec">ใครยังค้าง</h2>
   ${owe.groups.length > 5 ? '<input type="search" id="oweSearch" class="owe-search" placeholder="ค้นหาชื่อ" aria-label="ค้นหาชื่อคนค้าง" autocomplete="off">' : ''}
   ${
     owe.groups.length
       ? owe.groups.slice(0, 5).map(person).join('') +
         (owe.groups.length > 5
           ? `<details><summary>ดูทั้งหมด ${owe.groups.length} คน</summary>${owe.groups.slice(5).map(person).join('')}</details>`
           : '') +
         `<div class="actions"><button type="button" data-action="nag-all">ทวงทั้งหมด (คัดลอกรายชื่อ)</button><a class="button" target="_top" href="https://line.me/R/share?text=${encodeURIComponent(overview.reminderText(owe.groups, clubName(club), money))}">ส่งต่อใน LINE</a></div>`
       : '<p class="muted">ไม่มีบิลค้าง 🎉</p>'
   }
   <h2 class="sec">บิลค้างแยกตามวัน</h2>
   ${open.length ? open.map(billRow).join('') : '<p class="muted">ยังไม่มีรายการ</p>'}
   ${finished
     .filter(([, list]) => list.length)
     .map(
       ([title, list]) =>
         `<details><summary>${title} (${list.length})</summary>${list.map(billRow).join('')}</details>`,
     )
     .join('')}
   ${slipStorageBar(adminList.slipStorage)}
   <details class="tools"><summary>⋯ ตั้งค่า</summary>
    <div class="actions"><button type="button" data-action="reload">อัปเดต</button><button type="button" data-action="set-promptpay">ตั้งค่าเลขพร้อมเพย์เริ่มต้น</button><button type="button" data-action="mention-diagnostics">ตรวจแท็กบิล LINE</button></div></details>`;
    return zone('admin', 'ผู้จัดการ · รีวิวบิล', 'สำหรับผู้จัด', inner);
  }
  // Slip storage use (organizer home) with the "clear old slips now" button; the
  // confirmation is drawn into #slipPruneBox, never a browser dialog.
  const megabytes = bytes => (bytes / 1e6).toFixed(bytes < 1e7 ? 1 : 0);
  function slipStorageBar(storage) {
    if (!storage) return '';
    const pct = Math.min(100, Math.round((storage.used / storage.limit) * 100));
    return `<div class="slip-storage${pct >= 80 ? ' warn' : ''}">
     <div class="h"><span>พื้นที่เก็บสลิป ${megabytes(storage.used)} / ${megabytes(storage.limit)} MB (${pct}%)</span>
     <button type="button" data-action="slip-prune-preview">🧹 ล้างสลิปเก่าเดี๋ยวนี้</button></div>
     <span class="bar"><i style="width:${pct}%"></i></span>
     ${pct >= 80 ? '<small>พื้นที่ใกล้เต็ม ถ้าเต็มแล้วจะแนบสลิปไม่ได้ ลองกดล้างสลิปเก่า</small>' : ''}
     <div id="slipPruneBox" hidden></div></div>`;
  }
  async function openDraft() {
    if (!adminList) throw Error('กรุณาเข้าสู่ระบบผู้จัด');
    const draft = await request('sessions');
    originalBillId = draft.existing;
    sessions = draft.sessions;
    adminList.storageReady = draft.storageReady;
    adminList.promptpay = draft.promptpay;
    adminList.me = draft.me || null;
    showDraft();
  }
  // Home page (no ?bill=): "ของฉัน" for any logged-in player, plus the overview for organizers.
  let mine = { state: 'login', bills: [] },
    openBill = focusBill,
    scrollToBill = Boolean(focusBill),
    batchSelected = null;
  const mineCache = new Map();
  const batchQrCache = new Map();
  const clearBatchQrCache = () => {
    for (const entry of batchQrCache.values())
      if (entry.photoUrl) URL.revokeObjectURL(entry.photoUrl);
    batchQrCache.clear();
  };
  const payTokenOf = item => new URLSearchParams(new URL(item.url).hash.slice(1)).get('pay');
  const batchItemsParam = list =>
    list.map(b => `${b.id}:${b.payerId}:${b.amount}:${b.paymentRevision ?? 0}`).join(',');
  async function loadMine() {
    try {
      const response = await fetch('/api/member/bills?club=' + club, { cache: 'no-store' });
      if (response.status === 401) return { state: 'login', bills: [] };
      if (!response.ok) return { state: 'error', bills: [] };
      const data = await response.json();
      // A reply without a bills list is an error, never "no bills".
      if (!Array.isArray(data.bills)) return { state: 'error', bills: [] };
      if (focusBill && !data.bills.some(b => b.id === focusBill)) {
        const specific = await fetch('/api/member/bills?club=' + club + '&bill=' + focusBill, {
          cache: 'no-store',
        });
        if (!specific.ok) return { state: 'error', bills: [] };
        const { bills } = await specific.json();
        if (!Array.isArray(bills)) return { state: 'error', bills: [] };
        const linked = bills.find(b => b.id === focusBill);
        if (linked) data.bills.push(linked);
      }
      return {
        state: 'ok',
        bills: data.bills,
        created: Array.isArray(data.created) ? data.created : [],
      };
    } catch {
      return { state: 'error', bills: [] };
    }
  }
  // Detail + QR for one of my bills. Only the expanded bill asks for a QR.
  async function mineDetail(item) {
    if (mineCache.has(item.id)) return mineCache.get(item.id);
    const headers = { 'X-Bill-Token': payTokenOf(item) };
    const url = new URL('/api/billing', location.origin);
    url.searchParams.set('club', club);
    url.searchParams.set('bill', item.id);
    const response = await fetch(url, { headers, cache: 'no-store' });
    if (!response.ok) throw Error('โหลดบิลไม่สำเร็จ');
    const detail = await response.json();
    const payer = detail.payers[0];
    let photo, photoUrl;
    if (payer && validPromptPay(detail.transfer) && ['unpaid', 'rejected'].includes(payer.status)) {
      url.searchParams.set('action', 'qr');
      url.searchParams.set('payer', payer.id);
      url.searchParams.set('amount', payer.amount);
      url.searchParams.set('paymentRevision', detail.paymentRevision);
      const qr = await fetch(url, { headers, cache: 'no-store' });
      if (qr.status === 409) throw Error('ข้อมูลการชำระเปลี่ยนแล้ว กรุณาอัปเดตบิลก่อนจ่าย');
      if (qr.ok) {
        photo = await qrPng(await qr.blob());
        photoUrl = URL.createObjectURL(photo);
      }
    }
    const result = { detail, payer, photo, photoUrl };
    mineCache.set(item.id, result);
    return result;
  }
  async function mineBatchQr(list) {
    const key = batchItemsParam(list);
    if (batchQrCache.has(key)) return batchQrCache.get(key);
    const url = new URL('/api/billing', location.origin);
    url.searchParams.set('club', club);
    url.searchParams.set('action', 'qr-batch');
    url.searchParams.set('items', key);
    const qr = await fetch(url, { cache: 'no-store' });
    if (qr.status === 409) throw Error('ข้อมูลการชำระเปลี่ยนแล้ว กรุณาอัปเดตบิลก่อนจ่าย');
    if (!qr.ok) {
      const error = await qr.json().catch(() => ({}));
      throw Error(error.error || 'สร้าง QR ยอดรวมไม่สำเร็จ');
    }
    const photo = await qrPng(await qr.blob());
    const photoUrl = URL.createObjectURL(photo);
    const result = { key, photo, photoUrl };
    batchQrCache.set(key, result);
    return result;
  }
  function zone(kind, title, note, inner) {
    return `<section class="zone zone-${kind}"><div class="zone-head"><h2>${title}</h2><span>${note}</span></div>${inner}</section>`;
  }
  function mineCall(item, action, options = {}, payer, amount, paymentRevision) {
    const url = new URL('/api/billing', location.origin);
    url.searchParams.set('club', club);
    url.searchParams.set('bill', item.id);
    url.searchParams.set('action', action);
    if (payer) url.searchParams.set('payer', payer);
    if (amount !== undefined) url.searchParams.set('amount', amount);
    if (paymentRevision !== undefined) url.searchParams.set('paymentRevision', paymentRevision);
    const headers = new Headers(options.headers);
    headers.set('X-Bill-Token', payTokenOf(item));
    if (notifying(action)) window.SenaLineNotice?.preload();
    return fetch(url, { ...options, headers, cache: 'no-store' }).then(async response => {
      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        throw Error(error.error || 'เชื่อมต่อระบบบิลไม่สำเร็จ');
      }
      return noticeFrom(action, await response.json());
    });
  }
  // Organizer action on one payer row from the list (cookie auth; the row carries bill id, payer id, revision).
  async function adminCall(el, action, body) {
    const url = new URL('/api/billing', location.origin);
    url.searchParams.set('club', el.dataset.club);
    url.searchParams.set('bill', el.dataset.bill);
    url.searchParams.set('action', action);
    if (action === 'slip') url.searchParams.set('payer', el.dataset.payer);
    if (notifying(action)) window.SenaLineNotice?.preload();
    const response = await fetch(url, {
      method: body ? 'POST' : 'GET',
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
      cache: 'no-store',
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw Error(error.error || 'เชื่อมต่อระบบบิลไม่สำเร็จ');
    }
    return action === 'slip' ? response.blob() : noticeFrom(action, await response.json());
  }
  const mineItem = billId => mine.bills.find(b => b.id === billId);
  // Unpaid bills, oldest first; the open one is the chosen bill, else the oldest. Shared by the
  // list renderer and fillMine so both always agree on which bill shows its QR.
  const unpaidMine = () =>
    mine.bills
      .filter(b => ['unpaid', 'rejected'].includes(b.status))
      .sort((a, b) => a.date.localeCompare(b.date));
  const openMineId = () => {
    const unpaid = unpaidMine();
    if (unpaid.some(b => b.id === openBill)) return openBill;
    if (focusBill && openBill === focusBill) return;
    return unpaid[0]?.id;
  };
  // PromptPay group of 2+ unpaid bills that share the same PromptPay as the active bill.
  const activeBatchGroup = () => {
    const unpaid = unpaidMine();
    const active = mineItem(openMineId());
    if (!active || !active.payerId || !validPromptPay(active.transfer)) return null;
    const bills = unpaid.filter(b => b.transfer === active.transfer && b.payerId);
    return bills.length >= 2 ? { transfer: active.transfer, bills } : null;
  };
  const selectedBatchBills = group =>
    group ? group.bills.filter(b => batchSelected?.has(b.id)) : [];
  // Custom bills I opened, with a link to manage each (the organizer already has them all).
  function createdHtml() {
    if (adminList || !mine.created?.length) return '';
    const rows = mine.created
      .map(
        c => `<a class="bill" href="${escape(c.url)}"><span class="h"><strong>${dateLabel(c.date)} · ${escape(c.title)}</strong><span>จ่ายแล้ว ${c.paid}/${c.count}</span></span>
       <small>${c.cancelled ? 'ยกเลิกแล้ว' : c.outstanding ? 'ค้าง ' + money(c.outstanding) + ' บาท' : 'จ่ายครบแล้ว'}</small></a>`,
      )
      .join('');
    return zone('created', 'บิลที่ฉันสร้าง', 'จัดการบิลของคุณ', rows);
  }
  function mineChanged() {
    mineCache.clear();
    clearBatchQrCache();
    batchSelected = null;
    return load();
  }
  function mineHtml() {
    const loginLink = '/liff.html?page=pay&club=' + club + (focusBill ? '&bill=' + focusBill : '');
    const wrap = inner => zone('mine', 'ของฉัน', 'บิลที่คุณต้องจ่าย', inner);
    if (mine.state === 'login')
      return wrap(
        `<div class="mine-login"><b>เข้าสู่ระบบเพื่อดูยอดที่ต้องจ่าย</b><p class="muted">ดูบิลค้าง สแกน QR พร้อมเพย์ และแนบสลิปได้ในที่เดียว</p><a class="button line-login" target="_top" href="${loginLink}">เข้าสู่ระบบด้วย LINE</a></div>`,
      );
    if (mine.state === 'error')
      return wrap(
        '<p class="error">โหลดบิลของคุณไม่สำเร็จ</p><div class="actions"><button type="button" data-action="reload">ลองอีกครั้ง</button></div>',
      );
    const unpaid = unpaidMine();
    const waiting = mine.bills.filter(b => b.status === 'review');
    const paid = mine.bills.filter(b => b.status === 'paid');
    const total = unpaid.reduce((sum, b) => sum + b.amount, 0);
    const group = activeBatchGroup();
    if (group && !batchSelected) batchSelected = new Set(group.bills.map(b => b.id));
    if (!group) batchSelected = null;
    const allSamePromptPay = Boolean(group && group.bills.length === unpaid.length);
    const focusMessage =
      focusBill && !mineItem(focusBill)
        ? '<p class="muted">ไม่พบบิลจากลิงก์ในรายการของคุณ บิลอาจถูกยกเลิกหรือไม่ได้เรียกเก็บคุณ</p>'
        : '';
    const multiHint =
      unpaid.length > 1
        ? allSamePromptPay
          ? '<small>โอนเข้าพร้อมเพย์เดียวกัน · จ่ายรวมในสลิปเดียวได้ (หรือเอาติ๊กออกเพื่อจ่ายทีละบิล)</small>'
          : '<small>มีบิลที่โอนเข้าคนละบัญชีพร้อมเพย์ · แยกโอนตามแต่ละบัญชี</small>'
        : '';
    const statusBanner =
      focusMessage +
      (unpaid.length
        ? `<div class="status status-due"><b>มีค้างจ่าย</b><div class="big">${money(total)} <span>บาท · ${unpaid.length} บิล</span></div>${multiHint}</div>`
        : waiting.length
          ? `<div class="status status-ok"><b>ไม่มีค้างจ่าย</b><small>มี ${waiting.length} บิลรอผู้จัดตรวจสลิป</small></div>`
          : '<div class="status status-ok"><b>ไม่มีค้างจ่าย ✓</b></div>');
    if (!mine.bills.length)
      return wrap(
        memberSession?.link?.status === 'approved'
          ? statusBanner
          : '<div class="status status-due"><b>บัญชี LINE นี้ยังไม่ได้ผูกกับชื่อผู้เล่น</b><small>กรุณาแจ้งผู้จัดให้ผูกชื่อให้</small></div>',
      );
    const open = openMineId();
    const title = b => dateLabel(b.date) + (b.title ? ' · ' + escape(b.title) : '');
    const slipButton = b =>
      b.hasSlip
        ? `<button type="button" class="pill2" data-action="mine-view-slip" data-bill="${b.id}">ดูสลิป</button>`
        : '';
    let unpaidHtml = '';
    if (group) {
      const selected = selectedBatchBills(group);
      const selectedTotal = selected.reduce((sum, b) => sum + b.amount, 0);
      const inGroup = new Set(group.bills.map(b => b.id));
      const others = unpaid.filter(b => !inGroup.has(b.id));
      unpaidHtml = `<div class="mine" data-batch="1"><div class="t"><strong>จ่ายรวม (${selected.length}/${group.bills.length} บิล)</strong><span class="amt due">${money(selectedTotal)} บ.</span></div>
       <div class="batch-list">${group.bills
         .map(
           b =>
             `<label class="batch-row"><input type="checkbox" data-batch-bill="${b.id}" ${batchSelected.has(b.id) ? 'checked' : ''}><span class="batch-name">${title(b)}${b.status === 'rejected' ? ' <small class="error">ส่งสลิปใหม่</small>' : ''}</span><span class="batch-amt">${money(b.amount)} บ.</span></label>`,
         )
         .join('')}</div>
       <div class="mine-body" data-batch-body="1"><small>กำลังโหลด…</small></div></div>${others
         .map(
           b =>
             `<div class="mine collapsed"><div class="t"><div><strong>${title(b)}</strong><br><small>บัญชีพร้อมเพย์อื่น · แยกโอน</small></div><span class="amt due">${money(b.amount)} บ.</span><button type="button" class="pill2" data-action="open-mine" data-bill="${b.id}">เลือกจ่าย</button></div></div>`,
         )
         .join('')}`;
    } else {
      unpaidHtml = unpaid
        .map(b =>
          b.id === open
            ? `<div class="mine" data-bill="${b.id}"><div class="t"><strong>${title(b)}</strong><span class="amt due">${money(b.amount)} บ.</span></div>
            ${b.status === 'rejected' ? '<small class="error">ผู้จัดให้ส่งสลิปใหม่</small>' : ''}<div class="mine-body" data-body="${b.id}"><small>กำลังโหลด…</small></div></div>`
            : `<div class="mine collapsed"><div class="t"><div><strong>${title(b)}</strong><br><small>ยังไม่จ่าย</small></div><span class="amt due">${money(b.amount)} บ.</span><button type="button" class="pill2" data-action="open-mine" data-bill="${b.id}">จ่ายด้วย QR</button></div></div>`,
        )
        .join('');
    }
    return wrap(`${statusBanner}
   ${unpaidHtml}
   ${waiting.map(b => `<div class="mine collapsed" data-bill="${b.id}"><div class="t"><div><strong>${title(b)}</strong><br><small>${b.hasSlip ? 'ส่งสลิปแล้ว' : 'แจ้งจ่ายเงินสดแล้ว'} · รอผู้จัดตรวจ</small></div><span class="amt">${money(b.amount)} บ.</span>${slipButton(b)}</div></div>`).join('')}
   ${paid.length ? `<details${paid.some(b => b.id === openBill) && openBill === focusBill ? ' open' : ''}><summary>จ่ายแล้ว (${paid.length})</summary>${paid.map(b => `<div class="owe" data-bill="${b.id}"><div><strong>${title(b)}</strong>${b.method === 'owner' ? '<small>คนออกเงิน</small>' : b.method === 'cash' ? '<small>เงินสด</small>' : b.bundle?.count > 1 ? `<small>โอนรวม ${b.bundle.count} บิล</small>` : ''}</div><div class="r">✓ ${money(b.amount)} บ.${slipButton(b)}</div></div>`).join('')}</details>` : ''}`);
  }

  async function renderSingleMineBody(item, body) {
    try {
      const { detail, payer, photoUrl } = await mineDetail(item);
      const slipButton = `<button type="button" data-action="mine-slip" data-bill="${item.id}">แนบสลิป</button>`;
      const cashButton = payer?.hasSlip
        ? ''
        : `<button type="button" data-action="mine-cash" data-bill="${item.id}">จ่ายเงินสด</button>`;
      const actions = `<div class="pay-actions">${
        photoUrl
          ? `<button type="button" class="primary" data-action="save-qr" data-bill="${item.id}">บันทึกลงรูปภาพ</button>`
          : ''
      }${slipButton}${cashButton}</div><input type="file" id="mineSlip" accept="image/*" hidden>`;
      const note =
        payer?.status === 'rejected' && payer.note
          ? `<p class="reject-note"><b>ผู้จัดให้ส่งสลิปใหม่:</b> ${escape(payer.note)}</p>`
          : '';
      const split = window.BillingOverview.splitLines(detail, payer, money)
        .map(line => `<small class="split">${escape(line)}</small>`)
        .join('');
      const copies = validPromptPay(detail.transfer)
        ? `<div class="copy-row"><span>พร้อมเพย์ <b>${escape(detail.transfer)}</b></span><button type="button" class="pill2" data-action="mine-copy" data-value="${escape(detail.transfer)}">คัดลอกเลข</button></div>
           <div class="copy-row"><span>ยอด <b>${money(payer.amount)}</b> บาท</span><button type="button" class="pill2" data-action="mine-copy" data-value="${(payer.amount / 100).toFixed(2)}">คัดลอกยอด</button></div>`
        : '';
      body.innerHTML = `${note}${split}${
        photoUrl
          ? `<img class="qr" src="${photoUrl}" alt="QR พร้อมเพย์สำหรับยอดของคุณ"><p class="qrnote">ตรวจชื่อผู้รับและยอดก่อนยืนยัน</p><p id="mineSaveHint" class="muted" role="status"></p>`
          : ''
      }${copies}${photoUrl ? '' : detail.transfer && !copies ? `<p>ช่องทางโอนเงิน</p><div class="transfer">${escape(detail.transfer)}</div>` : ''}${actions}`;
    } catch (error) {
      body.innerHTML = `<p class="error">${escape(error.message)}</p><a class="button" href="${escape(item.url)}">เปิดหน้าบิล</a>`;
    }
  }

  async function fillMine() {
    const group = activeBatchGroup();
    if (group) {
      const body = root.querySelector('[data-batch-body="1"]');
      if (!body) return;
      const selected = selectedBatchBills(group);
      if (!selected.length) {
        body.innerHTML = '<p class="muted">ติ๊กเลือกอย่างน้อย 1 บิลเพื่อแสดง QR และแนบสลิป</p>';
        return;
      }
      if (selected.length === 1) return renderSingleMineBody(selected[0], body);
      const total = selected.reduce((sum, b) => sum + b.amount, 0);
      try {
        const { key, photoUrl } = await mineBatchQr(selected);
        if (!body.isConnected) return;
        const copies = `<div class="copy-row"><span>พร้อมเพย์ <b>${escape(group.transfer)}</b></span><button type="button" class="pill2" data-action="mine-copy" data-value="${escape(group.transfer)}">คัดลอกเลข</button></div>
           <div class="copy-row"><span>ยอดรวม <b>${money(total)}</b> บาท (${selected.length} บิล)</span><button type="button" class="pill2" data-action="mine-copy" data-value="${(total / 100).toFixed(2)}">คัดลอกยอด</button></div>`;
        body.innerHTML = `<img class="qr" src="${photoUrl}" alt="QR พร้อมเพย์สำหรับยอดรวม ${selected.length} บิล"><p class="qrnote">ตรวจชื่อผู้รับและยอดรวมก่อนยืนยัน</p><p id="mineSaveHint" class="muted" role="status"></p>${copies}
         <div class="pay-actions"><button type="button" class="primary" data-action="save-batch-qr" data-key="${escape(key)}">บันทึกลงรูปภาพ</button><button type="button" data-action="mine-batch-slip">แนบสลิป (${selected.length} บิล)</button></div><input type="file" id="mineBatchSlip" accept="image/*" hidden>`;
      } catch (error) {
        if (!body.isConnected) return;
        body.innerHTML = `<p class="error">${escape(error.message)}</p><div class="actions"><button type="button" data-action="reload">อัปเดต</button></div>`;
      }
      return;
    }
    const item = mineItem(openMineId());
    const body = item && root.querySelector(`[data-body="${item.id}"]`);
    if (!body) return;
    return renderSingleMineBody(item, body);
  }
  function showHome() {
    document.body.classList.add('home');
    // Creating a collect bill needs a LINE login with a linked player name, or an organizer session
    // (the people API answers 401 otherwise); anyone else does not get the button.
    const canCollect = memberSession?.link?.status === 'approved' || Boolean(adminList);
    root.innerHTML =
      mineHtml() +
      (canCollect
        ? `<div class="actions collect-entry"><a class="button create-bill" href="/billing.html?collect=1&club=${club}">💸 เก็บเงิน (ค่าคอร์ต / ค่าข้าว ฯลฯ)</a></div>`
        : '') +
      createdHtml() +
      (adminList ? adminOverviewHtml() : '');
    const roster = document.querySelector('.next-tabbar [data-go=roster]');
    if (roster) roster.hidden = !adminList;
    message('');
    fillMine();
    if (scrollToBill && mine.state === 'ok') {
      scrollToBill = false;
      root
        .querySelector(`.mine[data-bill="${focusBill}"], .owe[data-bill="${focusBill}"]`)
        ?.scrollIntoView({
          block: 'nearest',
        });
    }
  }
  root.addEventListener('input', event => {
    if (event.target.id !== 'oweSearch') return;
    const q = event.target.value.trim().toLowerCase();
    for (const card of root.querySelectorAll('.owe-card')) {
      card.hidden =
        Boolean(q) && !card.querySelector('strong').textContent.toLowerCase().includes(q);
      if (q && !card.hidden) card.closest('details')?.setAttribute('open', '');
    }
  });
  window.addEventListener('message', event => {
    if (event.origin !== location.origin) return;
    if (event.data?.type === 'bills-club-cancel') {
      clubSelect.value = club;
      return;
    }
    if (event.data === 'bills-refresh' && !id && !editing && !customOpen) run(load);
  });
  // A bill that is not tied to a badminton session (dinner, snacks…): the form lives
  // in billing-custom.js; here only the server calls and leaving the page.
  // While the custom form is open a tab re-tap (bills-refresh) must not replace it.
  let customOpen = false;
  function showCustom(initial) {
    customOpen = true;
    document.body.classList.remove('home');
    picker.hidden = true;
    message('');
    const fetchPeople = async () => {
      const response = await fetch(
        '/api/billing?action=people&club=' + encodeURIComponent(initial ? bill.club : club),
        { cache: 'no-store' },
      );
      if (response.status === 401)
        throw Error('กรุณาเข้าสู่ระบบ LINE ที่ผูกชื่อแล้ว หรือเข้าสู่ระบบผู้จัดก่อนสร้างบิล');
      if (!response.ok) throw Error('โหลดรายชื่อสมาชิกไม่สำเร็จ');
      return response.json();
    };
    const host = document.createElement('div');
    root.replaceChildren(host);
    return window.SenaCustomBill.mount(host, {
      run,
      message,
      fetchPeople,
      ...(initial
        ? {
            initial,
            // Editing: the server recalculates; payer ids and pay links stay the same.
            submit: async data => {
              await post('edit', { ...data, revision: bill.revision });
              editing = customOpen = false;
              await load();
            },
            cancel: () => {
              editing = customOpen = false;
              showBill();
            },
          }
        : {
            submit: async data => {
              window.SenaLineNotice?.preload();
              const result = await post('custom', data);
              id = result.id;
              // Post "bill opened" to the group before leaving this page (at most 4 s).
              if (result.notice && window.SenaLineNotice)
                await Promise.race([
                  window.SenaLineNotice.send(result.notice),
                  new Promise(resolve => setTimeout(resolve, 4000)),
                ]);
              location.replace(linkToBill(id, true).href);
            },
            cancel: () => location.assign('/billing.html' + clubQuery),
          }),
    });
  }
  // "เก็บเงิน" (Badbot menu or the bills page): the court bill for organizers, the general
  // bill for everyone. The tabs sit above #billing; each form draws into #billing itself.
  async function showCollect(tab) {
    customOpen = true;
    document.body.classList.remove('home');
    document.body.classList.add('collecting');
    picker.hidden = true;
    if (adminList === undefined) adminList = await request().catch(() => null);
    const organizer = Boolean(adminList);
    tab = organizer ? tab || 'court' : 'general';
    let bar = document.querySelector('#collectTabs');
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'collectTabs';
      root.before(bar);
      bar.addEventListener('click', event => {
        const button = event.target.closest('[data-tab]');
        if (button && !busy && button.getAttribute('aria-selected') !== 'true')
          run(() => showCollect(button.dataset.tab));
      });
    }
    bar.innerHTML = `<a class="back-link" href="/billing.html${clubQuery}">← กลับหน้าบิล</a>
     <h1>เก็บเงิน · ${clubName(club)}</h1>
     <div class="collect-tabs" role="tablist">${
       organizer
         ? `<button type="button" role="tab" data-tab="court" aria-selected="${tab === 'court'}">เก็บเงินค่าคอร์ต</button>`
         : ''
     }<button type="button" role="tab" data-tab="general" aria-selected="${tab === 'general'}">เก็บเงินทั่วไป</button></div>`;
    if (tab === 'court') await openDraft();
    else await showCustom();
  }
  async function load() {
    picker.hidden = Boolean(id);
    if (id) {
      document.body.classList.remove('home');
      bill = await request();
      showBill();
      return;
    }
    mineCache.clear();
    clearBatchQrCache();
    batchSelected = null;
    const [list, memberBills] = await Promise.all([request().catch(() => null), loadMine()]);
    adminList = list;
    mine = memberBills;
    // Tell the menu around this page (court.html) whether to show the red "!" on the bills tab.
    if (window.parent !== window && mine.state === 'ok')
      parent.postMessage(
        {
          type: 'bills-due',
          count: mine.bills.filter(b => ['unpaid', 'rejected'].includes(b.status)).length,
        },
        location.origin,
      );
    showHome();
  }
  async function compress(file) {
    if (!file || file.size > 20 * 1024 * 1024) throw Error('เลือกรูปสลิปขนาดไม่เกิน 20 MB');
    const url = URL.createObjectURL(file);
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      const canvas = document.createElement('canvas');
      const ratio = Math.min(1, 1400 / Math.max(image.naturalWidth, image.naturalHeight));
      canvas.width = Math.max(1, Math.round(image.naturalWidth * ratio));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * ratio));
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = 'white';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      for (const quality of [0.88, 0.78, 0.66]) {
        const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
        if (blob && (blob.size <= 320 * 1024 || (quality === 0.66 && blob.size <= 1024 * 1024)))
          return blob;
      }
    } catch {
      if (['image/jpeg', 'image/png', 'image/webp'].includes(file.type) && file.size <= 1024 * 1024)
        return file;
    } finally {
      URL.revokeObjectURL(url);
    }
    throw Error('เปิดรูปสลิปไม่ได้หรือรูปใหญ่เกินไป ลองใช้ภาพหน้าจอ JPG หรือ PNG');
  }
  root.addEventListener('input', e => {
    if (!e.target.closest('#draft')) return;
    if (e.target.matches('[data-index]'))
      attendees[Number(e.target.dataset.index)].attended = e.target.checked;
    if (e.target.name === 'perShuttle') {
      root.querySelector('#countLabel').hidden = !e.target.checked;
      root.querySelector('#shuttleLabel').firstChild.textContent = e.target.checked
        ? 'ราคาต่อลูก (บาท)'
        : 'ค่าลูกรวม (บาท)';
    }
    preview();
  });
  root.addEventListener('change', async e => {
    if (e.target.matches('[data-batch-bill]')) {
      const billId = e.target.dataset.batchBill;
      if (!batchSelected) batchSelected = new Set();
      if (e.target.checked) batchSelected.add(billId);
      else batchSelected.delete(billId);
      showHome();
      return;
    }
    if (e.target.id === 'mineBatchSlip') {
      const input = e.target,
        file = input.files[0];
      input.value = '';
      const group = activeBatchGroup();
      const selected = selectedBatchBills(group);
      if (!file || selected.length < 2) return;
      try {
        const total = selected.reduce((sum, b) => sum + b.amount, 0);
        const names = selected
          .map(b => dateLabel(b.date) + (b.title ? ' · ' + b.title : ''))
          .join(', ');
        const summary = `โอนรวม ${selected.length} บิล (${names}) · รวม ${money(total)} บาท`;
        const choice = await previewSlip(file, summary, () => input.click());
        if (choice !== 'confirm') return;
        return run(async () => {
          const blob = await compress(file);
          const url = new URL('/api/billing', location.origin);
          url.searchParams.set('club', club);
          url.searchParams.set('action', 'upload-batch');
          url.searchParams.set('items', batchItemsParam(selected));
          window.SenaLineNotice?.preload();
          const response = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': blob.type },
            body: blob,
            cache: 'no-store',
          });
          if (!response.ok) {
            const error = await response.json().catch(() => ({}));
            throw Error(error.error || 'เชื่อมต่อระบบบิลไม่สำเร็จ');
          }
          noticeFrom('upload-batch', await response.json());
          const delivery = lastNoticeDelivery;
          await mineChanged();
          showPaymentFeedback(`แนบสลิปแล้ว · จ่ายแล้ว ${selected.length} บิล`, summary, delivery);
        });
      } catch (error) {
        message(error.message, true);
      }
      return;
    }
    if (e.target.id === 'mineSlip') {
      const input = e.target,
        item = mineItem(input.dataset.bill),
        file = input.files[0];
      input.value = '';
      if (!file || !item) return;
      try {
        const { detail, payer } = await mineDetail(item);
        const summary = `${dateLabel(item.date)}${item.title ? ' · ' + item.title : ''} · ${payer.name} · ${money(payer.amount)} บาท`;
        const choice = await previewSlip(file, summary, () => input.click());
        if (choice !== 'confirm') return;
        return run(async () => {
          const blob = await compress(file);
          await mineCall(
            item,
            'upload',
            { method: 'POST', headers: { 'Content-Type': blob.type }, body: blob },
            payer.id,
            payer.amount,
            detail.paymentRevision,
          );
          const delivery = lastNoticeDelivery;
          await mineChanged();
          showPaymentFeedback('แนบสลิปแล้ว · จ่ายแล้ว', summary, delivery);
        });
      } catch (error) {
        message(error.message, true);
      }
      return;
    }
    if (e.target.id === 'paymentSlip') {
      const input = e.target,
        payer = bill.payers.find(p => p.id === input.dataset.payer),
        paymentRevision = bill.paymentRevision;
      const file = input.files[0];
      input.value = '';
      if (!file || !payer) return;
      try {
        const summary = `${payer.name} · ${money(payer.amount)} บาท`;
        const choice = await previewSlip(
          file,
          `${payer.name} · ยอดที่ต้องจ่าย ${money(payer.amount)} บาท`,
          () => input.click(),
        );
        if (choice !== 'confirm') return;
        return run(async () => {
          const blob = await compress(file);
          await request(
            'upload',
            { method: 'POST', headers: { 'Content-Type': blob.type }, body: blob },
            payer.id,
            payer.amount,
            paymentRevision,
          );
          const delivery = lastNoticeDelivery;
          await load();
          showPaymentFeedback('แนบสลิปแล้ว · จ่ายแล้ว', summary, delivery);
        });
      } catch (error) {
        message(error.message, true);
      }
      return;
    }
    if (!e.target.closest('#draft') || editing) return;
    if (e.target.id === 'source' && e.target.value) {
      root.querySelector('[name=date]').value = e.target.value;
      fillAttendees(e.target.value);
    } else if (e.target.name === 'date') {
      root.querySelector('#source').value = e.target.value;
      fillAttendees(e.target.value);
    }
  });
  root.addEventListener('submit', e => {
    e.preventDefault();
    if (e.target.id === 'draft') {
      const draft = costDraft();
      if (!draft || !draft.attendees.length || draft.court + draft.shuttle < 1) {
        message('ตรวจค่าใช้จ่ายและเลือกรายชื่อที่ต้องการเก็บเงินก่อน', true);
        return;
      }
      run(async () => {
        if (editing) {
          await post('edit', { ...draft, revision: bill.revision });
          editing = false;
          await load();
        } else {
          window.SenaLineNotice?.preload();
          let result;
          if (additionalKey && additionalDate === draft.date) {
            result = await post(null, { ...draft, additional: additionalKey });
          } else {
            result = await post(null, draft);
            if (result.existing) {
              if (
                !(await window.SenaConfirm({
                  title: 'วันนี้เปิดบิลไปแล้ว',
                  message: 'ต้องการสร้างบิลเพิ่มเติมแยกจากบิลเดิมใช่ไหม?',
                  confirmText: 'สร้างบิลเพิ่มเติม',
                }))
              )
                return message('');
              additionalKey = Array.from(crypto.getRandomValues(new Uint8Array(16)), n =>
                n.toString(16).padStart(2, '0'),
              ).join('');
              additionalDate = draft.date;
              result = await post(null, { ...draft, additional: additionalKey });
            }
          }
          id = result.id;
          // Post "bill opened" to the group before leaving this page (at most 4 s).
          if (result.notice && window.SenaLineNotice)
            await Promise.race([
              window.SenaLineNotice.send(result.notice),
              new Promise(resolve => setTimeout(resolve, 4000)),
            ]);
          location.replace(linkToBill(id, true).href);
        }
      });
    }
  });
  root.addEventListener('click', async e => {
    const target = e.target.closest('[data-action]');
    if (!target || busy) return;
    const action = target.dataset.action;
    const payer = bill?.payers.find(p => p.id === target.dataset.payer);
    if (action === 'slip-prune-preview')
      return run(async () => {
        const box = root.querySelector('#slipPruneBox');
        const { prunable } = await request('slip-storage');
        box.hidden = false;
        box.innerHTML = prunable.slips
          ? `<p>จะลบสลิป ${prunable.slips} ใบ ได้พื้นที่คืนประมาณ ${megabytes(prunable.bytes)} MB ลบแล้วเปิดดูสลิปเหล่านี้ไม่ได้อีก</p>
             <div class="actions"><button type="button" class="primary" data-action="slip-prune">ยืนยันลบ</button><button type="button" data-action="slip-prune-cancel">ยกเลิก</button></div>`
          : '<p>ยังไม่มีสลิปที่ครบกำหนดลบ (บิลจ่ายครบหรือยกเลิกเกิน 30 วัน, คนที่จ่ายแล้วในบิลที่ยังค้างเกิน 60 วัน)</p>';
      });
    if (action === 'slip-prune-cancel') {
      root.querySelector('#slipPruneBox').hidden = true;
      return;
    }
    if (action === 'slip-prune')
      return run(async () => {
        const result = await post('slip-prune', {});
        await load();
        message(
          `ลบสลิปแล้ว ${result.removed.slips} ใบ · ได้พื้นที่คืน ${megabytes(result.removed.bytes)} MB`,
        );
      });
    if (action === 'mention-diagnostics')
      return run(async () => {
        const response = await fetch('/api/line?mentionDiagnostics=1&club=' + club, {
            cache: 'no-store',
          }),
          data = await response.json();
        if (!response.ok) throw Error(data.error || 'ตรวจไม่ได้');
        const reasons = {
          mention_ready: 'ยืนยัน userId ในกลุ่มแล้ว',
          not_linked: 'ยังไม่พบการผูกบัญชีผู้จ่าย',
          legacy_payer_key: 'บิลเก่าไม่ได้อ้างอิงรหัสสมาชิก',
          not_in_group_or_provider_mismatch: 'LINE หาในกลุ่มไม่เจอ: ตรวจสมาชิกกลุ่มและ Provider',
          line_credentials_rejected: 'LINE ไม่รับสิทธิ์ Access Token',
          invalid_line_user_id: 'รหัส LINE ไม่ถูกต้อง',
          line_profile_identity_mismatch: 'LINE ตอบรหัสสมาชิกไม่ตรงกับที่ขอ',
          reply_message_limit: 'รายชื่อเกินขีดจำกัดคำตอบ: ยังไม่ได้แท็กใคร',
          line_profile_error: 'LINE ตรวจสมาชิกไม่สำเร็จ',
          line_profile_timeout_or_network: 'ตรวจสมาชิกหมดเวลาหรือเครือข่ายขัดข้อง',
        };
        const lines = [
          'ผลตรวจแท็ก LINE · ' + clubName(club),
          'รูปแบบข้อความ: HTTP ' + data.validation.status,
          'พร้อมแท็กตอนตรวจ: ' + data.mentionCount + ' คน',
          data.webhook.checked
            ? 'Webhook: ' +
              (data.webhook.endpointMatches ? 'URL ถูกต้อง' : 'URL ไม่ตรงกับเว็บนี้') +
              ' · ' +
              (data.webhook.active ? 'เปิดอยู่' : 'ปิดอยู่')
            : 'ยังตรวจ Webhook ไม่ได้',
          ...data.payers.map(
            p =>
              '• ' +
              p.name +
              ': ' +
              (reasons[p.reason] || p.reason) +
              (p.httpStatus ? ' (HTTP ' + p.httpStatus + ')' : ''),
          ),
        ];
        if (data.latest)
          lines.push(
            'คำสั่งที่ตรวจล่าสุด: ' +
              (data.latest.command || 'badbot bill') +
              ' · ' +
              new Date(data.latest.updatedAt).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok' }),
            'ส่งถึง LINE: HTTP ' +
              data.latest.replyStatus +
              ' · ส่งข้อมูล mention ' +
              data.latest.mentionCount +
              ' รายการ · ' +
              data.latest.messageTypes.join(', '),
            ...data.latest.payers.map(p => '• ' + p.name + ': ' + (reasons[p.reason] || p.reason)),
          );
        else lines.push('ยังไม่มีบันทึกคำสั่งจริง ให้พิมพ์ badbot bill ในกลุ่มแล้วกดตรวจอีกครั้ง');
        if (data.latest) {
          lines.push(
            'ผล API: ' +
              ({
                accepted: 'LINE รับคำขอแล้ว แต่ยังไม่ยืนยันสีแท็กหรือการแจ้งเตือน',
                rejected: 'LINE ปฏิเสธข้อความ — การแท็กไม่สำเร็จ',
                network_error: 'ติดต่อ LINE ไม่สำเร็จ — ยังยืนยันการส่งไม่ได้',
              }[data.latest.outcome] || 'บันทึกเก่ามีเฉพาะ HTTP status'),
          );
          if (data.latest.requestId) lines.push('LINE request ID: ' + data.latest.requestId);
          if (data.latest.error) lines.push('Error: ' + JSON.stringify(data.latest.error));
          if (data.latest.payload)
            lines.push(
              'Payload ที่ส่ง (แทน userId ด้วยรหัสตัวอย่าง; ไม่เก็บ replyToken):',
              JSON.stringify(data.latest.payload, null, 2),
            );
        }
        if (data.validation.message) lines.push(data.validation.message);
        let report = root.querySelector('#mentionReport');
        if (!report) {
          report = document.createElement('textarea');
          report.id = 'mentionReport';
          report.readOnly = true;
          report.rows = 12;
          report.setAttribute('aria-label', 'ผลตรวจแท็ก LINE สำหรับคัดลอก');
          root.prepend(report);
        }
        report.value = lines.join('\n');
        message('ตรวจแล้ว คัดลอกผลตรวจด้านบนส่งให้ผู้จัดหรือผู้พัฒนาได้', false, { persist: true });
      });
    if (action === 'nag' || action === 'nag-all') {
      const groups = window.BillingOverview.owing(adminList.bills).groups;
      const chosen = action === 'nag' ? groups.filter(g => g.name === target.dataset.name) : groups;
      return copy(window.BillingOverview.reminderText(chosen, clubName(club), money), target);
    }
    if (action === 'mine-batch-slip') return root.querySelector('#mineBatchSlip')?.click();
    if (action === 'mine-slip') {
      const input = root.querySelector('#mineSlip');
      input.dataset.bill = target.dataset.bill;
      return input.click();
    }
    if (action === 'mine-cash') {
      const item = mineItem(target.dataset.bill);
      return run(async () => {
        const { payer } = await mineDetail(item);
        if (
          !(await window.SenaConfirm({
            title: `แจ้งจ่ายเงินสด ${money(payer.amount)} บาท?`,
            message: 'ยอดจะยังไม่ถูกบันทึกว่าจ่าย จนกว่าผู้จัดจะยืนยันว่าได้รับเงินแล้ว',
            confirmText: 'ยืนยันแจ้งจ่ายเงินสด',
          }))
        )
          return;
        await mineCall(
          item,
          'cash-request',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: '{}',
          },
          payer.id,
        );
        await mineChanged();
        message('แจ้งจ่ายเงินสดแล้ว · รอผู้จัดยืนยัน');
      });
    }
    if (action.startsWith('rv-')) {
      const name = target.dataset.name,
        amount = money(Number(target.dataset.amount));
      const approveRow = async () => {
        if (
          !(await window.SenaConfirm({
            title: `ยืนยันว่า ${name} จ่าย ${amount} บาท?`,
            message: 'ตรวจยอดและบัญชีรับเงินเรียบร้อยแล้ว',
            confirmText: 'ยืนยันจ่ายแล้ว',
          }))
        )
          return;
        return run(async () => {
          await adminCall(target, 'review', {
            payer: target.dataset.payer,
            receiptId: target.dataset.receipt,
            status: 'paid',
            note: '',
          });
          await load();
          message('ยืนยันแล้ว · ' + name + ' จ่ายแล้ว');
        });
      };
      const rejectRow = () => {
        const row = adminList.bills
          .find(b => b.id === target.dataset.bill)
          ?.payers.find(p => p.id === target.dataset.payer);
        const promptTitle =
          row?.bundle?.count > 1
            ? `เหตุผลที่ให้ส่งสลิปใหม่ (สลิปนี้โอนรวม ${row.bundle.count} บิล · จะตีกลับเฉพาะบิลนี้)`
            : 'เหตุผลที่ให้ส่งสลิปใหม่';
        const note = prompt(promptTitle, window.SlipCheckText?.rejectNote(row?.aiCheck) || '');
        if (note === null) return;
        return run(async () => {
          await adminCall(target, 'review', {
            payer: target.dataset.payer,
            receiptId: target.dataset.receipt,
            status: 'rejected',
            note: note.trim(),
          });
          await load();
          message('ให้ ' + name + ' ส่งสลิปใหม่แล้ว');
        });
      };
      if (action === 'rv-slip')
        return run(async () => {
          const row = adminList.bills
            .find(b => b.id === target.dataset.bill)
            ?.payers.find(p => p.id === target.dataset.payer);
          const blob = await adminCall(target, 'slip');
          const bundleNote =
            row?.bundle?.count > 1
              ? ` · โอนรวม ${row.bundle.count} บิล (${money(row.bundle.total)} บ.)`
              : '';
          openReceiptModal(blob, {
            title: `${name} · ยอดบิล ${amount} บาท${bundleNote}`,
            aiHtml: row ? aiLines({ hasSlip: true, aiCheck: row.aiCheck }) : '',
            onApprove: row?.status === 'review' ? approveRow : undefined,
            onReject:
              !row || (row.method !== 'cash' && ['review', 'paid'].includes(row.status))
                ? rejectRow
                : undefined,
          });
        });
      if (action === 'rv-approve') return approveRow();
      if (action === 'rv-reject') return rejectRow();
      const received = action === 'rv-cash';
      if (received) window.SenaLineNotice?.preload();
      if (
        !(await window.SenaConfirm(
          received
            ? {
                title: `ยืนยันรับเงินสดจาก ${name}?`,
                message: `ได้รับเงินสด ${amount} บาทเรียบร้อยแล้ว`,
                confirmText: 'ยืนยันรับเงินสด',
              }
            : {
                title: `ยกเลิกรายการรับเงินสดของ ${name}?`,
                message: 'สถานะจะกลับเป็นยังไม่จ่าย',
                confirmText: 'ยกเลิกรายการเงินสด',
                danger: true,
              },
        ))
      )
        return;
      return run(async () => {
        await adminCall(target, 'cash', {
          payer: target.dataset.payer,
          received,
          revision: Number(target.dataset.revision),
        });
        const delivery = lastNoticeDelivery;
        await load();
        if (received)
          showPaymentFeedback(
            'บันทึกรับเงินสดแล้ว · จ่ายแล้ว',
            `${name} · ${amount} บาท`,
            delivery,
          );
        else message('ยกเลิกรายการรับเงินสดแล้ว');
      });
    }
    if (action === 'open-mine') {
      openBill = target.dataset.bill;
      batchSelected = null;
      return showHome();
    }
    if (action === 'mine-copy') return copy(target.dataset.value, target);
    if (action === 'mine-view-slip')
      return run(async () => {
        const item = mineItem(target.dataset.bill);
        const response = await fetch(
          `/api/billing?club=${club}&bill=${encodeURIComponent(item.id)}&action=slip`,
          { headers: { 'X-Bill-Token': payTokenOf(item) }, cache: 'no-store' },
        );
        if (!response.ok) throw Error('ไม่พบสลิป (อาจถูกลบหลังจ่ายครบแล้ว)');
        const bundleNote =
          item.bundle?.count > 1
            ? ` · โอนรวม ${item.bundle.count} บิล (${money(item.bundle.total)} บ.)`
            : '';
        openReceiptModal(await response.blob(), {
          title: `${item.name} · ${money(item.amount)} บาท${bundleNote}`,
        });
      });
    if (action === 'save-qr')
      return shareQrPhoto(
        mineCache.get(target.dataset.bill)?.photo,
        root.querySelector('#mineSaveHint'),
      );
    if (action === 'save-batch-qr')
      return shareQrPhoto(
        batchQrCache.get(target.dataset.key)?.photo,
        root.querySelector('#mineSaveHint'),
      );
    if (action === 'reload') return run(load);
    if (action === 'set-promptpay') {
      const promptpay = prompt('เลขพร้อมเพย์เริ่มต้น 10 หรือ 13 หลัก', adminList.promptpay)?.trim();
      if (promptpay === undefined) return;
      if (!validPromptPay(promptpay)) {
        message(
          'กรุณาใส่พร้อมเพย์เท่านั้น: เบอร์โทร 10 หลัก (ขึ้นต้น 0) หรือเลขบัตรประชาชน 13 หลัก ไม่รับเลขบัญชีธนาคาร',
          true,
        );
        return;
      }
      return run(async () => {
        await post('promptpay', { promptpay });
        await load();
        message('บันทึกเลขพร้อมเพย์เริ่มต้นแล้ว');
      });
    }
    if (action === 'edit') {
      if (bill.editable && bill.kind === 'custom')
        return run(async () => {
          editing = true;
          await showCustom({
            title: bill.title,
            date: bill.date,
            transfer: bill.transfer,
            draft: bill.draft,
          });
        });
      if (bill.editable)
        return run(async () => {
          sessions = (await request('sessions')).sessions;
          editing = true;
          showDraft();
        });
      const transfer = prompt(
        'พร้อมเพย์เท่านั้น: เบอร์โทร 10 หลัก (ขึ้นต้น 0) หรือเลขบัตรประชาชน 13 หลัก ไม่รับเลขบัญชีธนาคาร',
        bill.transfer,
      )?.trim();
      if (transfer === undefined) return;
      if (!validPromptPay(transfer)) {
        message(
          'กรุณาใส่พร้อมเพย์เท่านั้น: เบอร์โทร 10 หลัก (ขึ้นต้น 0) หรือเลขบัตรประชาชน 13 หลัก ไม่รับเลขบัญชีธนาคาร',
          true,
        );
        return;
      }
      return run(async () => {
        await post('edit', { transfer, revision: bill.revision });
        await load();
      });
    }
    if (action === 'cancel' || action === 'restore') {
      if (
        action === 'cancel' &&
        !(await window.SenaConfirm({
          title: 'ยกเลิกบิลนี้?',
          message: 'บิลจะถูกซ่อนจากรายการค้าง และคุณสามารถเปิดบิลอีกครั้งได้ภายหลัง',
          confirmText: 'ยกเลิกบิล',
          danger: true,
        }))
      )
        return;
      return run(async () => {
        await post(action, { revision: bill.revision });
        await load();
      });
    }
    if (action === 'cancel-draft') {
      if (collect) return location.assign('/billing.html' + clubQuery);
      editing = false;
      return bill ? showBill() : showHome();
    }
    if (action === 'add-member') {
      const select = root.querySelector('#addMember');
      const member = memberList.find(m => m.payerKey === select.value);
      if (!member) {
        select.focus();
        return;
      }
      const same = attendees.find(p => p.payerKey === member.payerKey && !p.guest && !p.friend);
      if (same) same.attended = true;
      else
        attendees.push({
          name: member.name,
          payer: member.name,
          payerKey: member.payerKey,
          attended: true,
        });
      return renderAttendees();
    }
    if (action === 'add-guest') {
      const nameInput = root.querySelector('#addGuest'),
        hostInput = root.querySelector('#addHost');
      const name = nameInput.value.trim().replace(/\s+/g, ' ');
      if (!name) {
        nameInput.focus();
        return;
      }
      const host = attendees.find(p => p.attended && p.payerKey === hostInput.value);
      if (!host) {
        hostInput.focus();
        message('เลือกว่าแขกมากับใคร ยอดจะรวมไปกับคนนั้น', true);
        return;
      }
      message('');
      const normalize = value => value.normalize('NFC').toLowerCase();
      const same = attendees.find(
        p => normalize(p.name) === normalize(name) && p.payerKey === host.payerKey,
      );
      if (same) same.attended = true;
      else
        attendees.push({
          name,
          payer: host.payer,
          payerKey: host.payerKey,
          attended: true,
          guest: true,
        });
      nameInput.value = '';
      return renderAttendees();
    }
    if (action === 'copy-promptpay') return copy(bill.transfer, target);
    if (action === 'qr' && payer)
      return run(async () => {
        qrPhoto = await qrPng(
          await request('qr', {}, payer.id, payer.amount, bill.paymentRevision),
        );
        qrImage.src = qrPhotoUrl = URL.createObjectURL(qrPhoto);
        qrSaveHint.textContent = navigator.canShare?.({ files: [qrPhoto] })
          ? 'ในเมนูแชร์ เลือกบันทึกรูปภาพ (Save Image)'
          : qrPhotoFallback;
        paymentQr.querySelector('#paymentQrAmount').textContent =
          payer.name + ' · ' + money(payer.amount) + ' บาท';
        paymentQr.showModal();
        message('');
      });
    if ((action === 'cash-request' || action === 'cash-cancel') && payer) {
      if (
        action === 'cash-request' &&
        !(await window.SenaConfirm({
          title: `แจ้งจ่ายเงินสด ${money(payer.amount)} บาท?`,
          message: 'ยอดจะยังไม่ถูกบันทึกว่าจ่าย จนกว่าผู้จัดจะยืนยันว่าได้รับเงินแล้ว',
          confirmText: 'ยืนยันแจ้งจ่ายเงินสด',
        }))
      )
        return;
      return run(async () => {
        await post(action, {});
        await load();
      });
    }
    if ((action === 'cash' || action === 'undo-cash') && payer) {
      const received = action === 'cash';
      if (received) window.SenaLineNotice?.preload();
      if (
        !(await window.SenaConfirm(
          received
            ? {
                title: `ยืนยันรับเงินสดจาก ${payer.name}?`,
                message: `ได้รับเงินสด ${money(payer.amount)} บาทเรียบร้อยแล้ว`,
                confirmText: 'ยืนยันรับเงินสด',
              }
            : {
                title: `ยกเลิกรายการรับเงินสดของ ${payer.name}?`,
                message: 'สถานะจะกลับเป็นยังไม่จ่าย',
                confirmText: 'ยกเลิกรายการเงินสด',
                danger: true,
              },
        ))
      )
        return;
      return run(async () => {
        await post('cash', { payer: payer.id, received, revision: bill.revision });
        const delivery = lastNoticeDelivery;
        await load();
        if (received)
          showPaymentFeedback(
            'บันทึกรับเงินสดแล้ว · จ่ายแล้ว',
            `${payer.name} · ${money(payer.amount)} บาท`,
            delivery,
          );
        else message('ยกเลิกรายการรับเงินสดแล้ว');
      });
    }
    if (action === 'upload' && payer) {
      const input = root.querySelector('#paymentSlip');
      input.dataset.payer = payer.id;
      return input.click();
    }
    if (action === 'share') {
      const lines = [
        '💸 ' +
          clubName(bill.club) +
          ' · ' +
          dateLabel(bill.date) +
          (bill.title ? ' · ' + bill.title : ''),
        'ค้าง ' + money(bill.outstanding) + ' บาท',
      ];
      for (const p of bill.payers.filter(p => ['unpaid', 'rejected'].includes(p.status)))
        lines.push('• ' + p.name + ' ' + money(p.amount) + ' บาท · ' + states[p.status]);
      const reviewing = bill.payers.filter(p => p.status === 'review').length;
      if (reviewing) lines.push('รอตรวจสลิป/เงินสด ' + reviewing + ' คน');
      lines.push(linkToBill(id).href);
      return copy(lines.join('\n'), target);
    }
    if (action === 'ai-recheck' && payer)
      return run(async () => {
        await post('slip-check', { payer: payer.id });
        await load();
      });
    const reviewBill = async (reviewAction, who) => {
      const promptTitle =
        who.bundle?.count > 1
          ? `เหตุผลที่ให้ส่งสลิปใหม่ (สลิปนี้โอนรวม ${who.bundle.count} บิล · จะตีกลับเฉพาะบิลนี้)`
          : 'เหตุผลที่ให้ส่งสลิปใหม่';
      const note =
        reviewAction === 'reject'
          ? prompt(promptTitle, window.SlipCheckText?.rejectNote(who.aiCheck) || '')
          : '';
      if (
        note === null ||
        (reviewAction === 'approve' &&
          !(await window.SenaConfirm({
            title: `ยืนยันว่า ${who.name} จ่าย ${money(who.amount)} บาท?`,
            message: 'ตรวจยอดและบัญชีรับเงินเรียบร้อยแล้ว',
            confirmText: 'ยืนยันจ่ายแล้ว',
          })))
      )
        return;
      run(async () => {
        await post('review', {
          payer: who.id,
          receiptId: who.receiptId,
          status: reviewAction === 'approve' ? 'paid' : 'rejected',
          note,
        });
        await load();
      });
    };
    if (action === 'slip' && payer)
      return run(async () => {
        const blob = await request('slip', {}, payer.id);
        const organizer = manage && Number.isInteger(bill.revision);
        const bundleNote =
          payer.bundle?.count > 1
            ? ` · โอนรวม ${payer.bundle.count} บิล (${money(payer.bundle.total)} บ.)`
            : '';
        openReceiptModal(blob, {
          title: `${payer.name} · ยอดบิล ${money(payer.amount)} บาท${bundleNote}`,
          aiHtml: organizer ? aiLines(payer) : '',
          onApprove:
            organizer && !bill.cancelled && payer.status === 'review'
              ? () => reviewBill('approve', payer)
              : undefined,
          onReject:
            organizer &&
            !bill.cancelled &&
            payer.method !== 'cash' &&
            ['review', 'paid'].includes(payer.status)
              ? () => reviewBill('reject', payer)
              : undefined,
        });
      });
    if ((action === 'approve' || action === 'reject') && payer) return reviewBill(action, payer);
  });
  run(async () => {
    try {
      const memberResponse = await fetch('/api/member?club=' + club, { cache: 'no-store' });
      if (memberResponse.ok) memberSession = await memberResponse.json();
      if (
        memberSession?.requireLogin &&
        !manage &&
        id &&
        (!memberSession.loggedIn || !payerToken)
      ) {
        (embedded ? window.top : window).location.replace(
          '/liff.html?page=pay&club=' + club + '&bill=' + encodeURIComponent(id),
        );
        return;
      }
      if (!id && collect) {
        await showCollect();
        return;
      }
      if (!id && params.get('custom') === 'new') {
        showCustom();
        return;
      }
      await load();
      if (!id && manage && (params.has('date') || params.has('new'))) await openDraft();
    } catch (error) {
      if (manage && !payerToken)
        root.innerHTML =
          '<h1>บิลค่าใช้จ่าย</h1><a class="button" href="/court#booking">เข้าสู่ระบบผู้จัดจากหน้าจอง</a>';
      else if (root.querySelector('.bill-skeleton')) root.innerHTML = '';
      throw error;
    }
  });
})();
