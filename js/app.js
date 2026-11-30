/* 应用装配：路由、设置面板、笔记 */
(function () {
  'use strict';
  const JD = window.JD;
  const $ = s => document.querySelector(s);
  const { esc, clamp } = JD.util;

  /* PDF 引擎改为按需加载，worker 路径在 js/pdf-loader.js 里设置 */

  const viewShelf = $('#viewShelf');
  const viewReader = $('#viewReader');
  const notesSheet = $('#notesSheet');
  const settingsSheet = $('#settingsSheet');
  const notesList = $('#notesList');
  const noteCount = $('#noteCount');
  const selPop = $('#selPop');
  const composer = $('#composer');
  const composerQuote = $('#composerQuote');
  const composerText = $('#composerText');
  const composerPage = $('#composerPage');

  const tabbar = $('#tabbar');
  const tabHome = $('#tabHome');
  const tabShelf = $('#tabShelf');
  const tabNotes = $('#tabNotes');
  const brandSub = $('#brandSub');

  /* 副标题：每次回到首页都换一句读书格言 */
  function refreshBrandSub() {
    if (!brandSub || !JD.quotes) return;
    const q = JD.quotes.pick();
    brandSub.innerHTML = esc(q.text) + `<span class="q-a">——${esc(q.author)}</span>`;
    brandSub.classList.remove('is-fresh');
    void brandSub.offsetWidth;          // 强制回流，动画才能重播
    brandSub.classList.add('is-fresh');
    brandSub.title = `${q.text} —— ${q.author}`;
  }

  let currentBook = null;
  let pendingSel = null;
  let openingId = null;   // 正在打开的书籍，避免 hashchange 重复加载
  let lastTab = 'home';   // 从哪个分页进的阅读器，返回时回到那里

  /* 界面主题色：书架是 iOS 分组灰，阅读器打开时由 reader 改成纸张色 */
  function syncChromeTheme() {
    const meta = document.querySelector('meta[name="theme-color"]');
    if (!meta) return;
    const dark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    meta.setAttribute('content', dark ? '#000000' : '#f2f2f7');
  }

  /* ================= 分页切换 ================= */
  function applyTab(tab) {
    if (tab !== 'home' && tab !== 'shelf' && tab !== 'notes') tab = 'home';
    lastTab = tab;
    syncChromeTheme();
    tabHome.hidden = tab !== 'home';
    tabShelf.hidden = tab !== 'shelf';
    tabNotes.hidden = tab !== 'notes';
    tabbar.querySelectorAll('button[data-tab]').forEach(b => {
      const on = b.dataset.tab === tab;
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    window.scrollTo(0, 0);
    if (tab === 'home') { refreshBrandSub(); JD.shelf.renderHome(); JD.readTime.paint(); }
    else if (tab === 'shelf') { JD.shelf.render(); JD.shelf.updateStorage(); }
    else JD.notesPage.render();
  }

  function goTab(tab) {
    const h = tab === 'home' ? '#/' : '#/' + tab;
    if (location.hash === h) applyTab(tab);
    else location.hash = h;
  }

  /* ================= 路由 ================= */
  async function openBook(id, opts) {
    opts = opts || {};
    if (openingId === id) return;
    if (currentBook && currentBook.id === id && JD.reader.isOpen) {
      if (opts.startPage) JD.reader.scrollToPageStable(opts.startPage);
      return;
    }

    openingId = id;
    try {
      const meta = await JD.db.getMeta(id);
      if (!meta) { JD.ui.toast('这本书已不存在', 'err'); location.replace('#/'); return; }
      const blob = await JD.db.getBlob(id);
      if (!blob) { JD.ui.toast('文件丢失，请重新导入', 'err'); return; }

      currentBook = meta;
      if (!opts.fromRoute && location.hash !== '#/read/' + id) location.hash = '#/read/' + id;
      viewShelf.hidden = true;
      viewReader.hidden = false;
      document.body.classList.add('is-locked', 'reading-open');
      window.scrollTo(0, 0);
      hideSelPop();
      renderNotes();
      await JD.reader.open(meta, blob, { startPage: opts.startPage });
      JD.readTime.start();
    } finally {
      openingId = null;
    }
  }

  function backToShelf() {
    const h = lastTab === 'shelf' ? '#/shelf' : lastTab === 'notes' ? '#/notes' : '#/';
    if (location.hash && location.hash !== h) {
      location.replace(h);
    } else {
      showShelf();
    }
  }

  function showShelf() {
    if (!viewReader.hidden) {
      hideSelPop();
      setBoxMode(false);
      JD.readTime.stop();
      JD.reader.destroy();
      viewReader.hidden = true;
      viewShelf.hidden = false;
      document.body.classList.remove('is-locked', 'reading-open');
      currentBook = null;
      hideSelPop();
      JD.ui.closeSheet();
      JD.ui.closeAllModals();
      window.scrollTo(0, 0);
      syncChromeTheme();
      JD.shelf.refresh();
      JD.shelf.updateStorage();
      JD.readTime.paint();
    }
  }

  function route() {
    const h = location.hash || '';
    const m = /^#\/read\/(.+)$/.exec(h);
    if (m) {
      const id = decodeURIComponent(m[1]);
      if (currentBook && currentBook.id === id && (JD.reader.isOpen || openingId === id)) return;
      openBook(id, { fromRoute: true });
      return;
    }
    showShelf();
    const t = /^#\/(shelf|notes)\/?$/.exec(h);
    applyTab(t ? t[1] : 'home');
  }

  window.addEventListener('hashchange', route);

  tabbar.addEventListener('click', e => {
    const b = e.target.closest('button[data-tab]');
    if (b) goTab(b.dataset.tab);
  });

  /* ================= 阅读器工具栏 ================= */
  document.addEventListener('click', e => {
    const btn = e.target.closest('[data-act]');
    if (!btn || !viewReader.contains(btn)) return;
    const act = btn.dataset.act;
    if (act === 'back') backToShelf();
    else if (act === 'notes') openNotes();
    else if (act === 'settings') openSettings();
    else if (act === 'mode') {
      const next = JD.settings.get('mode') === 'page' ? 'text' : 'page';
      applyMode(next);
    }
  });

  async function applyMode(mode) {
    JD.settings.set({ mode });
    syncSettingsUI();
    if (JD.reader.isOpen) {
      await JD.reader.setMode(mode);
      JD.reader.applySettings();
    }
  }

  /* ================= 设置面板 ================= */
  const PAPERS = [
    { id: 'cream', name: '米黄', bg: '#f2ebdc', fg: '#332a1f' },
    { id: 'white', name: '素白', bg: '#f7f8f9', fg: '#20252b' },
    { id: 'sepia', name: '羊皮', bg: '#eee0c4', fg: '#463716' },
    { id: 'green', name: '豆绿', bg: '#d9e5cf', fg: '#22301c' },
    { id: 'blue', name: '雾蓝', bg: '#e2e9f1', fg: '#1e2a36' },
    { id: 'night', name: '夜间', bg: '#15171a', fg: '#c9cdd3' },
  ];

  function renderPapers() {
    const box = $('#papers');
    const cur = JD.settings.get('paper');
    box.innerHTML = '';
    PAPERS.forEach(p => {
      const b = document.createElement('button');
      b.className = 'paper-chip' + (p.id === cur ? ' on' : '');
      b.innerHTML = `<i style="background:${p.bg};color:${p.fg}">Aa</i>${p.name}`;
      b.addEventListener('click', () => {
        JD.settings.set({ paper: p.id });
        JD.reader.applySettings();
        renderPapers();
      });
      box.appendChild(b);
    });
  }

  function syncSettingsUI() {
    const s = JD.settings.all();
    $('#fontSize').value = s.fontSize;
    $('#fontSizeVal').textContent = s.fontSize;
    $('#lineHeight').value = s.lineHeight;
    $('#lineHeightVal').textContent = (s.lineHeight / 10).toFixed(1);
    $('#zoom').value = s.zoom;
    $('#zoomVal').textContent = s.zoom;
    $('#invertPage').checked = !!s.invertPage;
    $('#showPill').checked = !!s.showPill;
    const q = String(s.quality || 2);
    document.querySelectorAll('#qualitySeg button').forEach(b => b.classList.toggle('on', b.dataset.q === q));
    if ($('#qualityHint')) {
      $('#qualityHint').textContent = q === '1'
        ? '流畅最省内存，滚动最顺；高倍放大时会略软。'
        : q === '3'
          ? '极致按 1.5 倍于屏幕的像素渲染，放大看扫描图也锐利，占用内存更多。'
          : '高清按屏幕真实像素渲染，与原文件同样锐利。';
    }

    document.querySelectorAll('#modeSeg button').forEach(b => b.classList.toggle('on', b.dataset.mode === s.mode));
    document.querySelectorAll('#fontSeg button').forEach(b => b.classList.toggle('on', b.dataset.font === s.fontFamily));
    const isText = s.mode === 'text';
    $('#groupText').hidden = !isText;
    $('#groupPage').hidden = isText;
    $('#btnMode').title = isText ? '当前：文字重排' : '当前：原版版面';
  }

  function bindSettings() {
    renderPapers();
    syncSettingsUI();

    $('#fontSize').addEventListener('input', e => {
      JD.settings.set({ fontSize: +e.target.value });
      $('#fontSizeVal').textContent = e.target.value;
      JD.reader.applySettings();
    });
    $('#lineHeight').addEventListener('input', e => {
      JD.settings.set({ lineHeight: +e.target.value });
      $('#lineHeightVal').textContent = (e.target.value / 10).toFixed(1);
      JD.reader.applySettings();
    });
    $('#zoom').addEventListener('input', e => {
      JD.settings.set({ zoom: +e.target.value });
      $('#zoomVal').textContent = e.target.value;
      JD.reader.applySettings({ relayout: true });
    });
    $('#invertPage').addEventListener('change', e => {
      JD.settings.set({ invertPage: e.target.checked });
      JD.reader.applySettings();
    });
    $('#qualitySeg').addEventListener('click', e => {
      const b = e.target.closest('button[data-q]');
      if (!b) return;
      JD.settings.set({ quality: +b.dataset.q });
      syncSettingsUI();
      JD.reader.applySettings();
    });
    $('#showPill').addEventListener('change', e => {
      JD.settings.set({ showPill: e.target.checked });
      JD.reader.applySettings();
    });
    $('#modeSeg').addEventListener('click', e => {
      const b = e.target.closest('button[data-mode]');
      if (b) applyMode(b.dataset.mode);
    });
    $('#fontSeg').addEventListener('click', e => {
      const b = e.target.closest('button[data-font]');
      if (!b) return;
      JD.settings.set({ fontFamily: b.dataset.font });
      syncSettingsUI();
      JD.reader.applySettings();
    });
    $('#btnResetSettings').addEventListener('click', async () => {
      const yes = await JD.ui.confirm('所有阅读设置会恢复为默认值，笔记与书籍不受影响。', { title: '恢复默认', okText: '恢复' });
      if (!yes) return;
      JD.settings.reset();
      syncSettingsUI();
      renderPapers();
      if (JD.reader.isOpen) {
        JD.reader.applySettings({ relayout: true });
        if (JD.reader.mode !== 'page') JD.reader.setMode('page');
      }
      JD.ui.toast('已恢复默认设置');
    });
  }

  function openSettings() {
    if (JD.ui.isSheetOpen(settingsSheet)) { JD.ui.closeSheet(); return; }
    syncSettingsUI();
    JD.ui.openSheet(settingsSheet);
  }

  /* ================= 笔记 ================= */
  function openNotes() {
    if (JD.ui.isSheetOpen(notesSheet)) { JD.ui.closeSheet(); return; }
    renderNotes();
    JD.ui.openSheet(notesSheet);
  }

  function renderNotes() {
    if (!currentBook) return;
    const list = JD.notes.list(currentBook.id);
    noteCount.textContent = String(list.length);
    if (!list.length) {
      notesList.innerHTML = `
        <div class="notes-empty">
          <svg viewBox="0 0 24 24"><path d="M5 4h11l3 3v13H5z"/><path d="M8 10h8M8 14h5"/></svg>
          <div>还没有笔记或画框。<br>点顶栏的画框按钮，在纸面上点一下就能圈出一块红框；<br>选中正文里的文字，可以复制或「记一条」摘录下来。</div>
        </div>`;
      return;
    }
    notesList.innerHTML = '';
    list.forEach(n => {
      const el = document.createElement('div');
      el.className = 'note' + (n.kind === 'highlight' ? ' hl' : '');
      el.innerHTML = `
        <div class="note-top">
          <button class="note-page">第 ${n.page} 页</button>
          ${n.kind === 'highlight' ? `<i class="note-swatch" style="background:${esc(n.color || '#dc2626')}"></i><span class="note-kind">${n.quote ? '旧高亮' : '画框'}</span>` : ''}
          <span>${esc(JD.util.fmtDate(n.createdAt))}</span>
        </div>
        ${n.quote ? `<blockquote class="note-quote">${esc(n.quote)}</blockquote>` : ''}
        ${!n.quote && n.kind === 'highlight' && !n.text ? '<p class="note-text note-region">还没有笔记，点「加笔记」写一句</p>' : ''}
        ${n.text ? `<p class="note-text">${esc(n.text)}</p>` : ''}
        <div class="note-tools">
          <button data-jump>跳到这一页</button>
          ${n.kind === 'highlight' && !n.quote ? `<button data-edit>${n.text ? '编辑笔记' : '加笔记'}</button>` : ''}
          <button data-del>删除</button>
        </div>`;
      el.querySelector('[data-jump]').addEventListener('click', () => {
        JD.reader.scrollToPage(n.page, true);
        if (window.innerWidth < 900) JD.ui.closeSheet();
      });
      const editBtn = el.querySelector('[data-edit]');
      if (editBtn) editBtn.addEventListener('click', () => openComposer(n.page, '', n));
      el.querySelector('[data-del]').addEventListener('click', async () => {
        const yes = await JD.ui.confirm(
          n.kind === 'highlight' ? '删除这个画框？' : '删除这条笔记？删除后无法恢复。',
          { title: '删除', okText: '删除', danger: true }
        );
        if (!yes) return;
        JD.notes.remove(n.id);
        renderNotes();
        JD.reader.updateBadge();
        JD.reader.refreshHighlights();
        JD.notesPage.updateBadge();
      });
      notesList.appendChild(el);
    });
  }

  function markdownForBook() {
    const list = JD.notes.list(currentBook.id);
    const lines = [`# ${currentBook.title} · 读书笔记`, '', `> 导出时间：${new Date().toLocaleString('zh-CN')}`, ''];
    list.forEach(n => {
      lines.push(`## 第 ${n.page} 页`);
      if (n.quote) lines.push('', ...n.quote.split('\n').map(l => '> ' + l));
      if (n.text) lines.push('', n.text);
      lines.push('');
    });
    return lines.join('\n');
  }

  function exportNotes() {
    if (!currentBook) return;
    const list = JD.notes.list(currentBook.id);
    if (!list.length) { JD.ui.toast('还没有笔记可导出', 'err'); return; }
    const blob = new Blob([markdownForBook()], { type: 'text/markdown;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${currentBook.title}-笔记.md`;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
    JD.ui.toast('笔记已导出为 Markdown');
  }

  /* ================= 选中文字 → 复制 / 记笔记 ================= */
  function hideSelPop() {
    selPop.hidden = true;
    pendingSel = null;
  }

  function nodeEl(node) {
    return node && (node.nodeType === 1 ? node : node.parentElement);
  }

  /* 从一个 Range 里提炼出「文字 + 页码 + 屏幕位置」 */
  function infoFromRange(range, minLen) {
    if (!range) return null;
    const text = range.toString().replace(/\s+/g, ' ').trim();
    if (text.length < (minLen || 1)) return null;
    const el = nodeEl(range.startContainer);
    if (!el || !viewReader.contains(el)) return null;
    const rect = range.getBoundingClientRect();
    if (!rect || (!rect.width && !rect.height)) return null;
    const box = el.closest('[data-page]') || el.closest('[data-p]');
    const page = box ? parseInt(box.dataset.page || box.dataset.p, 10) : 0;
    return { text: text.slice(0, 500), page: page || JD.reader.currentPage, rect };
  }

  function selectionInfo() {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
    return infoFromRange(sel.getRangeAt(0), 2);
  }

  function positionSelPop(rect) {
    selPop.hidden = false;
    const w = selPop.offsetWidth;
    const h = selPop.offsetHeight;
    const cx = rect.left + rect.width / 2;
    const left = clamp(cx, w / 2 + 8, Math.max(w / 2 + 8, window.innerWidth - w / 2 - 8));
    let top = rect.top - 8;
    if (top - h < 64) top = Math.min(window.innerHeight - 12, rect.bottom + h + 12);
    selPop.style.left = left + 'px';
    selPop.style.top = top + 'px';
  }

  const handleSelection = JD.util.debounce(() => {
    if (viewReader.hidden || boxMode) return;
    const info = selectionInfo();
    if (!info) return;
    pendingSel = info;
    // 浮标已经显示时只更新选区内容，不跟着抖动，避免手指拖选时按钮乱跑
    if (selPop.hidden) positionSelPop(info.rect);
  }, 200);

  document.addEventListener('selectionchange', handleSelection);
  viewReader.addEventListener('scroll', () => { if (!selPop.hidden) hideSelPop(); }, true);

  function clearSelection() {
    const sel = window.getSelection();
    if (sel) sel.removeAllRanges();
  }

  async function copyText(text) {
    if (!text) return false;
    if (navigator.clipboard && window.isSecureContext) {
      try { await navigator.clipboard.writeText(text); return true; } catch (e) { /* 走下面的兜底 */ }
    }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;';
      document.body.appendChild(ta);
      ta.select();
      ta.setSelectionRange(0, text.length);
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch (e) { return false; }
  }

  $('#selCopyBtn').addEventListener('click', async () => {
    if (!pendingSel) return;
    const info = pendingSel;
    hideSelPop();
    const ok = await copyText(info.text);
    if (ok) JD.ui.toast('已复制');
    else JD.ui.toast('复制失败，请长按文字用系统菜单复制', 'err', 3200);
  });

  $('#selNoteBtn').addEventListener('click', () => {
    if (!pendingSel) return;
    openComposer(pendingSel.page, pendingSel.text);
    hideSelPop();
    clearSelection();
  });

  /* ============ 画框：点一下定 A 点，B 点自动生成，两个点都能拖 ============ */
  const boxLayer = document.createElement('div');
  boxLayer.className = 'box-layer';
  boxLayer.hidden = true;
  const boxRectEl = document.createElement('div');
  boxRectEl.className = 'box-rect';
  boxLayer.appendChild(boxRectEl);
  document.body.appendChild(boxLayer);

  const boxA = document.createElement('div');
  boxA.className = 'box-handle';
  boxA.hidden = true;
  const boxB = document.createElement('div');
  boxB.className = 'box-handle';
  boxB.hidden = true;
  document.body.appendChild(boxA);
  document.body.appendChild(boxB);

  const boxBar = document.getElementById('boxBar');
  const boxTip = document.getElementById('hlTip');
  const btnBox = document.getElementById('btnBox');
  const boxColors = document.getElementById('boxColors');
  const boxNoteBtn = document.getElementById('boxNoteBtn');
  const boxNotePanel = document.getElementById('boxNotePanel');
  const boxNoteText = document.getElementById('boxNoteText');
  const boxSaveBtn = document.getElementById('boxSave');

  let boxMode = false;     // 画框模式（顶栏按钮开启）
  let boxSel = null;       // { pageEl, page, a:{u,v}, b:{u,v} } —— u/v 为页内 0~1 的比例
  let boxDrag = null;      // 正在拖的点：'a' | 'b'
  let boxTap = null;       // 按下时记一笔，抬手还在原地才算“点一下”
  let boxColor = JD.settings.get('boxColor') || '#dc2626';
  let boxNote = '';        // 当前这个框附带的笔记

  const clamp01 = v => Math.max(0, Math.min(1, v));

  /* #dc2626 + 0.16 → rgba(220,38,38,.16)：填充跟着框色走 */
  function hexA(hex, a) {
    const m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(String(hex || ''));
    if (!m) return 'rgba(220,38,38,' + a + ')';
    return `rgba(${parseInt(m[1], 16)},${parseInt(m[2], 16)},${parseInt(m[3], 16)},${a})`;
  }

  function syncNoteBtn() {
    if (boxNoteBtn) boxNoteBtn.classList.toggle('has-text', !!String(boxNote || '').trim());
  }

  function applyBoxColor() {
    boxRectEl.style.borderColor = boxColor;
    boxRectEl.style.background = hexA(boxColor, 0.16);
    boxA.style.background = boxColor;
    boxB.style.background = boxColor;
    if (boxSaveBtn) {
      boxSaveBtn.style.background = boxColor;
      // 浅色（比如琥珀）上白字看不清，换成深墨色
      const lin = (hexA(boxColor, 1).match(/\d+/g) || [220, 38, 38])
        .slice(0, 3)
        .reduce((s, v, i) => s + (+v) * [0.2126, 0.7152, 0.0722][i], 0) / 255;
      boxSaveBtn.style.color = lin > 0.62 ? '#241f19' : '#fff';
    }
    if (boxColors) {
      boxColors.querySelectorAll('button[data-color]').forEach(b => {
        const on = b.dataset.color === boxColor;
        b.classList.toggle('on', on);
        b.setAttribute('aria-checked', on ? 'true' : 'false');
      });
    }
  }

  function setBoxColor(c) {
    if (!c) return;
    boxColor = c;
    JD.settings.set({ boxColor: c });
    applyBoxColor();
  }

  function closeBoxNote() {
    if (!boxNotePanel) return;
    if (boxNoteText) boxNote = boxNoteText.value;
    boxNotePanel.hidden = true;
    syncNoteBtn();
  }

  function toggleBoxNote(force) {
    if (!boxNotePanel) return;
    const open = force === undefined ? boxNotePanel.hidden : !!force;
    if (open) {
      boxNotePanel.hidden = false;
      // 贴在保存条下面，颜色/按钮换行时也不会盖住
      const r = boxBar ? boxBar.getBoundingClientRect() : null;
      if (r && r.height) boxNotePanel.style.top = Math.round(r.bottom + 6) + 'px';
      setTimeout(() => boxNoteText && boxNoteText.focus(), 80);
    } else {
      closeBoxNote();
    }
  }

  /* 顶栏、翻页条、保存条这些「界面」上的点按不算画框 */
  const UI_SEL = '.reader-bar,.pager,.progress-pill,.box-bar,.box-note-panel,.hl-tip,.box-handle,.sheet,.modal-card,.toast,.sel-pop';
  function isUiHit(t) {
    return !!(t && t.closest && t.closest(UI_SEL));
  }

  /* 点在哪一页：先找正落在纸面上的；点在页边、页缝里也有 56px 容差 */
  function pageAtPoint(x, y) {
    const els = document.querySelectorAll('#pages > .page');
    if (!els.length) return null;
    for (const el of els) {
      const b = el.getBoundingClientRect();
      if (b.width && b.height && x >= b.left && x <= b.right && y >= b.top && y <= b.bottom) return el;
    }
    let best = null;
    let bestD = Infinity;
    for (const el of els) {
      const b = el.getBoundingClientRect();
      if (!b.width || !b.height) continue;
      if (b.bottom < -320 || b.top > innerHeight + 320) continue;
      const dx = Math.max(b.left - x, 0, x - b.right);
      const dy = Math.max(b.top - y, 0, y - b.bottom);
      const d = Math.hypot(dx, dy);
      if (d <= 56 && d < bestD) { bestD = d; best = el; }
    }
    return best;
  }

  /* 把手里的比例坐标换成屏幕像素：滚动、缩放、换纸色都能跟着走 */
  function boxPoints() {
    const pb = boxSel.pageEl.getBoundingClientRect();
    return {
      pb,
      ax: pb.left + boxSel.a.u * pb.width,
      ay: pb.top + boxSel.a.v * pb.height,
      bx: pb.left + boxSel.b.u * pb.width,
      by: pb.top + boxSel.b.v * pb.height,
    };
  }

  function hideBoxUI() {
    boxLayer.hidden = true;
    boxA.hidden = true;
    boxB.hidden = true;
    if (boxBar) boxBar.hidden = true;
    closeBoxNote();
  }

  function paintBox() {
    if (!boxSel || !boxSel.pageEl || !boxSel.pageEl.isConnected) {
      boxSel = null;
      hideBoxUI();
      return;
    }
    const p = boxPoints();
    if (!p.pb.width || !p.pb.height) { hideBoxUI(); return; }
    const l = Math.min(p.ax, p.bx);
    const t = Math.min(p.ay, p.by);
    boxRectEl.style.left = l + 'px';
    boxRectEl.style.top = t + 'px';
    boxRectEl.style.width = Math.abs(p.bx - p.ax) + 'px';
    boxRectEl.style.height = Math.abs(p.by - p.ay) + 'px';
    boxA.style.left = p.ax + 'px';
    boxA.style.top = p.ay + 'px';
    boxB.style.left = p.bx + 'px';
    boxB.style.top = p.by + 'px';
    applyBoxColor();
    boxLayer.hidden = false;
    boxA.hidden = false;
    boxB.hidden = false;
    if (boxTip) boxTip.hidden = true;   // 有框了就把「点一下」的提示换成保存条
    if (boxBar) boxBar.hidden = false;
  }

  /* 点下去的地方是 A 点；B 点自动落在右下方，靠近纸边时自动翻到另一侧 */
  function createBoxAt(x, y) {
    const pageEl = pageAtPoint(x, y);
    if (!pageEl) return false;
    const pb = pageEl.getBoundingClientRect();
    if (!pb.width || !pb.height) return false;

    const u = clamp01((x - pb.left) / pb.width);
    const v = clamp01((y - pb.top) / pb.height);
    const du = 0.42;
    const dv = Math.max(44, pb.height * 0.055) / pb.height;

    let u2 = u + du;
    let v2 = v + dv;
    if (u2 > 1) u2 = clamp01(u - du);
    if (v2 > 1) v2 = clamp01(v - dv);

    boxSel = {
      pageEl,
      page: parseInt(pageEl.dataset.p, 10) || JD.reader.currentPage,
      a: { u, v },
      b: { u: u2, v: v2 },
    };
    paintBox();
    return true;
  }

  /* 存成「页内百分比矩形」，换缩放 / 换设备 / 换纸色都不会错位 */
  function boxParts() {
    if (!boxSel) return [];
    const l = Math.min(boxSel.a.u, boxSel.b.u);
    const t = Math.min(boxSel.a.v, boxSel.b.v);
    const w = Math.abs(boxSel.b.u - boxSel.a.u);
    const h = Math.abs(boxSel.b.v - boxSel.a.v);
    const pc = v => +(v * 100).toFixed(2);
    return [{
      page: boxSel.page,
      rects: [{ l: pc(l), t: pc(t), w: pc(w), h: pc(h) }],
    }];
  }

  function boxBigEnough() {
    if (!boxSel) return false;
    return Math.abs(boxSel.b.u - boxSel.a.u) > 0.012 &&
           Math.abs(boxSel.b.v - boxSel.a.v) > 0.005;
  }

  function clearBox() {
    boxSel = null;
    boxDrag = null;
    boxTap = null;
    hideBoxUI();
    boxNote = '';
    if (boxNoteText) boxNoteText.value = '';
    syncNoteBtn();
    if (boxMode && boxTip) boxTip.hidden = false;
    document.body.classList.remove('box-dragging');
  }

  function setBoxMode(on) {
    boxMode = !!on;
    document.body.classList.toggle('boxing', boxMode);
    if (boxTip) boxTip.hidden = !boxMode;
    if (btnBox) btnBox.classList.toggle('on', boxMode);
    if (boxMode) {
      hideSelPop();
      clearSelection();
      // 框是按纸面坐标存的，只在「原版版面」下有意义
      if (JD.settings.get('mode') === 'text') applyMode('page');
    } else {
      clearBox();
    }
  }

  function saveBox() {
    if (!currentBook || !boxSel) return;
    if (!boxBigEnough()) { JD.ui.toast('框太小了，拖大一点再保存', 'err', 2400); return; }
    const page = boxSel.page;
    const text = String((boxNoteText && boxNoteText.value) || boxNote || '').trim();
    JD.notes.add({
      bookId: currentBook.id,
      page,
      quote: '',
      text,
      kind: 'highlight',
      box: true,
      color: boxColor,
      hl: { mode: 'page', parts: boxParts() },
    });
    JD.reader.refreshHighlights();
    JD.reader.updateBadge();
    JD.notesPage.updateBadge();
    renderNotes();
    JD.ui.toast(text ? '画框和笔记已保存' : '画框已保存');
    setBoxMode(false);
  }

  /* ---------- 落点：轻点一下建框（三条通道互为备份） ---------- */
  let missAt = 0;

  function tapToBox(x, y) {
    if (!boxMode || boxSel) return false;
    if (!isFinite(x) || !isFinite(y) || (!x && !y)) return false;
    if (!pageAtPoint(x, y)) {
      // 有反馈总比「点了没动静」好排查
      if (Date.now() - missAt > 1400) {
        missAt = Date.now();
        JD.ui.toast('点在纸面范围内就能画框', 'ok', 1800);
      }
      return false;
    }
    if (!createBoxAt(x, y)) return false;
    try { if (navigator.vibrate) navigator.vibrate(12); } catch (err) { /* ignore */ }
    return true;
  }

  // ① click：手机浏览器最靠得住的「轻点」信号，拖动和滚动都不会触发
  viewReader.addEventListener('click', e => {
    if (!boxMode || boxSel) return;
    if (isUiHit(e.target)) return;
    tapToBox(e.clientX, e.clientY);
  }, true);

  // ② 指针事件：桌面与手写笔用，按下与抬起几乎没位移才算轻点
  viewReader.addEventListener('pointerdown', e => {
    if (!boxMode || boxSel) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (isUiHit(e.target)) return;
    boxTap = { x: e.clientX, y: e.clientY, moved: false };
  }, true);

  viewReader.addEventListener('pointermove', e => {
    if (!boxTap || boxSel) return;
    if (Math.hypot(e.clientX - boxTap.x, e.clientY - boxTap.y) > 14) boxTap.moved = true;
  }, { passive: true, capture: true });

  viewReader.addEventListener('pointerup', e => {
    const t = boxTap;
    boxTap = null;
    if (!boxMode || boxSel || !t || t.moved) return;
    if (Math.hypot(e.clientX - t.x, e.clientY - t.y) > 14) return;
    tapToBox(t.x, t.y);
  }, true);

  // iOS 手指轻微漂移时系统只发 pointercancel、不发 pointerup，交给 ① 和 ③ 兜底
  viewReader.addEventListener('pointercancel', () => { boxTap = null; }, true);

  // ③ 原生 touch：个别内置浏览器不发 click，抬手 420ms 后还没建框就自己补一个
  let touchTap = null;
  viewReader.addEventListener('touchstart', e => {
    if (!boxMode || boxSel) return;
    if (isUiHit(e.target)) return;
    const t = e.touches && e.touches[0];
    if (!t) return;
    touchTap = { x: t.clientX, y: t.clientY, moved: false };
  }, { passive: true, capture: true });

  viewReader.addEventListener('touchmove', e => {
    if (!touchTap) return;
    const t = e.touches && e.touches[0];
    if (!t) return;
    if (Math.hypot(t.clientX - touchTap.x, t.clientY - touchTap.y) > 14) touchTap.moved = true;
  }, { passive: true, capture: true });

  viewReader.addEventListener('touchend', () => {
    const t = touchTap;
    touchTap = null;
    if (!t || t.moved || !boxMode) return;
    setTimeout(() => {
      if (boxMode && !boxSel) tapToBox(t.x, t.y);
    }, 420);
  }, true);

  viewReader.addEventListener('touchcancel', () => { touchTap = null; }, true);

  /* ---------- 拖 A / B 两个红点 ---------- */
  function beginBoxDrag(which, e) {
    if (!boxSel) return;
    boxDrag = which;
    if (e.cancelable) e.preventDefault();
    e.stopPropagation();
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    document.body.classList.add('box-dragging');
  }

  function moveDragTo(x, y) {
    if (!boxSel || !boxDrag) return;
    const pb = boxSel.pageEl.getBoundingClientRect();
    if (!pb.width || !pb.height) return;
    boxSel[boxDrag] = {
      u: clamp01((x - pb.left) / pb.width),
      v: clamp01((y - pb.top) / pb.height),
    };
    paintBox();
  }

  function onBoxDrag(e) {
    if (!boxDrag || !boxSel) return;
    if (e.cancelable) e.preventDefault();
    moveDragTo(e.clientX, e.clientY);
  }

  function endBoxDrag() {
    if (!boxDrag) return;
    boxDrag = null;
    document.body.classList.remove('box-dragging');
    paintBox();
  }

  [boxA, boxB].forEach((h, i) => {
    const which = i === 0 ? 'a' : 'b';
    h.addEventListener('pointerdown', e => beginBoxDrag(which, e));
    h.addEventListener('pointermove', onBoxDrag, { passive: false });
    h.addEventListener('pointerup', endBoxDrag);
    h.addEventListener('pointercancel', endBoxDrag);
    // iOS 兜底：指针事件偶发丢失时，用原生 touch 继续拖
    h.addEventListener('touchstart', e => {
      beginBoxDrag(which, e);
      const t = e.touches && e.touches[0];
      if (t) moveDragTo(t.clientX, t.clientY);
    }, { passive: false });
    h.addEventListener('touchmove', e => {
      if (!boxDrag) return;
      const t = e.touches && e.touches[0];
      if (!t) return;
      if (e.cancelable) e.preventDefault();
      moveDragTo(t.clientX, t.clientY);
    }, { passive: false });
    h.addEventListener('touchend', endBoxDrag);
    h.addEventListener('touchcancel', endBoxDrag);
  });

  /* 滚动 / 转屏 / 捏合缩放时，框跟着纸面走 */
  viewReader.addEventListener('scroll', () => { if (boxSel) paintBox(); }, true);
  window.addEventListener('resize', () => { if (boxSel) paintBox(); });
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', () => { if (boxSel) paintBox(); });
    window.visualViewport.addEventListener('scroll', () => { if (boxSel) paintBox(); });
  }

  if (btnBox) {
    btnBox.addEventListener('click', e => {
      e.stopPropagation();
      setBoxMode(!boxMode);
    });
  }
  const btnBoxSave = document.getElementById('boxSave');
  if (btnBoxSave) btnBoxSave.addEventListener('click', saveBox);
  const btnBoxCancel = document.getElementById('boxCancel');
  if (btnBoxCancel) btnBoxCancel.addEventListener('click', () => setBoxMode(false));
  const hlTipCancel = document.getElementById('hlTipCancel');
  if (hlTipCancel) hlTipCancel.addEventListener('click', () => setBoxMode(false));

  /* 颜色 / 笔记 / 保存 这一排 */
  if (boxColors) {
    boxColors.querySelectorAll('button[data-color]').forEach(b => {
      b.addEventListener('click', e => { e.stopPropagation(); setBoxColor(b.dataset.color); });
    });
  }
  if (boxNoteBtn) {
    boxNoteBtn.addEventListener('click', e => { e.stopPropagation(); toggleBoxNote(); });
  }
  if (boxNoteText) {
    boxNoteText.addEventListener('input', () => { boxNote = boxNoteText.value; syncNoteBtn(); });
    boxNoteText.addEventListener('keydown', e => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); toggleBoxNote(false); }
      else if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); saveBox(); }
    });
  }
  const boxNoteDone = document.getElementById('boxNoteDone');
  if (boxNoteDone) boxNoteDone.addEventListener('click', () => toggleBoxNote(false));
  applyBoxColor();

  /* 点到别处就收起文字浮标 */
  document.addEventListener('pointerdown', e => {
    if (e.target.closest && e.target.closest('.box-handle, .box-bar, .box-note-panel')) return;
    if (!selPop.hidden && !selPop.contains(e.target)) hideSelPop();
  });

  /* ================= 笔记编辑弹窗 ================= */
  const composerTitle = $('#composerTitle');

  function openComposer(page, quote, note) {
    if (!currentBook) return;
    const editing = !!(note && note.id);
    composerQuote.textContent = quote || '';
    composerText.value = editing ? (note.text || '') : '';
    composerPage.textContent = editing ? `第 ${note.page} 页的笔记` : `记录在第 ${page} 页`;
    composer.dataset.page = String((editing ? note.page : page) || JD.reader.currentPage);
    composer.dataset.quote = quote || '';
    composer.dataset.note = editing ? note.id : '';
    if (composerTitle) composerTitle.textContent = editing ? '编辑笔记' : '新增笔记';
    JD.ui.openModal(composer);
    setTimeout(() => composerText.focus(), 120);
  }

  function saveComposer() {
    const page = parseInt(composer.dataset.page, 10) || JD.reader.currentPage;
    const quote = composer.dataset.quote || '';
    const editId = composer.dataset.note || '';
    const text = composerText.value.trim();

    if (editId) {
      JD.notes.update(editId, { text });
      JD.ui.closeModal(composer);
      JD.reader.refreshHighlights();   // 有没有笔记决定框上那颗小圆点
      renderNotes();
      JD.notesPage.updateBadge();
      JD.ui.toast(text ? '笔记已更新' : '笔记已清空');
      return;
    }

    if (!text && !quote) { JD.ui.toast('写点什么再保存吧', 'err'); return; }
    JD.notes.add({ bookId: currentBook.id, page, quote, text });
    JD.ui.closeModal(composer);
    JD.reader.updateBadge();
    JD.notesPage.updateBadge();
    renderNotes();
    JD.ui.toast('笔记已保存');
  }

  $('#composerSave').addEventListener('click', saveComposer);
  composerText.addEventListener('keydown', e => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); saveComposer(); }
  });
  $('#btnAddNoteHere').addEventListener('click', () => {
    openComposer(JD.reader.currentPage, '');
  });
  $('#btnExportNotes').addEventListener('click', exportNotes);

  /* 点画框右上角那颗小圆点 → 编辑它附带的笔记 */
  document.addEventListener('click', e => {
    const mark = e.target.closest && e.target.closest('.hl-mark');
    if (!mark || boxMode) return;
    const note = JD.notes.all().find(n => n.id === mark.dataset.note);
    if (!note || !currentBook || note.bookId !== currentBook.id) return;
    e.preventDefault();
    e.stopPropagation();
    openComposer(note.page, note.quote || '', note);
  });

  /* ================= 键盘快捷键 ================= */
  document.addEventListener('keydown', e => {
    if (viewReader.hidden) return;
    const tag = (e.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea') return;
    if (boxMode || boxSel) {
      if (e.key === 'Escape') { e.preventDefault(); setBoxMode(false); return; }
      if (e.key === 'Enter' && boxSel) { e.preventDefault(); saveBox(); return; }
    }
    if (JD.ui.anyModalOpen || JD.ui.anySheetOpen) {
      if (e.key === 'Escape') { JD.ui.closeAllModals(); JD.ui.closeSheet(); }
      return;
    }
    if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') {
      if (e.key === ' ') e.preventDefault();
      JD.reader.go(1);
    } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
      JD.reader.go(-1);
    } else if (e.key === '+' || e.key === '=') {
      JD.settings.set({ zoom: clamp(JD.settings.get('zoom') + 10, 60, 300) });
      syncSettingsUI();
      JD.reader.applySettings({ relayout: true });
    } else if (e.key === '-') {
      JD.settings.set({ zoom: clamp(JD.settings.get('zoom') - 10, 60, 300) });
      syncSettingsUI();
      JD.reader.applySettings({ relayout: true });
    } else if (e.key === 'Escape') {
      backToShelf();
    }
  });

  /* ================= 启动 ================= */
  async function boot() {
    /* 最先做的一件事：并行把阅读引擎 + worker 取下来（约 0.4MB，CDN 上不到 1 秒）。
       用户还在看书架，引擎就已经装好，点开书不用再等。 */
    if (JD.warmPdf) JD.warmPdf();

    JD.shelf.init();
    JD.notesPage.init();
    await JD.shelf.refresh();
    await JD.shelf.updateStorage();
    bindSettings();
    route();

    if (!('ontouchstart' in window)) {
      document.body.classList.add('has-hover');
    }
  }

  window.JD.app = { openBook, backToShelf, showShelf, openSettings, openNotes, goTab };
  let booted = false;
  function safeBoot() {
    if (booted) return;
    booted = true;
    boot();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', safeBoot);
  else safeBoot();
})();
