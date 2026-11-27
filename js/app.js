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

  let currentBook = null;
  let pendingSel = null;
  let openingId = null;   // 正在打开的书籍，避免 hashchange 重复加载
  let lastTab = 'home';   // 从哪个分页进的阅读器，返回时回到那里
  let hlGuardUntil = 0;   // 刚用双击/长按建好选区时，短暂忽略系统原生选区

  /* ================= 分页切换 ================= */
  function applyTab(tab) {
    if (tab !== 'home' && tab !== 'shelf' && tab !== 'notes') tab = 'home';
    lastTab = tab;
    tabHome.hidden = tab !== 'home';
    tabShelf.hidden = tab !== 'shelf';
    tabNotes.hidden = tab !== 'notes';
    tabbar.querySelectorAll('button[data-tab]').forEach(b => {
      const on = b.dataset.tab === tab;
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    window.scrollTo(0, 0);
    if (tab === 'home') JD.shelf.renderHome();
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
      setPickMode(false);
      JD.reader.destroy();
      viewReader.hidden = true;
      viewShelf.hidden = false;
      document.body.classList.remove('is-locked', 'reading-open');
      currentBook = null;
      hideSelPop();
      JD.ui.closeSheet();
      JD.ui.closeAllModals();
      window.scrollTo(0, 0);
      JD.shelf.refresh();
      JD.shelf.updateStorage();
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
          <div>还没有笔记或高亮。<br>选中正文里的文字，可以「高亮」「复制」，也可以「记一条」摘录下来。</div>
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
          ${n.kind === 'highlight' ? `<span class="note-kind">${n.quote ? '高亮' : '区域'}</span>` : ''}
          <span>${esc(JD.util.fmtDate(n.createdAt))}</span>
        </div>
        ${n.quote ? `<blockquote class="note-quote">${esc(n.quote)}</blockquote>` : ''}
        ${!n.quote && n.kind === 'highlight' ? '<p class="note-text note-region">纸面上框选的一块区域</p>' : ''}
        ${n.text ? `<p class="note-text">${esc(n.text)}</p>` : ''}
        <div class="note-tools">
          <button data-jump>跳到这一页</button>
          <button data-del>删除</button>
        </div>`;
      el.querySelector('[data-jump]').addEventListener('click', () => {
        JD.reader.scrollToPage(n.page, true);
        if (window.innerWidth < 900) JD.ui.closeSheet();
      });
      el.querySelector('[data-del]').addEventListener('click', async () => {
        const yes = await JD.ui.confirm(
          n.kind === 'highlight' ? '删除这条高亮？' : '删除这条笔记？删除后无法恢复。',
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

  /* ================= 选中文字 → 高亮 / 复制 / 记笔记 ================= */
  function hideSelPop() {
    selPop.hidden = true;
    pendingSel = null;
    endHlSelect();
  }

  function nodeEl(node) {
    return node && (node.nodeType === 1 ? node : node.parentElement);
  }

  // 选区端点在某个段落里的字符偏移（用 Range 量，跨 <mark> 也准）
  function offsetIn(root, node, offset) {
    try {
      const r = document.createRange();
      r.selectNodeContents(root);
      r.setEnd(node, offset);
      return r.toString().length;
    } catch (e) { return 0; }
  }

  /* 原版版面：把选区的每一行方块换算成「页内百分比」，存起来后
     缩放 / 重新渲染 / 换纸张都不会错位 */
  function pageParts(range) {
    const pageEls = Array.from(document.querySelectorAll('#pages > .page'));
    if (!pageEls.length) return [];
    const rects = Array.from(range.getClientRects()).filter(r => r.width > 0.5 && r.height > 0.5);
    const map = new Map();
    rects.forEach(r => {
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      let hit = null;
      for (const el of pageEls) {
        const b = el.getBoundingClientRect();
        if (cx >= b.left - 1 && cx <= b.right + 1 && cy >= b.top - 1 && cy <= b.bottom + 1) { hit = el; break; }
      }
      if (!hit) return;
      const b = hit.getBoundingClientRect();
      if (!b.width || !b.height) return;

      // 选区的行盒按字体自带行高算，通常比文字本身高一截。
      // 取这一行正文的字号当色块高度，并垂直居中，高亮才不会糊成一大条。
      let fs = 0;
      const spans = hit.querySelectorAll('.textLayer span');
      for (const s of spans) {
        const sb = s.getBoundingClientRect();
        if (cx >= sb.left && cx <= sb.right && cy >= sb.top && cy <= sb.bottom) {
          fs = parseFloat(s.style.fontSize) || 0;
          break;
        }
      }
      if (!fs || fs > r.height) {
        for (const s of spans) {
          const sb = s.getBoundingClientRect();
          if (sb.right < r.left - 1 || sb.left > r.right + 1) continue;
          if (sb.bottom < r.top || sb.top > r.bottom) continue;
          const v = parseFloat(s.style.fontSize) || 0;
          if (v > fs) fs = v;
        }
      }
      const bandH = fs > 0 && fs <= r.height ? fs : r.height / 1.42;
      const bandTop = cy - bandH / 2;

      const page = parseInt(hit.dataset.p, 10);
      if (!map.has(page)) map.set(page, []);
      map.get(page).push({
        l: +(((r.left - b.left) / b.width) * 100).toFixed(2),
        t: +(((bandTop - b.top) / b.height) * 100).toFixed(2),
        w: +((r.width / b.width) * 100).toFixed(2),
        h: +((bandH / b.height) * 100).toFixed(2),
      });
    });
    return Array.from(map, ([page, r]) => ({ page, rects: r }));
  }

  /* 文字重排：记录「第几段 + 段内起止偏移」，字号行距改了也能重新套上 */
  function textParts(range) {
    const ps = Array.from(document.querySelectorAll('#reflow p'));
    const a = nodeEl(range.startContainer);
    const b = nodeEl(range.endContainer);
    const startP = a && a.closest('#reflow p');
    const endP = b && b.closest('#reflow p');
    if (!startP || !endP) return [];
    const i0 = ps.indexOf(startP);
    const i1 = ps.indexOf(endP);
    if (i0 < 0 || i1 < 0 || i1 < i0) return [];

    const out = [];
    for (let i = i0; i <= i1; i++) {
      const p = ps[i];
      const sec = p.closest('.reflow-page');
      if (!sec) continue;
      const page = parseInt(sec.dataset.page, 10);
      const total = p.textContent.length;
      const s = i === i0 ? offsetIn(p, range.startContainer, range.startOffset) : 0;
      const e = i === i1 ? offsetIn(p, range.endContainer, range.endOffset) : total;
      if (e <= s) continue;
      const idx = Array.from(sec.children).filter(el => el.tagName === 'P').indexOf(p);
      if (idx < 0) continue;
      const item = { p: idx, s, e };
      const same = out.find(x => x.page === page);
      if (same) same.ranges.push(item);
      else out.push({ page, ranges: [item] });
    }
    return out;
  }

  /* 从一个 Range 里提炼出「文字 / 起始页 / 存盘用的方块」 */
  function infoFromRange(range, minLen) {
    if (!range) return null;
    const text = range.toString().replace(/\s+/g, ' ').trim();
    if (text.length < (minLen || 1)) return null;
    const el = nodeEl(range.startContainer);
    if (!el || !viewReader.contains(el)) return null;
    const rect = range.getBoundingClientRect();
    if (!rect || (!rect.width && !rect.height)) return null;

    const inReflow = !!el.closest('#reflow');
    const parts = inReflow ? textParts(range) : pageParts(range);
    let page = parts.length ? parts[0].page : 0;
    if (!page) {
      const box = el.closest('[data-page]') || el.closest('[data-p]');
      page = box ? parseInt(box.dataset.page || box.dataset.p, 10) : 0;
    }
    return {
      text: text.slice(0, 500),
      page: page || JD.reader.currentPage,
      mode: inReflow ? 'text' : 'page',
      parts,
      rect,
    };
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
    if (viewReader.hidden) return;
    if (Date.now() < hlGuardUntil) return;   // 自己刚建好的选区，别被系统选字覆盖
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

  function addHighlight(info) {
    if (!currentBook) return;
    if (!info.parts.length) {
      JD.ui.toast('这块区域没法保存，换个位置再试', 'err', 3000);
      return;
    }
    // 只有文字高亮按内容查重；纸面框选没有文字，按位置存就行
    const dup = info.text && JD.notes.all().some(n =>
      n.kind === 'highlight' && n.bookId === currentBook.id &&
      n.page === info.page && n.quote === info.text);
    if (dup) { JD.ui.toast('这段文字已经高亮过了'); return; }

    JD.notes.add({
      bookId: currentBook.id,
      page: info.page,
      quote: info.text,
      text: '',
      kind: 'highlight',
      hl: { mode: info.mode, parts: info.parts },
    });
    JD.reader.refreshHighlights();
    JD.reader.updateBadge();
    JD.notesPage.updateBadge();
    renderNotes();
    JD.ui.toast('已高亮');
  }

  $('#selHlBtn').addEventListener('click', () => {
    if (!pendingSel) return;
    const info = pendingSel;
    addHighlight(info);
    hideSelPop();
    clearSelection();
  });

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

  /* ============ 双击开始高亮：拖动首尾圆点调整范围 ============ */
  const hlPreview = document.createElement('div');
  hlPreview.className = 'hl-sel-layer';
  hlPreview.hidden = true;
  document.body.appendChild(hlPreview);

  const hStart = document.createElement('div');
  hStart.className = 'hl-handle hl-h-start';
  hStart.hidden = true;
  const hEnd = document.createElement('div');
  hEnd.className = 'hl-handle hl-h-end';
  hEnd.hidden = true;
  document.body.appendChild(hStart);
  document.body.appendChild(hEnd);

  let hlRange = null;
  let hlFrom = null;
  let hlTo = null;
  let hlDrag = null;
  let boxSel = null;       // 自由框选（扫描版 PDF 没有文字层，直接在纸面上画框）
  let boxDrag = null;

  /* ===== 自由框选：扫描页没有文字可定位，就按纸面坐标圈一块 ===== */
  function pageAtPoint(x, y) {
    const els = document.querySelectorAll('#pages > .page');
    for (const el of els) {
      const b = el.getBoundingClientRect();
      if (x >= b.left && x <= b.right && y >= b.top && y <= b.bottom) return el;
    }
    return null;
  }

  function clampToPage(pageEl, x, y) {
    const b = pageEl.getBoundingClientRect();
    return {
      x: Math.max(b.left, Math.min(b.right, x)),
      y: Math.max(b.top, Math.min(b.bottom, y)),
    };
  }

  /* 框 → 页内百分比矩形（和文字高亮同一套存法，缩放/换纸色都不会错位） */
  function boxParts() {
    if (!boxSel || !boxSel.pageEl) return [];
    const pb = boxSel.pageEl.getBoundingClientRect();
    if (!pb.width || !pb.height) return [];
    let x1 = Math.min(boxSel.l, boxSel.r) - pb.left;
    let x2 = Math.max(boxSel.l, boxSel.r) - pb.left;
    let y1 = Math.min(boxSel.t, boxSel.b) - pb.top;
    let y2 = Math.max(boxSel.t, boxSel.b) - pb.top;
    x1 = Math.max(0, Math.min(pb.width, x1));
    x2 = Math.max(0, Math.min(pb.width, x2));
    y1 = Math.max(0, Math.min(pb.height, y1));
    y2 = Math.max(0, Math.min(pb.height, y2));
    const pc = v => +(v * 100).toFixed(2);
    return [{
      page: boxSel.page,
      rects: [{
        l: pc(x1 / pb.width),
        t: pc(y1 / pb.height),
        w: pc((x2 - x1) / pb.width),
        h: pc((y2 - y1) / pb.height),
      }],
    }];
  }

  /* 框选太小的当误触 */
  function boxValid() {
    if (!boxSel) return false;
    const pb = boxSel.pageEl.getBoundingClientRect();
    return Math.abs(boxSel.r - boxSel.l) > pb.width * 0.012 &&
           Math.abs(boxSel.b - boxSel.t) > pb.height * 0.004;
  }

  function boxPendingSel() {
    if (!boxValid()) return null;
    const parts = boxParts();
    const r = parts[0].rects[0];
    if (!(r.w > 0) || !(r.h > 0)) return null;
    const pb = boxSel.pageEl.getBoundingClientRect();
    const rect = {
      left: pb.left + pb.width * r.l / 100,
      top: pb.top + pb.height * r.t / 100,
      width: pb.width * r.w / 100,
      height: pb.height * r.h / 100,
    };
    return { text: '', page: boxSel.page, mode: 'page', parts, rect, box: true };
  }

  /* 双击/长按落在没有文字的纸上：给一个默认大小的框，之后拖圆点调范围 */
  function startBoxAt(x, y) {
    const pageEl = pageAtPoint(x, y);
    if (!pageEl) return false;
    const pb = pageEl.getBoundingClientRect();
    const p = clampToPage(pageEl, x, y);
    const halfW = pb.width * 0.26;
    const halfH = Math.max(12, pb.height * 0.022);
    hideSelPop();
    clearSelection();
    boxSel = {
      pageEl,
      page: parseInt(pageEl.dataset.p, 10),
      l: Math.max(pb.left, p.x - halfW),
      r: Math.min(pb.right, p.x + halfW),
      t: Math.max(pb.top, p.y - halfH),
      b: Math.min(pb.bottom, p.y + halfH),
    };
    paintSelection();
    placeHandles();
    pendingSel = boxPendingSel();
    if (pendingSel) positionSelPop(pendingSel.rect);
    return true;
  }

  /* ===== 屏幕坐标 → 字符位置 =====
     桌面 Chrome 用 caretRangeFromPoint 一次就能定位；iOS Safari 在 PDF 文字层上
     经常返回的是元素节点（不是文字节点），或者干脆返回 null，所以这里必须有一套
     不依赖原生 API 的兜底：拿元素几何位置 + Range 逐字测量，自己算出落点。 */

  function nativeCaret(x, y) {
    try {
      if (document.caretRangeFromPoint) {
        const r = document.caretRangeFromPoint(x, y);
        if (r && r.startContainer && r.startContainer.nodeType === 3 &&
            r.startContainer.parentElement && viewReader.contains(r.startContainer.parentElement)) {
          return { n: r.startContainer, o: Math.min(r.startOffset, r.startContainer.length) };
        }
      }
      if (document.caretPositionFromPoint) {
        const p = document.caretPositionFromPoint(x, y);
        if (p && p.offsetNode && p.offsetNode.nodeType === 3 &&
            p.offsetNode.parentElement && viewReader.contains(p.offsetNode.parentElement)) {
          return { n: p.offsetNode, o: Math.min(p.offset, p.offsetNode.length) };
        }
      }
    } catch (e) { /* 忽略，走几何兜底 */ }
    return null;
  }

  /* 文本节点里离 (x,y) 最近的那个字的下标 */
  function charAtInNode(tn, x, y) {
    const len = tn.length;
    if (!len) return 0;
    const r = document.createRange();
    let best = 0;
    let bestScore = Infinity;
    const test = i => {
      r.setStart(tn, i);
      r.setEnd(tn, i + 1);
      const b = r.getBoundingClientRect();
      if (!b.width && !b.height) return;      // 空白、换行没有盒子
      const dy = y < b.top ? b.top - y : (y > b.bottom ? y - b.bottom : 0);
      const dx = x < b.left ? b.left - x : (x > b.right ? x - b.right : 0);
      const s = dy * 6 + dx;
      if (s < bestScore) { bestScore = s; best = i; }
    };
    if (len <= 320) {
      for (let i = 0; i < len; i++) test(i);
    } else {
      // 长段落先按整体宽度估算，再在附近细扫，避免逐字测量的开销
      r.setStart(tn, 0);
      r.setEnd(tn, len);
      const all = r.getBoundingClientRect();
      let est = all.width ? Math.round(((x - all.left) / all.width) * len) : 0;
      est = Math.max(0, Math.min(len - 1, est));
      const from = Math.max(0, est - 90);
      const to = Math.min(len, est + 90);
      for (let i = from; i < to; i++) test(i);
      if (bestScore === Infinity) for (let i = 0; i < len; i += 3) test(i);
    }
    return best;
  }

  /* 几何兜底：先找离落点最近的文字行，再在这一行里找字 */
  function geoCaret(x, y) {
    const rows = [];
    const reflow = document.getElementById('reflow');
    if (reflow && !reflow.hidden) {
      reflow.querySelectorAll('p').forEach(p => {
        const pb = p.getBoundingClientRect();
        if (pb.bottom < -40 || pb.top > window.innerHeight + 40) return;
        p.childNodes.forEach(nd => {
          if (nd.nodeType !== 3 || !nd.nodeValue || !nd.nodeValue.trim()) return;
          rows.push({ node: nd });
        });
      });
    } else {
      document.querySelectorAll('#pages .page').forEach(pg => {
        const pb = pg.getBoundingClientRect();
        if (pb.bottom < -40 || pb.top > window.innerHeight + 40) return;
        pg.querySelectorAll('.textLayer span').forEach(s => {
          const b = s.getBoundingClientRect();
          if (b.width < 1 || b.height < 1) return;
          // 用 span 里最长的那段文字作为定位对象
          let pick = null;
          s.childNodes.forEach(nd => {
            if (nd.nodeType === 3 && nd.nodeValue && nd.nodeValue.trim()) {
              if (!pick || nd.nodeValue.length > pick.nodeValue.length) pick = nd;
            }
          });
          if (pick) rows.push({ node: pick, top: b.top, bottom: b.bottom, left: b.left, right: b.right });
        });
      });
    }
    if (!rows.length) return null;

    let best = null;
    let bestScore = Infinity;
    for (const row of rows) {
      let b = row;
      if (row.top == null) {
        b = { top: 0, bottom: 0, left: 0, right: 0 };
        const rb = row.node.parentElement && row.node.parentElement.getBoundingClientRect();
        if (!rb) continue;
        b = { top: rb.top, bottom: rb.bottom, left: rb.left, right: rb.right };
      }
      const dy = y < b.top ? b.top - y : (y > b.bottom ? y - b.bottom : 0);
      const dx = x < b.left ? b.left - x : (x > b.right ? x - b.right : 0);
      const s = dy * 6 + dx;
      if (s < bestScore) { bestScore = s; best = row; }
    }
    if (!best) return null;
    // 距离太远说明点到空白处了，不要瞎选
    if (bestScore > 120) return null;
    return { n: best.node, o: charAtInNode(best.node, x, y) };
  }

  function caretFromPoint(x, y) {
    if (x < 0 || y < 0 || x > window.innerWidth || y > window.innerHeight) return null;
    return nativeCaret(x, y) || geoCaret(x, y);
  }

  /* a 在 b 前面返回负数 */
  function cmpPoints(a, b) {
    if (a.n === b.n) return a.o - b.o;
    try {
      const r = document.createRange();
      r.setStart(a.n, a.o);
      r.collapse(true);
      return r.comparePoint(b.n, b.o);
    } catch (e) { return 0; }
  }

  function selRects(range) {
    return Array.from(range.getClientRects()).filter(r => r.width > 1 && r.height > 1);
  }

  /* 选区行盒比文字高，按这一行字号取色带，和存下来画的高度保持一致 */
  function bandOf(r) {
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    let fs = 0;
    if (document.elementsFromPoint) {
      for (const el of document.elementsFromPoint(cx, cy)) {
        if (el.tagName === 'SPAN' && el.closest('.textLayer')) {
          const v = parseFloat(el.style.fontSize) || 0;
          if (v && v <= r.height) { fs = v; break; }
        }
      }
    }
    const h = fs ? Math.min(r.height, fs) : r.height / 1.42;
    return { left: r.left, top: cy - h / 2, width: r.width, height: h };
  }

  function paintSelection() {
    if (!hlRange && !boxSel) return;
    hlPreview.innerHTML = '';
    if (boxSel) {
      const d = document.createElement('div');
      d.className = 'hl-sel-rect';
      d.style.left = Math.min(boxSel.l, boxSel.r) + 'px';
      d.style.top = Math.min(boxSel.t, boxSel.b) + 'px';
      d.style.width = Math.abs(boxSel.r - boxSel.l) + 'px';
      d.style.height = Math.abs(boxSel.b - boxSel.t) + 'px';
      hlPreview.appendChild(d);
    } else {
      selRects(hlRange).forEach(r => {
        const b = bandOf(r);
        const d = document.createElement('div');
        d.className = 'hl-sel-rect';
        d.style.left = b.left + 'px';
        d.style.top = b.top + 'px';
        d.style.width = b.width + 'px';
        d.style.height = b.height + 'px';
        hlPreview.appendChild(d);
      });
    }
    hlPreview.hidden = false;
  }

  function placeHandles() {
    if (boxSel) {
      const x1 = Math.min(boxSel.l, boxSel.r);
      const y1 = Math.min(boxSel.t, boxSel.b);
      const x2 = Math.max(boxSel.l, boxSel.r);
      const y2 = Math.max(boxSel.t, boxSel.b);
      hStart.hidden = false;
      hEnd.hidden = false;
      hStart.style.left = x1 + 'px';
      hStart.style.top = (y1 - 11) + 'px';
      hEnd.style.left = x2 + 'px';
      hEnd.style.top = (y2 - 11) + 'px';
      return;
    }
    if (!hlRange) { hStart.hidden = true; hEnd.hidden = true; return; }
    const rs = selRects(hlRange);
    if (!rs.length) { hStart.hidden = true; hEnd.hidden = true; return; }
    const first = rs[0];
    const last = rs[rs.length - 1];
    hStart.hidden = false;
    hEnd.hidden = false;
    hStart.style.left = first.left + 'px';
    hStart.style.top = (first.bottom - 3) + 'px';
    hEnd.style.left = last.right + 'px';
    hEnd.style.top = (last.bottom - 3) + 'px';
  }

  function buildRange() {
    const r = document.createRange();
    r.setStart(hlFrom.n, hlFrom.o);
    r.setEnd(hlTo.n, hlTo.o);
    hlRange = r;
  }

  function syncPendingSel() {
    const info = hlRange ? infoFromRange(hlRange, 1) : null;
    pendingSel = info;
    return info;
  }

  function endHlSelect() {
    hlRange = null; hlFrom = null; hlTo = null; hlDrag = null;
    boxSel = null; boxDrag = null;
    hlPreview.hidden = true;
    hlPreview.innerHTML = '';
    hStart.hidden = true;
    hEnd.hidden = true;
    document.body.classList.remove('hl-dragging');
  }

  function hintHl() {
    if (JD.settings.get('hlHint')) return;
    JD.settings.set({ hlHint: true });
    JD.ui.toast('双击选字后，拖动两端圆点可以调整范围');
  }

  function startHlAt(x, y) {
    const caret = caretFromPoint(x, y);
    if (!caret) {
      // 扫描版 / 图片页没有文字层，直接在纸面上框一块
      if (startBoxAt(x, y)) {
        if (!JD.settings.get('hlBoxHint')) {
          JD.settings.set({ hlBoxHint: true });
          JD.ui.toast('这一页没有文字层，已框住一小块，拖两个圆点调整', 'ok', 3000);
        }
      } else {
        JD.ui.toast('这里没有可高亮的内容', 'err', 2000);
      }
      return;
    }
    const el = nodeEl(caret.n);
    if (!el || !viewReader.contains(el)) return;
    if (el.closest('#tabbar, .sel-pop, .hl-handle, .reader-bar')) return;

    const node = caret.n;
    if (!node || node.nodeType !== 3) return;
    const txt = node.nodeValue || '';
    if (!txt.length) return;

    let a = Math.max(0, Math.min(caret.o, txt.length - 1));
    let b = a + 1;
    if (a >= txt.length) { a = txt.length - 1; b = txt.length; }
    if (a < 0) return;

    // 落点常常正好压在空格或标点上，往后（必要时往前）扩到有真字为止
    const blank = s => !s.replace(/\s+/g, '');
    let guard = 0;
    while (blank(txt.slice(a, b)) && guard++ < 64) {
      if (b < txt.length) b++;
      else if (a > 0) a--;
      else break;
    }
    // 落在英文单词里就整词选中，中文按字
    const ch = txt[a] || '';
    if (/[A-Za-z0-9]/.test(ch)) {
      while (a > 0 && /[A-Za-z0-9'’-]/.test(txt[a - 1])) a--;
      while (b < txt.length && /[A-Za-z0-9'’-]/.test(txt[b])) b++;
    }

    hideSelPop();     // 先清掉原生浮标（内部会 teardown 旧选区）
    clearSelection();

    hlFrom = { n: node, o: a };
    hlTo = { n: node, o: Math.min(b, txt.length) };
    buildRange();
    paintSelection();
    placeHandles();
    const info = syncPendingSel();
    if (info) positionSelPop(info.rect);
    hintHl();
  }

  function beginDrag(which, e) {
    if (boxSel) boxDrag = which;
    else if (hlRange) hlDrag = which;
    else return;
    e.preventDefault();
    e.stopPropagation();
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    document.body.classList.add('hl-dragging');
  }

  function onDragMove(e) {
    if (boxSel && boxDrag) {
      e.preventDefault();
      const p = clampToPage(boxSel.pageEl, e.clientX, e.clientY);
      if (boxDrag === 'start') { boxSel.l = p.x; boxSel.t = p.y; }
      else { boxSel.r = p.x; boxSel.b = p.y; }
      paintSelection();
      placeHandles();
      pendingSel = boxPendingSel();
      return;
    }
    if (!hlDrag) return;
    e.preventDefault();
    const caret = caretFromPoint(e.clientX, e.clientY - 16);   // 圆点在文字下方，往上探一行
    if (!caret) return;
    const el = nodeEl(caret.n);
    if (!el || !viewReader.contains(el)) return;
    const pt = { n: caret.n, o: caret.o };

    if (hlDrag === 'start') {
      if (cmpPoints(pt, hlTo) > 0) { hlFrom = hlTo; hlTo = pt; hlDrag = 'end'; }
      else hlFrom = pt;
    } else {
      if (cmpPoints(pt, hlFrom) < 0) { hlTo = hlFrom; hlFrom = pt; hlDrag = 'start'; }
      else hlTo = pt;
    }
    buildRange();
    paintSelection();
    placeHandles();
    syncPendingSel();
  }

  function endDrag() {
    if (boxSel && boxDrag) {
      boxDrag = null;
      document.body.classList.remove('hl-dragging');
      const info = boxPendingSel();
      pendingSel = info;
      if (info) positionSelPop(info.rect);
      else selPop.hidden = true;   // 框太小只收浮标，圆点留着继续拖
      return;
    }
    if (!hlDrag) return;
    hlDrag = null;
    document.body.classList.remove('hl-dragging');
    const info = syncPendingSel();
    if (info) positionSelPop(info.rect);
    else selPop.hidden = true;   // 拖成零宽时只收起浮标，圆点留着继续拖
  }

  [hStart, hEnd].forEach(h => {
    h.addEventListener('pointerdown', e => beginDrag(h === hStart ? 'start' : 'end', e));
    h.addEventListener('pointermove', onDragMove, { passive: false });
    h.addEventListener('pointerup', endDrag);
    h.addEventListener('pointercancel', endDrag);
  });

  /* 触屏手势：双击 / 长按 / 顶栏「高亮」按钮开的点选模式
     —— iOS 的 Safari 双击会先被系统当成缩放，所以准备了三套入口，
        任何一套能用也不会卡住用户 */
  const DBL_MS = 430;      // 两次轻点的最长间隔（iOS 比桌面慢一点）
  const DBL_PX = 46;       // 两次落点允许的偏移
  const TAP_MOVE = 14;     // 超过这个位移就算滚动，不是轻点
  const LONG_MS = 500;     // 按住多久开始选字

  let lastTap = null;
  let tapFrom = null;
  let longTimer = 0;
  let hlPick = false;      // 点选模式
  let boxFrom = null;      // 点选模式下按住拖动的起点

  function setPickMode(on) {
    hlPick = !!on;
    document.body.classList.toggle('hl-picking', hlPick);
    const tip = document.getElementById('hlTip');
    if (tip) tip.hidden = !hlPick;
  }

  function resetTap() {
    lastTap = null;
    tapFrom = null;
  }

  function stopLong() {
    if (longTimer) { clearTimeout(longTimer); longTimer = 0; }
  }

  function fireHl(x, y) {
    hlGuardUntil = Date.now() + 800;
    startHlAt(x, y);
    setPickMode(false);
  }

  viewReader.addEventListener('touchstart', e => {
    if (e.touches.length !== 1) { resetTap(); stopLong(); boxFrom = null; return; }
    const t = e.touches[0];
    tapFrom = { x: t.clientX, y: t.clientY, long: false };
    if (hlPick) {
      const pg = pageAtPoint(t.clientX, t.clientY);
      boxFrom = pg ? { x: t.clientX, y: t.clientY, pageEl: pg } : null;
    } else {
      boxFrom = null;
    }
    stopLong();
    longTimer = setTimeout(() => {
      longTimer = 0;
      if (!tapFrom || tapFrom.long) return;
      tapFrom.long = true;
      if (hlPick) return;                  // 点选模式下长按留给拖框
      if (hlRange || boxSel) return;       // 已经有选区，别重复建
      fireHl(tapFrom.x, tapFrom.y);
    }, LONG_MS);
  }, { passive: true });

  viewReader.addEventListener('touchmove', e => {
    const t = e.touches[0];
    if (!t) return;

    /* 点选模式下按住拖动：在纸面上画框（扫描版 PDF 主要靠这个） */
    if (hlPick && boxFrom) {
      if (!boxSel && Math.hypot(t.clientX - boxFrom.x, t.clientY - boxFrom.y) > 12) {
        boxSel = {
          pageEl: boxFrom.pageEl,
          page: parseInt(boxFrom.pageEl.dataset.p, 10),
          l: boxFrom.x, t: boxFrom.y, r: boxFrom.x, b: boxFrom.y,
        };
        document.body.classList.add('hl-dragging');
        stopLong();
        tapFrom = null;                    // 这一下已经变成拖框了，不算轻点
        lastTap = null;
      }
      if (boxSel) {
        e.preventDefault();                // 画框时别让页面跟着滚
        const p = clampToPage(boxSel.pageEl, t.clientX, t.clientY);
        boxSel.r = p.x;
        boxSel.b = p.y;
        paintSelection();
        placeHandles();
        pendingSel = boxPendingSel();
      }
      return;
    }

    if (!tapFrom) return;
    if (Math.hypot(t.clientX - tapFrom.x, t.clientY - tapFrom.y) > TAP_MOVE) {
      stopLong();
      resetTap();
    }
  }, { passive: false });

  viewReader.addEventListener('touchend', e => {
    if (e.touches.length) return;
    const t = e.changedTouches[0];
    const from = tapFrom;
    stopLong();
    tapFrom = null;

    /* 刚在纸面上画完一个框 */
    if (boxSel) {
      if (t) e.preventDefault();
      boxFrom = null;
      document.body.classList.remove('hl-dragging');
      const info = boxPendingSel();
      pendingSel = info;
      if (info) {
        positionSelPop(info.rect);
        setPickMode(false);          // 框画好了，回到普通阅读，方便拖圆点
      } else {
        selPop.hidden = true;        // 框太小，圆点留着继续拖
      }
      return;
    }
    boxFrom = null;

    if (!t || !from) return;
    if (from.long) { lastTap = null; return; }
    if (Math.hypot(t.clientX - from.x, t.clientY - from.y) > TAP_MOVE) return;

    if (hlPick) {                          // 点选模式：一次轻点就选字
      e.preventDefault();
      fireHl(t.clientX, t.clientY);
      return;
    }

    const now = Date.now();
    const isDouble = lastTap && now - lastTap.t < DBL_MS &&
      Math.hypot(t.clientX - lastTap.x, t.clientY - lastTap.y) < DBL_PX;
    if (isDouble) {
      lastTap = null;
      e.preventDefault();
      fireHl(t.clientX, t.clientY);
    } else {
      lastTap = { t: now, x: t.clientX, y: t.clientY };
    }
  }, { passive: false });

  /* iOS 有时会把第二次轻点变成 touchcancel（系统在判断手势），这一下也得算数，
     否则用户会觉得"双击了但没反应" */
  viewReader.addEventListener('touchcancel', e => {
    const t = e.changedTouches && e.changedTouches[0];
    const from = tapFrom;
    stopLong();
    tapFrom = null;
    boxFrom = null;
    document.body.classList.remove('hl-dragging');
    if (!t || !from || from.long) return;
    if (Math.hypot(t.clientX - from.x, t.clientY - from.y) > TAP_MOVE) return;
    const now = Date.now();
    const isDouble = lastTap && now - lastTap.t < DBL_MS &&
      Math.hypot(t.clientX - lastTap.x, t.clientY - lastTap.y) < DBL_PX;
    if (isDouble) {
      lastTap = null;
      fireHl(t.clientX, t.clientY);
    } else {
      lastTap = { t: now, x: t.clientX, y: t.clientY };
    }
  }, { passive: true });

  /* 鼠标双击 */
  viewReader.addEventListener('dblclick', e => {
    if (e.target.closest && e.target.closest('.hl-handle, .sel-pop, .reader-bar')) return;
    e.preventDefault();
    fireHl(e.clientX, e.clientY);
  });

  document.addEventListener('pointerdown', e => {
    if (e.target.closest && e.target.closest('.hl-handle')) return;
    if (!selPop.hidden && !selPop.contains(e.target)) hideSelPop();
  });

  /* 顶栏「高亮」按钮：给 iOS 这类双击不可靠的环境留一个必能用的入口 */
  const btnHl = document.getElementById('btnHl');
  if (btnHl) {
    btnHl.addEventListener('click', e => {
      e.stopPropagation();
      setPickMode(!hlPick);
    });
  }
  const hlTipCancel = document.getElementById('hlTipCancel');
  if (hlTipCancel) hlTipCancel.addEventListener('click', () => setPickMode(false));

  /* ================= 笔记编辑弹窗 ================= */
  function openComposer(page, quote) {
    if (!currentBook) return;
    composerQuote.textContent = quote || '';
    composerText.value = '';
    composerPage.textContent = `记录在第 ${page} 页`;
    composer.dataset.page = String(page || JD.reader.currentPage);
    composer.dataset.quote = quote || '';
    JD.ui.openModal(composer);
    setTimeout(() => composerText.focus(), 120);
  }

  function saveComposer() {
    const page = parseInt(composer.dataset.page, 10) || JD.reader.currentPage;
    const quote = composer.dataset.quote || '';
    const text = composerText.value.trim();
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

  /* ================= 键盘快捷键 ================= */
  document.addEventListener('keydown', e => {
    if (viewReader.hidden) return;
    const tag = (e.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea') return;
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
    JD.shelf.init();
    JD.notesPage.init();
    await JD.shelf.refresh();
    await JD.shelf.updateStorage();
    bindSettings();
    route();

    if (!('ontouchstart' in window)) {
      document.body.classList.add('has-hover');
    }

    /* 书架已经可见，再空闲时悄悄把 PDF 引擎取下来 */
    if (JD.prefetchPdf) JD.prefetchPdf();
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
