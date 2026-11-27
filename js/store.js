/* 设置、阅读进度、笔记 —— 均存在 localStorage */
(function () {
  'use strict';
  const JD = window.JD = window.JD || {};

  /* ---------- 工具 ---------- */
  const util = {
    uid() {
      return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    },
    clamp(v, a, b) { return Math.min(b, Math.max(a, v)); },
    esc(s) {
      return String(s == null ? '' : s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    },
    fmtBytes(n) {
      if (!n && n !== 0) return '—';
      const u = ['B', 'KB', 'MB', 'GB', 'TB'];
      let i = 0, v = n;
      while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
      return (v >= 10 || i === 0 ? Math.round(v) : v.toFixed(1)) + ' ' + u[i];
    },
    fmtDate(ts) {
      if (!ts) return '';
      const d = new Date(ts), now = new Date();
      const sameDay = d.toDateString() === now.toDateString();
      const pad = n => String(n).padStart(2, '0');
      if (sameDay) return `今天 ${pad(d.getHours())}:${pad(d.getMinutes())}`;
      if (now - d < 86400000 * 6) return `${Math.floor((now - d) / 86400000)} 天前`;
      return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())}`;
    },
    debounce(fn, wait) {
      let t = 0;
      return function (...args) {
        clearTimeout(t);
        t = setTimeout(() => fn.apply(this, args), wait);
      };
    },
    nextFrame() { return new Promise(r => requestAnimationFrame(() => r())); },
  };
  JD.util = util;

  /* ---------- 设置 ---------- */
  const SETTINGS_KEY = 'jingdu.settings.v1';
  const DEFAULTS = {
    paper: 'cream',
    mode: 'page',        // page | text
    fontSize: 19,
    lineHeight: 19,      // 存整数（19 → 1.9），方便滑杆
    fontFamily: 'serif',
    zoom: 100,
    pageMax: 860,
    quality: 2,          // 画面清晰度：1 流畅 / 2 高清（按设备真实像素）/ 3 极致
    invertPage: false,
    showPill: true,
    boxColor: '#dc2626',  // 画框默认颜色（记住上次用的）
    sort: 'recent',
    uncatCollapsed: false,   // 书架页「未分类」分组的折叠状态
  };

  let settings = Object.assign({}, DEFAULTS);
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) settings = Object.assign(settings, JSON.parse(raw) || {});
  } catch (e) { /* 忽略损坏的数据 */ }

  const settingsApi = {
    all() { return settings; },
    get(k) { return settings[k]; },
    set(patch) {
      Object.assign(settings, patch);
      try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch (e) {}
      window.dispatchEvent(new CustomEvent('jd:settings', { detail: settings }));
      return settings;
    },
    reset() { return this.set(Object.assign({}, DEFAULTS)); },
    defaults: DEFAULTS,
  };
  JD.settings = settingsApi;

  /* ---------- 自定义书架（分类） ----------
     书与书架的关系记在书的 meta 上（meta.shelfId），
     这里只存书架本身：id / 名称 / 创建时间 / 折叠状态。 */
  const SHELVES_KEY = 'jingdu.shelves.v1';
  let shelfList = [];
  try {
    const raw = JSON.parse(localStorage.getItem(SHELVES_KEY) || '[]');
    if (Array.isArray(raw)) {
      shelfList = raw.filter(s => s && s.id && s.name)
        .map(s => ({ id: s.id, name: s.name, createdAt: s.createdAt || Date.now(), collapsed: !!s.collapsed }));
    }
  } catch (e) { shelfList = []; }

  function persistShelves() {
    try { localStorage.setItem(SHELVES_KEY, JSON.stringify(shelfList)); } catch (e) {}
  }

  const shelvesApi = {
    list() { return shelfList.slice().sort((a, b) => a.createdAt - b.createdAt); },
    get(id) { return shelfList.find(s => s.id === id) || null; },
    exists(name, exceptId) {
      const n = String(name || '').trim();
      return shelfList.some(s => s.name === n && s.id !== exceptId);
    },
    add(name) {
      const s = {
        id: util.uid(),
        name: String(name || '').trim() || '新书架',
        createdAt: Date.now(),
        collapsed: false,
      };
      shelfList.push(s);
      persistShelves();
      return s;
    },
    rename(id, name) {
      const s = shelvesApi.get(id);
      if (!s) return null;
      s.name = String(name || '').trim() || s.name;
      persistShelves();
      return s;
    },
    remove(id) {
      shelfList = shelfList.filter(s => s.id !== id);
      persistShelves();
    },
    setCollapsed(id, value) {
      const s = shelvesApi.get(id);
      if (!s) return;
      s.collapsed = !!value;
      persistShelves();
    },
  };
  JD.shelves = shelvesApi;

  /* ---------- 阅读进度 ---------- */
  const PROGRESS_KEY = 'jingdu.progress.v1';
  let progressMap = {};
  try { progressMap = JSON.parse(localStorage.getItem(PROGRESS_KEY) || '{}') || {}; } catch (e) { progressMap = {}; }

  let saveTimer = 0;
  function flushProgress() {
    try { localStorage.setItem(PROGRESS_KEY, JSON.stringify(progressMap)); } catch (e) {}
  }
  const progressApi = {
    get(id) { return progressMap[id] || null; },
    set(id, data) {
      progressMap[id] = Object.assign({ at: Date.now() }, data);
      clearTimeout(saveTimer);
      saveTimer = setTimeout(flushProgress, 350);
    },
    remove(id) { delete progressMap[id]; flushProgress(); },
    all() { return progressMap; },
    flush: flushProgress,
  };
  JD.progress = progressApi;
  window.addEventListener('beforeunload', flushProgress);
  document.addEventListener('visibilitychange', () => { if (document.hidden) flushProgress(); });

  /* ---------- 笔记 ---------- */
  const NOTES_KEY = 'jingdu.notes.v1';
  let notes = [];
  try { notes = JSON.parse(localStorage.getItem(NOTES_KEY) || '[]') || []; } catch (e) { notes = []; }
  if (!Array.isArray(notes)) notes = [];

  function persistNotes() {
    try { localStorage.setItem(NOTES_KEY, JSON.stringify(notes)); } catch (e) {}
  }

  const notesApi = {
    list(bookId) {
      return notes.filter(n => n.bookId === bookId).sort((a, b) => a.page - b.page || a.createdAt - b.createdAt);
    },
    count(bookId) { return notes.filter(n => n.bookId === bookId).length; },
    add(data) {
      const note = Object.assign({
        id: util.uid(), bookId: '', page: 1, quote: '', text: '', createdAt: Date.now(),
      }, data);
      notes.push(note);
      persistNotes();
      return note;
    },
    update(id, patch) {
      const n = notes.find(x => x.id === id);
      if (n) { Object.assign(n, patch); persistNotes(); }
      return n;
    },
    remove(id) {
      notes = notes.filter(n => n.id !== id);
      persistNotes();
    },
    removeByBook(bookId) {
      notes = notes.filter(n => n.bookId !== bookId);
      persistNotes();
    },
    all() { return notes.slice(); },
  };
  JD.notes = notesApi;
})();
