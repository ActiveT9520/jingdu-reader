/* 通用 UI：提示、对话框、抽屉、浮动菜单 */
(function () {
  'use strict';
  const JD = window.JD = window.JD || {};
  const $ = s => document.querySelector(s);

  const overlay = $('#overlay');
  const toastsBox = $('#toasts');

  let openSheetEl = null;
  let openModals = [];

  /* ---------- 提示 ---------- */
  function toast(msg, type, ms) {
    const el = document.createElement('div');
    el.className = 'toast' + (type === 'err' ? ' err' : '');
    el.textContent = msg;
    toastsBox.appendChild(el);
    setTimeout(() => {
      el.classList.add('out');
      setTimeout(() => el.remove(), 260);
    }, ms || 2400);
  }

  /* ---------- 遮罩 ---------- */
  function syncOverlay() {
    const need = !!openSheetEl || openModals.length > 0;
    overlay.hidden = !need;
    document.body.classList.toggle('is-locked', need);
  }

  overlay.addEventListener('click', () => {
    if (openModals.length) closeModal(openModals[openModals.length - 1]);
    else closeSheet();
  });

  /* ---------- 抽屉 ---------- */
  function openSheet(el) {
    if (openSheetEl && openSheetEl !== el) closeSheet(true);
    closeAllModals(true);
    openSheetEl = el;
    el.hidden = false;
    syncOverlay();
  }

  function closeSheet(silent) {
    if (!openSheetEl) return;
    openSheetEl.hidden = true;
    openSheetEl = null;
    if (!silent) syncOverlay(); else syncOverlay();
  }

  function isSheetOpen(el) { return openSheetEl === el; }

  /* ---------- 弹窗 ---------- */
  function openModal(el) {
    if (!openModals.includes(el)) openModals.push(el);
    el.hidden = false;
    syncOverlay();
  }

  function closeModal(el) {
    const target = el || openModals[openModals.length - 1];
    if (!target) return;
    target.hidden = true;
    openModals = openModals.filter(x => x !== target);
    syncOverlay();
  }

  function closeAllModals(silent) {
    openModals.forEach(el => { el.hidden = true; });
    openModals = [];
    if (!silent) syncOverlay();
  }

  document.querySelectorAll('[data-close]').forEach(btn => {
    btn.addEventListener('click', () => {
      const modal = btn.closest('.modal');
      if (modal) closeModal(modal);
      else closeSheet();
    });
  });

  document.querySelectorAll('.modal').forEach(m => {
    m.addEventListener('click', e => { if (e.target === m) closeModal(m); });
  });

  /* ---------- 确认 / 输入 ---------- */
  function dialog(opts) {
    return new Promise(resolve => {
      const el = $('#dialog');
      const title = $('#dialogTitle');
      const msg = $('#dialogMsg');
      const input = $('#dialogInput');
      const ok = $('#dialogOk');
      const cancel = $('#dialogCancel');

      title.textContent = opts.title || '提示';
      msg.textContent = opts.message || '';
      msg.hidden = !opts.message;
      input.hidden = !opts.input;
      if (opts.input) input.value = opts.value || '';
      ok.textContent = opts.okText || '确定';
      ok.className = 'btn ' + (opts.danger ? 'btn-danger' : 'btn-primary');
      cancel.textContent = opts.cancelText || '取消';
      cancel.hidden = opts.hideCancel;

      const finish = val => {
        ok.onclick = null; cancel.onclick = null;
        input.onkeydown = null;
        closeModal(el);
        resolve(val);
      };
      ok.onclick = () => finish(opts.input ? input.value.trim() : true);
      cancel.onclick = () => finish(null);
      input.onkeydown = e => {
        if (e.key === 'Enter') { e.preventDefault(); finish(input.value.trim()); }
      };

      openModal(el);
      if (opts.input) setTimeout(() => { input.focus(); input.select(); }, 80);
      else setTimeout(() => ok.focus(), 60);
    });
  }

  const confirmDialog = (message, opts) => dialog(Object.assign({ message }, opts || {}))
    .then(v => v === true);
  const promptDialog = (message, value, opts) => dialog(Object.assign({ message, input: true, value }, opts || {}));

  /* ---------- 浮动菜单 ---------- */
  let menuEl = null;
  let menuHandlers = [];
  function closeMenu() {
    if (menuEl) { menuEl.remove(); menuEl = null; }
    // 二级菜单弹出来时，要把上一级挂的关闭监听撤掉，否则新菜单会被同一次点击立刻关掉
    menuHandlers.forEach(([type, fn, capture]) => document.removeEventListener(type, fn, capture));
    menuHandlers = [];
  }
  function menu(anchor, items) {
    closeMenu();
    const el = document.createElement('div');
    el.className = 'menu';
    items.forEach(it => {
      const b = document.createElement('button');
      b.textContent = it.label;
      if (it.danger) b.className = 'danger';
      b.addEventListener('click', ev => {
        ev.stopPropagation();
        closeMenu();
        it.onClick && it.onClick();
      });
      el.appendChild(b);
    });
    document.body.appendChild(el);
    const r = anchor.getBoundingClientRect();
    const mw = el.offsetWidth, mh = el.offsetHeight;
    let left = r.left;
    let top = r.bottom + 6;
    if (left + mw > window.innerWidth - 10) left = window.innerWidth - mw - 10;
    if (top + mh > window.innerHeight - 10) top = r.top - mh - 6;
    el.style.left = Math.max(10, left) + 'px';
    el.style.top = Math.max(10, top) + 'px';
    menuEl = el;
    setTimeout(() => {
      const onClick = () => closeMenu();
      const onScroll = () => closeMenu();
      menuHandlers.push(['click', onClick, false], ['scroll', onScroll, true]);
      document.addEventListener('click', onClick);
      document.addEventListener('scroll', onScroll, true);
    }, 0);
    return el;
  }

  JD.ui = {
    toast, openSheet, closeSheet, isSheetOpen, openModal, closeModal, closeAllModals,
    dialog, confirm: confirmDialog, prompt: promptDialog, menu, closeMenu,
    get anySheetOpen() { return !!openSheetEl; },
    get anyModalOpen() { return openModals.length > 0; },
  };
})();
