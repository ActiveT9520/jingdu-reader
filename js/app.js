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
          ${n.kind === 'highlight' ? '<span class="note-kind">高亮</span>' : ''}
          <span>${esc(JD.util.fmtDate(n.createdAt))}</span>
        </div>
        ${n.quote ? `<blockquote class="note-quote">${esc(n.quote)}</blockquote>` : ''}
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
      JD.ui.toast('这段文字没法高亮，可以切到「文字重排」再试', 'err', 3000);
      return;
    }
    const dup = JD.notes.all().some(n =>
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

  /* 屏幕坐标落在哪个字符上 */
  function caretAt(x, y) {
    if (x < 0 || y < 0 || x > window.innerWidth || y > window.innerHeight) return null;
    try {
      if (document.caretRangeFromPoint) return document.caretRangeFromPoint(x, y);
      if (document.caretPositionFromPoint) {
        const p = document.caretPositionFromPoint(x, y);
        if (!p) return null;
        const r = document.createRange();
        r.setStart(p.offsetNode, p.offset);
        r.collapse(true);
        return r;
      }
    } catch (e) { /* 老浏览器不支持就算了 */ }
    return null;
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
    if (!hlRange) return;
    hlPreview.innerHTML = '';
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
    hlPreview.hidden = false;
  }

  function placeHandles() {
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
    if (!(document.caretRangeFromPoint || document.caretPositionFromPoint)) {
      JD.ui.toast('这个浏览器不支持双击高亮，请长按选字后点「高亮」', 'err', 3200);
      return;
    }
    const caret = caretAt(x, y);
    if (!caret) return;
    const el = nodeEl(caret.startContainer);
    if (!el || !viewReader.contains(el)) return;
    if (el.closest('#tabbar, .sel-pop, .hl-handle')) return;

    const node = caret.startContainer;
    if (!node || node.nodeType !== 3) return;
    const txt = node.nodeValue || '';
    if (!txt.length) return;
    let a = caret.startOffset;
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
    if (!hlRange) return;
    e.preventDefault();
    e.stopPropagation();
    hlDrag = which;
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    document.body.classList.add('hl-dragging');
  }

  function onDragMove(e) {
    if (!hlDrag) return;
    e.preventDefault();
    const caret = caretAt(e.clientX, e.clientY - 16);   // 圆点在文字下方，往上探一行
    if (!caret) return;
    const el = nodeEl(caret.startContainer);
    if (!el || !viewReader.contains(el)) return;
    const pt = { n: caret.startContainer, o: caret.startOffset };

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

  /* 触屏双击：两次落下都在 340ms / 40px 内才算 */
  let lastTap = null;
  let tapFrom = null;

  viewReader.addEventListener('touchstart', e => {
    if (e.touches.length !== 1) { lastTap = null; tapFrom = null; return; }
    tapFrom = { x: e.touches[0].clientX, y: e.touches[0].clientY };
  }, { passive: true });

  viewReader.addEventListener('touchmove', e => {
    if (!tapFrom || !e.touches[0]) return;
    if (Math.hypot(e.touches[0].clientX - tapFrom.x, e.touches[0].clientY - tapFrom.y) > 12) {
      tapFrom = null;
      lastTap = null;
    }
  }, { passive: true });

  viewReader.addEventListener('touchend', e => {
    if (e.touches.length) return;
    const t = e.changedTouches[0];
    if (!t || !tapFrom) { tapFrom = null; return; }
    const moved = Math.hypot(t.clientX - tapFrom.x, t.clientY - tapFrom.y);
    tapFrom = null;
    if (moved > 12) return;
    const now = Date.now();
    if (lastTap && now - lastTap.t < 340 && Math.hypot(t.clientX - lastTap.x, t.clientY - lastTap.y) < 40) {
      lastTap = null;
      e.preventDefault();
      startHlAt(t.clientX, t.clientY);
    } else {
      lastTap = { t: now, x: t.clientX, y: t.clientY };
    }
  }, { passive: false });

  /* 鼠标双击 */
  viewReader.addEventListener('dblclick', e => {
    e.preventDefault();
    startHlAt(e.clientX, e.clientY);
  });

  document.addEventListener('pointerdown', e => {
    if (e.target.closest && e.target.closest('.hl-handle')) return;
    if (!selPop.hidden && !selPop.contains(e.target)) hideSelPop();
  });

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
