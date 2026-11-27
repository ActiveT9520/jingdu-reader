/* 阅读器：PDF 渲染、文字重排、进度 */
(function () {
  'use strict';
  const JD = window.JD;
  const $ = s => document.querySelector(s);

  /* #dc2626 + .16 → rgba(220,38,38,.16)：框的填充按框色生成 */
  function tint(hex, a) {
    const m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(String(hex || ''));
    if (!m) return 'rgba(220,38,38,' + a + ')';
    return `rgba(${parseInt(m[1], 16)},${parseInt(m[2], 16)},${parseInt(m[3], 16)},${a})`;
  }

  const BOX_COLOR = '#dc2626';

  /* ---------- 渲染分辨率 ----------
     画质只由 canvas 的像素密度决定，PDF 原始文件从不重编码（存的是原 blob）。
     以前统一压到 2x，iPhone 屏幕是 3x，等于把画布拉伸放大，文字和扫描图都会发虚。
     现在默认按设备的真实像素比渲染，并按设备内存给一个面积上限，防止 iOS 白屏。 */
  const isMobile = /iPhone|iPad|iPod|Android|Mobile/i.test(navigator.userAgent);

  function qualityRatio() {
    const dpr = window.devicePixelRatio || 1;
    const q = +JD.settings.get('quality') || 2;
    if (q === 1) return Math.min(dpr, 1.5);              // 流畅：省内存，滚动最顺
    if (q === 3) return Math.min(Math.max(dpr * 1.5, 3), 4.5); // 极致：放大看扫描图
    return Math.min(Math.max(dpr, 2), 3);                // 高清（默认）：本机真实像素
  }

  /* iOS Safari 单个 canvas 面积上限约 1670 万像素，超过会变成空白；
     同时限制最长边，避免老设备 4096 溢出。 */
  function pixelCap() {
    return isMobile
      ? { area: 12e6, side: 8192 }
      : { area: 40e6, side: 8192 };
  }

  class Reader {
    constructor() {
      this.el = {
        view: $('#viewReader'),
        bar: $('#readerBar'),
        scroll: $('#readerScroll'),
        pages: $('#pages'),
        reflow: $('#reflow'),
        status: $('#readerStatus'),
        statusText: $('#statusText'),
        title: $('#readerTitle'),
        sub: $('#readerSub'),
        fill: $('#progressFill'),
        pill: $('#progressPill'),
        pillPct: $('#pillPct'),
        pillPage: $('#pillPage'),
        pageInput: $('#pageInput'),
        pageTotal: $('#pageTotal'),
        badge: $('#noteBadge'),
      };

      this.book = null;
      this.pdf = null;
      this.numPages = 0;
      this.sizes = [];
      this.scale = 1;
      this.tops = [];
      this.rendered = new Map();
      this.pending = [];
      this.pumping = false;
      this.destroyed = true;
      this.mode = 'page';
      this.current = 1;
      this.reflowBuilt = false;
      this.reflowTops = [];
      this.hlNotes = [];
      this.hlPages = new Set();
      this._raf = 0;
      this._saveAt = 0;
      this._lastSave = null;
      this._restoring = false;
      this._saveTimer = null;
      this._scrollLock = false;
      this._lockTimer = null;
      this._onScrollEnd = null;
      this._pxRatio = 0;

      this.onScroll = this.onScroll.bind(this);
      this.el.scroll.addEventListener('scroll', this.onScroll, { passive: true });

      // 刷新 / 关闭标签页时立刻落盘，避免最后一段阅读进度丢失
      const flush = () => {
        if (this._saveTimer) { clearTimeout(this._saveTimer); this._saveTimer = null; }
        if (this.book && this.numPages) this.saveProgress(true);
      };
      window.addEventListener('pagehide', flush);
      window.addEventListener('beforeunload', flush);
      document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); });

      // 任何地方改动阅读设置都自动生效（不再依赖各调用点手动 applySettings）
      window.addEventListener('jd:settings', () => {
        if (this.destroyed || !this.numPages) return;
        this.applySettings();
      });

      this._onResize = JD.util.debounce(() => {
        if (this.destroyed) return;
        if (this.mode === 'page') this.relayout(true);
        else this.measureReflow();
      }, 220);
      window.addEventListener('resize', this._onResize);
      window.addEventListener('orientationchange', this._onResize);

      // 上下页按钮
      this.el.view.addEventListener('click', e => {
        const btn = e.target.closest('[data-act]');
        if (!btn) return;
        const act = btn.dataset.act;
        if (act === 'prev') this.go(-1);
        else if (act === 'next') this.go(1);
      });

      this.el.pageInput.addEventListener('keydown', e => {
        if (e.key !== 'Enter') return;
        const n = parseInt(e.target.value, 10);
        if (n >= 1 && n <= this.numPages) this.scrollToPage(n, true);
        e.target.blur();
      });
      this.el.pageInput.addEventListener('blur', () => {
        this.el.pageInput.value = this.current;
      });

      // 触摸滑动翻页（仅原版模式，横向手势）
      this._touch = null;
      this.el.scroll.addEventListener('touchstart', e => {
        if (this.mode !== 'page' || e.touches.length !== 1) return;
        this._touch = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now() };
      }, { passive: true });
      this.el.scroll.addEventListener('touchend', e => {
        if (!this._touch) return;
        const t = e.changedTouches[0];
        const dx = t.clientX - this._touch.x;
        const dy = t.clientY - this._touch.y;
        const dt = Date.now() - this._touch.t;
        this._touch = null;
        if (dt < 600 && Math.abs(dx) > 70 && Math.abs(dx) > Math.abs(dy) * 1.8) {
          this.go(dx < 0 ? 1 : -1);
        }
      }, { passive: true });
    }

    /* ============ 打开 / 关闭 ============ */
    async open(book, blob, opts) {
      // 指定页码打开（从笔记跳转时使用），优先于上次阅读进度
      const forced = opts && opts.startPage ? Math.max(1, parseInt(opts.startPage, 10) || 0) : 0;
      this.destroyed = false;
      // 整个打开过程都不允许写进度：下面重置 scrollTop 会触发 scroll 事件，
      // 此时页面还没就绪，算出来的页码不可信，会覆盖掉「上次读到第 N 页」
      this._restoring = true;
      this.book = book;
      this.el.title.textContent = book.title;
      this.el.sub.textContent = book.pages ? `共 ${book.pages} 页` : '正在载入';
      this.el.status.hidden = false;
      this.setStatus('正在打开…');
      this.current = 1;
      this.numPages = 0;
      this._lastSave = null;
      this.rendered.clear();
      this.pending = [];
      this.el.pages.innerHTML = '';
      this.el.pages.hidden = true;
      this.el.reflow.innerHTML = '';
      this.el.reflow.hidden = true;
      this.reflowBuilt = false;
      this.el.scroll.scrollTop = 0;
      this.applySettings({});
      let data;
      try {
        data = new Uint8Array(await blob.arrayBuffer());
      } catch (e) {
        this._restoring = false;
        this.setStatus('读取文件失败');
        return;
      }

      try {
        this.setStatus(JD.firstEngineLoad ? '正在加载阅读引擎（首次约 0.4MB，之后秒开）…' : '正在准备阅读引擎…');
        await JD.loadPdf();
      } catch (e) {
        console.error(e);
        this._restoring = false;
        this.setStatus('阅读引擎没加载出来，检查网络后重试');
        if (JD.ui && JD.ui.toast) JD.ui.toast('阅读引擎加载失败，请检查网络', 'err', 3200);
        return;
      }

      try {
        this.setStatus('正在解析文档…');
        this.loadTask = pdfjsLib.getDocument({
          data,
          cMapUrl: 'vendor/cmaps/',
          cMapPacked: true,
          standardFontDataUrl: 'vendor/standard_fonts/',
          isEvalSupported: false,
        });
        this.pdf = await this.loadTask.promise;
      } catch (e) {
        console.error(e);
        this._restoring = false;
        this.setStatus('无法打开这份 PDF，文件可能已加密或损坏');
        return;
      }
      if (this.destroyed) return;

      this.numPages = this.pdf.numPages;
      this.el.pageTotal.textContent = '/ ' + this.numPages;
      this.el.sub.textContent = `共 ${this.numPages} 页`;
      this.loadHighlights();

      this.setStatus('正在分析页面…');
      this.sizes = await this.measure();
      if (this.destroyed) return;

      this.mode = JD.settings.get('mode') === 'text' ? 'text' : 'page';
      this.applySettings();
      if (this.mode === 'page') {
        this.layoutPages();
        this.el.status.hidden = true;
      } else {
        this.el.pages.hidden = true;
        this.el.reflow.hidden = false;
        await this.buildReflow();
        this.el.status.hidden = true;
      }

      // 恢复上次阅读位置
      // 注意：必须等页面完成布局再定位。否则 scrollTo 会被截断到顶部，
      // 紧接着的 update() 又把 current 重置为 1 并写回进度，等于每次打开都清空进度。
      const prog = JD.progress.get(book.id);
      const want = forced || (prog && prog.page) || 1;
      const startPage = JD.util.clamp(want, 1, this.numPages);
      const hadProgress = !forced && !!(prog && prog.page > 1);

      this.current = startPage;

      if (startPage > 1) {
        await JD.util.nextFrame();
        await this.scrollToPageStable(startPage);
        await JD.util.nextFrame();
        await this.scrollToPageStable(startPage); // 二次校正：首屏渲染后高度变化再对齐一次
      }

      this.update();
      this._restoring = false;
      this.saveProgress(true);

      if (hadProgress) {
        JD.ui.toast(`已回到上次读到第 ${startPage} 页`, null, 1800);
      }
    }

    destroy() {
      this.destroyed = true;
      if (this._saveTimer) { clearTimeout(this._saveTimer); this._saveTimer = null; }
      this._restoring = false;
      this.saveProgress(true);
      this.rendered.clear();
      this.pending = [];
      if (this.pdf) {
        try { this.pdf.destroy(); } catch (e) {}
        this.pdf = null;
      }
      this.el.pages.innerHTML = '';
      this.el.reflow.innerHTML = '';
      this.reflowBuilt = false;
      this.numPages = 0;
      this.book = null;
      this.hlNotes = [];
      this.hlPages = new Set();
      document.body.classList.remove('reading');
    }

    async measure() {
      const sizes = [];
      const total = this.numPages;
      const limit = total > 600 ? 40 : total;
      for (let i = 1; i <= limit; i++) {
        const page = await this.pdf.getPage(i);
        const vp = page.getViewport({ scale: 1 });
        sizes.push({ w: vp.width, h: vp.height });
        page.cleanup();
        if (i % 20 === 0) await JD.util.nextFrame();
      }
      if (limit < total) {
        const avgW = sizes.reduce((s, x) => s + x.w, 0) / sizes.length;
        const avgH = sizes.reduce((s, x) => s + x.h, 0) / sizes.length;
        for (let i = limit; i < total; i++) sizes.push({ w: avgW, h: avgH });
      }
      return sizes;
    }

    setStatus(text) {
      this.el.statusText.textContent = text;
      this.el.status.hidden = !text;
    }

    /* ============ 原版版面 ============ */
    layoutPages() {
      const scrollW = this.el.scroll.clientWidth;
      const pad = scrollW < 700 ? 8 : 28;
      const availW = Math.max(200, scrollW - pad * 2);
      const maxW = JD.settings.get('pageMax') || 860;
      const zoom = (JD.settings.get('zoom') || 100) / 100;
      const baseW = Math.min(availW, maxW) * zoom;
      const first = this.sizes[0] || { w: 595, h: 842 };
      this.scale = baseW / first.w;

      const invert = JD.settings.get('invertPage');
      const frag = document.createDocumentFragment();
      this.sizes.forEach((s, i) => {
        const w = Math.round(s.w * this.scale);
        const h = Math.round(s.h * this.scale);
        const d = document.createElement('div');
        d.className = 'page' + (invert ? ' invert' : '');
        d.dataset.p = String(i + 1);
        d.style.width = w + 'px';
        d.style.height = h + 'px';
        d.innerHTML = `<div class="ph">${i + 1}</div>`;
        frag.appendChild(d);
      });
      this.el.pages.innerHTML = '';
      this.el.pages.appendChild(frag);
      this.el.pages.hidden = false;
      this.rendered.clear();
      this.pending = [];
      this.measureTops();
    }

    measureTops() {
      const nodes = this.el.pages.children;
      this.tops = [];
      for (let i = 0; i < nodes.length; i++) this.tops.push(nodes[i].offsetTop);
    }

    async relayout(keepPosition) {
      if (!this.numPages) return;
      const page = this.current;
      const scrollTop = this.el.scroll.scrollTop;
      const oldTop = this.tops[page - 1] || 0;
      const offsetInPage = Math.max(0, scrollTop - oldTop);
      const oldH = this.el.pages.children[page - 1] ? this.el.pages.children[page - 1].offsetHeight : 1;

      this.layoutPages();
      this.update();

      const newTop = this.tops[page - 1] || 0;
      const ratio = oldH ? offsetInPage / oldH : 0;
      const newH = this.el.pages.children[page - 1] ? this.el.pages.children[page - 1].offsetHeight : 1;
      if (keepPosition) this.el.scroll.scrollTop = newTop + ratio * newH;
      this.update();
    }

    pageEl(n) {
      return this.el.pages.children[n - 1] || null;
    }

    /* 当前清晰度对应的像素比；改变时要作废已渲染的页，按新密度重画 */
    pixelRatio() {
      try { return qualityRatio(); } catch (e) { return 2; }
    }

    rerenderAll() {
      const list = [];
      this.rendered.forEach((v, n) => list.push(n));
      list.forEach(n => this.unrender(n));
      this.pending = [];
      this.update();
    }

    async renderOne(n) {
      const holder = this.pageEl(n);
      if (!holder || holder.dataset.done === '1') return;
      const s = this.sizes[n - 1];
      if (!s) return;
      const page = await this.pdf.getPage(n);
      if (this.destroyed || this.el.pages.hidden) { page.cleanup(); return; }
      const cssW = Math.round(s.w * this.scale);
      const cssScale = cssW / s.w;
      const cssVp = page.getViewport({ scale: cssScale });

      /* 画布按设备像素比放大渲染，CSS 尺寸仍由 .page 决定，
         所以看起来的「纸张大小」不变，只是像素更密、更锐。 */
      const ratio = this.pixelRatio();
      let renderScale = cssScale * ratio;
      let vp = page.getViewport({ scale: renderScale });
      const cap = pixelCap();
      let shrink = 1;
      if (vp.width * vp.height > cap.area) shrink = Math.sqrt(cap.area / (vp.width * vp.height));
      const longSide = Math.max(vp.width, vp.height);
      if (longSide * shrink > cap.side) shrink = Math.min(shrink, cap.side / longSide);
      if (shrink < 1) {
        renderScale *= shrink;
        vp = page.getViewport({ scale: renderScale });
      }

      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.floor(vp.width));
      canvas.height = Math.max(1, Math.floor(vp.height));
      const ctx = canvas.getContext('2d', { alpha: false });
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({
        canvasContext: ctx,
        viewport: vp,
      }).promise;
      if (this.destroyed) { page.cleanup(); return; }

      holder.innerHTML = '';
      holder.appendChild(canvas);
      let layer = null;
      try {
        // 文字层必须按 CSS 尺寸定位，和画布像素密度无关
        layer = await this.buildTextLayer(page, cssVp);
      } catch (e) { /* 无文本层也能读 */ }
      if (layer) holder.appendChild(layer);
      this.paintHighlights(holder, n);
      holder.dataset.done = '1';
      this.rendered.set(n, true);
      page.cleanup();
    }

    buildTextLayer(page, vp) {
      return page.getTextContent({ normalizeWhitespace: false }).then(tc => {
        if (!tc.items || !tc.items.length) return null;
        const layer = document.createElement('div');
        layer.className = 'textLayer';
        const frag = document.createDocumentFragment();
        const metas = [];
        for (const item of tc.items) {
          if (!item.str) continue;
          const tx = pdfjsLib.Util.transform(vp.transform, item.transform);
          const fontHeight = Math.hypot(tx[2], tx[3]);
          if (!fontHeight || !isFinite(fontHeight)) continue;
          const angle = Math.atan2(tx[1], tx[0]);
          const span = document.createElement('span');
          span.textContent = item.str;
          span.style.left = tx[4].toFixed(2) + 'px';
          span.style.top = (tx[5] - fontHeight).toFixed(2) + 'px';
          span.style.fontSize = fontHeight.toFixed(2) + 'px';
          span.style.fontFamily = 'sans-serif';
          if (Math.abs(angle) > 0.01) span.style.transform = `rotate(${angle}rad)`;
          span.dataset.w = (item.width * vp.scale).toFixed(2);
          frag.appendChild(span);
          metas.push(item.width * vp.scale);
        }
        if (!frag.childNodes.length) return null;
        layer.appendChild(frag);
        // 一次性读取宽度，再一次性写入缩放，避免逐条重排
        const spans = Array.from(layer.children);
        const widths = spans.map(s => s.getBoundingClientRect().width);
        spans.forEach((s, i) => {
          const target = parseFloat(s.dataset.w) || metas[i];
          if (!target || !widths[i]) return;
          const k = target / widths[i];
          if (k > 0.05 && Math.abs(k - 1) > 0.02) {
            const base = s.style.transform ? s.style.transform + ' ' : '';
            s.style.transform = base + `scaleX(${k.toFixed(4)})`;
          }
        });
        return layer;
      });
    }

    unrender(n) {
      const holder = this.pageEl(n);
      if (holder) {
        holder.innerHTML = `<div class="ph">${n}</div>`;
        delete holder.dataset.done;
      }
      this.rendered.delete(n);
    }

    findPage(t) {
      const tops = this.tops;
      if (!tops.length) return 1;
      let lo = 0, hi = tops.length - 1, ans = 0;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (tops[mid] <= t) { ans = mid; lo = mid + 1; } else hi = mid - 1;
      }
      return ans + 1;
    }

    /* ============ 画框 ============ */
    loadHighlights() {
      this.hlNotes = [];
      this.hlPages = new Set();
      if (!this.book) return;
      JD.notes.all().forEach(n => {
        if (n.bookId !== this.book.id || n.kind !== 'highlight' || !n.hl) return;
        // 只画「纸面矩形框」；早期按文字存的高亮不再显示
        if (n.quote) return;
        if (!n.hl.parts || !n.hl.parts.length) return;
        this.hlNotes.push(n);
        n.hl.parts.forEach(p => { if (p.page) this.hlPages.add(p.page); });
      });
    }

    // 某一页上属于当前模式的框片段（带上颜色与笔记，画的时候一起用）
    hlParts(page, mode) {
      const out = [];
      for (const note of this.hlNotes) {
        const hl = note.hl;
        if (!hl || hl.mode !== mode) continue;
        const color = /^#[0-9a-f]{6}$/i.test(note.color || '') ? note.color : BOX_COLOR;
        (hl.parts || []).forEach(p => {
          if (p.page !== page) return;
          out.push({
            rects: p.rects || [],
            ranges: p.ranges || [],
            color,
            noteId: note.id,
            text: note.text || '',
          });
        });
      }
      return out;
    }

    // 原版版面：在文字层下面铺一层色块，坐标是页内百分比
    paintHighlights(holder, page) {
      const old = holder.querySelector('.hl-layer');
      if (old) old.remove();
      holder.querySelectorAll('.hl-mark').forEach(el => el.remove());
      const parts = this.hlParts(page, 'page');
      if (!parts.length) return;
      const layer = document.createElement('div');
      layer.className = 'hl-layer';
      const marks = [];
      parts.forEach(part => {
        let last = null;
        (part.rects || []).forEach(r => {
          if (!(r.w > 0) || !(r.h > 0)) return;
          const i = document.createElement('i');
          i.style.left = r.l + '%';
          i.style.top = r.t + '%';
          i.style.width = r.w + '%';
          i.style.height = r.h + '%';
          i.style.setProperty('--line', part.color);
          i.style.setProperty('--fill', tint(part.color, 0.16));
          layer.appendChild(i);
          last = r;
        });
        // 有笔记的框，在最后一个矩形右上角挂一颗小圆点
        if (last && part.text) marks.push({ r: last, color: part.color, id: part.noteId });
      });
      if (!layer.childNodes.length) return;
      const textLayer = holder.querySelector('.textLayer');
      if (textLayer) holder.insertBefore(layer, textLayer);
      else holder.appendChild(layer);

      marks.forEach(m => {
        const b = document.createElement('b');
        b.className = 'hl-mark';
        b.dataset.note = m.id;
        b.title = '查看 / 编辑这个框的笔记';
        b.style.left = (m.r.l + m.r.w) + '%';
        b.style.top = m.r.t + '%';
        b.style.color = m.color;
        holder.appendChild(b);
      });
    }

    // 文字重排：把段落重新切成「文字 + <mark> + 文字」，偏移全部基于纯文本
    paintTextHighlights(sec, page) {
      const parts = this.hlParts(page, 'text');
      if (!parts.length) return;
      const ps = Array.from(sec.children).filter(el => el.tagName === 'P');
      const byP = new Map();
      parts.forEach(part => (part.ranges || []).forEach(r => {
        if (!byP.has(r.p)) byP.set(r.p, []);
        byP.get(r.p).push(r);
      }));
      byP.forEach((ranges, idx) => {
        const p = ps[idx];
        if (p) this.markParagraph(p, ranges);
      });
    }

    markParagraph(p, ranges) {
      const text = p.textContent;
      const norm = ranges
        .map(r => ({
          s: JD.util.clamp(r.s | 0, 0, text.length),
          e: JD.util.clamp(r.e | 0, 0, text.length),
        }))
        .filter(r => r.e > r.s)
        .sort((a, b) => a.s - b.s);
      if (!norm.length) return;
      const merged = [];
      norm.forEach(r => {
        const last = merged[merged.length - 1];
        if (last && r.s <= last.e) last.e = Math.max(last.e, r.e);
        else merged.push({ s: r.s, e: r.e });
      });

      const frag = document.createDocumentFragment();
      let cur = 0;
      merged.forEach(r => {
        if (r.s > cur) frag.appendChild(document.createTextNode(text.slice(cur, r.s)));
        const m = document.createElement('mark');
        m.className = 'hl-text';
        m.textContent = text.slice(r.s, r.e);
        frag.appendChild(m);
        cur = r.e;
      });
      if (cur < text.length) frag.appendChild(document.createTextNode(text.slice(cur)));
      p.textContent = '';
      p.appendChild(frag);
    }

    // 新增 / 删除高亮后调用：重新读数据并把已渲染的页面刷一遍
    refreshHighlights() {
      this.loadHighlights();
      if (this.destroyed || !this.numPages) return;
      if (this.mode === 'page') {
        this.rendered.forEach((v, n) => {
          const holder = this.pageEl(n);
          if (holder && holder.dataset.done === '1') this.paintHighlights(holder, n);
        });
      } else {
        this.hlPages.forEach(n => {
          const sec = this.el.reflow.querySelector(`.reflow-page[data-page="${n}"]`);
          if (sec) this.paintTextHighlights(sec, n);
        });
      }
    }

    /* ============ 文字重排 ============ */
    extractParagraphs(items) {
      const raw = [];
      for (const item of items) {
        const str = item.str;
        if (!str || !str.trim()) continue;
        const t = item.transform;
        const h = Math.hypot(t[2], t[3]) || Math.abs(t[3]) || 10;
        raw.push({ x: t[4], y: t[5], h, w: item.width || 0, str });
      }
      if (!raw.length) return [];
      raw.sort((a, b) => (b.y - a.y) || (a.x - b.x));

      const lines = [];
      let cur = null;
      for (const it of raw) {
        if (cur && Math.abs(it.y - cur.y) <= Math.max(2, cur.h * 0.5)) {
          cur.items.push(it);
          cur.h = Math.max(cur.h, it.h);
        } else {
          cur = { y: it.y, h: it.h, items: [it] };
          lines.push(cur);
        }
      }
      lines.forEach(l => l.items.sort((a, b) => a.x - b.x));

      const lineText = l => {
        let out = '';
        let prev = null;
        for (const it of l.items) {
          if (prev) {
            const gap = it.x - (prev.x + prev.w);
            if (gap > l.h * 0.28 && out && !/\s$/.test(out) && !/^[\s,.;:!?，。；：！？）】」』]/.test(it.str)) out += ' ';
          }
          out += it.str;
          prev = it;
        }
        return out.replace(/\s+/g, ' ').trim();
      };

      const paras = [];
      let buf = '';
      let prevLine = null;
      for (const l of lines) {
        const text = lineText(l);
        if (!text) continue;
        const gap = prevLine ? (prevLine.y - l.y) : 0;
        const newPara = prevLine && (gap > prevLine.h * 1.75 || gap < -1);
        if (newPara && buf) { paras.push(buf); buf = ''; }
        if (!buf) buf = text;
        else {
          const needSpace = /[A-Za-z0-9]$/.test(buf) && /^[A-Za-z0-9]/.test(text);
          buf += (needSpace ? ' ' : '') + text;
        }
        prevLine = l;
      }
      if (buf) paras.push(buf);

      return paras
        .map(p => p
          .replace(/([\u4e00-\u9fff\u3000-\u303f])\s+([\u4e00-\u9fff\u3000-\u303f])/g, '$1$2')
          .replace(/\s{2,}/g, ' ')
          .trim())
        .filter(p => p.length > 0);
    }

    async buildReflow() {
      const total = this.numPages;
      this.reflowBuilt = false;
      const cont = this.el.reflow;
      cont.innerHTML = '';
      cont.hidden = false;
      const mode = this.mode;

      for (let n = 1; n <= total; n++) {
        if (this.destroyed || this.mode !== mode) return;
        let page = null, tc = null;
        try {
          page = await this.pdf.getPage(n);
          tc = await page.getTextContent();
        } catch (e) {
          tc = null;
        }
        const sec = document.createElement('section');
        sec.className = 'reflow-page';
        sec.dataset.page = String(n);
        const mark = document.createElement('div');
        mark.className = 'page-mark';
        mark.textContent = `第 ${n} 页`;
        sec.appendChild(mark);

        const paras = tc ? this.extractParagraphs(tc.items) : [];
        if (!paras.length) {
          const box = document.createElement('div');
          box.className = 'img-note';
          box.innerHTML = `<span>这一页没有可提取的文字，可能是扫描图片或纯图形版面。</span>`;
          const b = document.createElement('button');
          b.textContent = '用原版看这页';
          b.addEventListener('click', () => {
            this.current = n;
            this.setMode('page');
          });
          box.appendChild(b);
          sec.appendChild(box);
        } else {
          paras.forEach(t => {
            const p = document.createElement('p');
            p.textContent = t;
            sec.appendChild(p);
          });
        }
        cont.appendChild(sec);
        this.paintTextHighlights(sec, n);
        if (page) page.cleanup();

        if (n % 4 === 0 || n === total) {
          this.el.status.hidden = false;
          this.setStatus(`正在重排文字 ${Math.round((n / total) * 100)}%`);
          await JD.util.nextFrame();
        }
      }
      this.reflowBuilt = true;
      this.setStatus('');
      this.measureReflow();
    }

    measureReflow() {
      const secs = this.el.reflow.children;
      this.reflowTops = [];
      for (let i = 0; i < secs.length; i++) this.reflowTops.push(secs[i].offsetTop);
      this.update();
    }

    /* ============ 滚动 / 进度 ============ */
    onScroll() {
      if (this._raf) return;
      this._raf = requestAnimationFrame(() => {
        this._raf = 0;
        this.update();
      });
    }

    update() {
      if (this.destroyed || !this.numPages) return;
      const sc = this.el.scroll;
      const st = sc.scrollTop;
      const vh = sc.clientHeight;

      if (this.mode === 'page') {
        if (!this.tops.length) return;
        const first = this.findPage(Math.max(0, st - vh * 0.5));
        const last = this.findPage(st + vh * 1.5);
        this.pending = this.pending.filter(n => n >= first - 1 && n <= last + 1);
        for (let n = first; n <= last; n++) {
          if (!this.rendered.has(n) && !this.pending.includes(n)) {
            this.pending.push(n);
            this.pump();
          }
        }
        const keepFrom = this.findPage(Math.max(0, st - vh * 2.2));
        const keepTo = this.findPage(st + vh * 3);
        const drop = [];
        this.rendered.forEach((v, n) => { if (n < keepFrom || n > keepTo) drop.push(n); });
        drop.forEach(n => this.unrender(n));

        // 平滑翻页动画进行中，scrollTop 还在过渡位置。
        // 此时按 scrollTop 反推页码会把 current 拉回上一页，并写坏保存的进度，
        // 所以动画期间只做渲染，等落位后再算进度。
        if (this._scrollLock) return;

        const cur = this.findPage(st + 8);
        const top = this.tops[cur - 1] || 0;
        const h = this.pageEl(cur) ? this.pageEl(cur).offsetHeight : 1;
        let frac = JD.util.clamp((st - top) / Math.max(1, h), 0, 1);
        // 只有确实在最后一页、且滚到底部时才记 100%；否则布局未完成时
        // scrollHeight 偏小，会把任意页误算成 100%
        if (cur === this.numPages && st + vh >= sc.scrollHeight - 4) frac = 1;
        const pct = JD.util.clamp(((cur - 1 + frac) / this.numPages) * 100, 0, 100);
        this.setProgress(cur, pct);
      } else {
        this.updateTextProgress(st, vh);
      }
    }

    updateTextProgress(st, vh) {
      if (!this.reflowTops.length) return;
      const tops = this.reflowTops;
      let lo = 0, hi = tops.length - 1, ans = 0;
      const probe = st + 20;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (tops[mid] <= probe) { ans = mid; lo = mid + 1; } else hi = mid - 1;
      }
      const cur = ans + 1;
      const nextTop = tops[ans + 1] != null ? tops[ans + 1] : this.el.reflow.scrollHeight;
      const span = Math.max(1, nextTop - tops[ans]);
      let frac = JD.util.clamp((st - tops[ans]) / span, 0, 1);
      if (cur === this.numPages && st + vh >= this.el.scroll.scrollHeight - 4) frac = 1;
      const pct = JD.util.clamp(((cur - 1 + frac) / this.numPages) * 100, 0, 100);
      this.setProgress(cur, pct);
    }

    setProgress(page, pct) {
      const rounded = Math.round(pct);
      // 页码与百分比必须同源保存，否则会出现「第 3 页 / 33%」这种错配
      this._lastSave = { page, pct: rounded };
      this.el.fill.style.width = rounded + '%';
      this.el.pillPct.textContent = rounded + '%';
      this.el.pillPage.textContent = `${page} / ${this.numPages}`;
      this.el.sub.textContent = `第 ${page} / ${this.numPages} 页 · ${rounded}%`;
      if (document.activeElement !== this.el.pageInput) this.el.pageInput.value = page;
      if (page !== this.current) this.current = page;
      this.saveProgress();
    }

    saveProgress(force) {
      if (!this.book || !this.numPages) return;
      // 打开书籍时的布局阶段会多次触发 update，此时不能写进度，
      // 否则会把「上次读到第 N 页」覆盖成第 1 页
      if (this._restoring) return;
      const now = Date.now();
      if (!force && now - (this._saveAt || 0) < 800) {
        // 节流期间的最后一次状态也要落盘，否则快速翻页后刷新会回到旧的页码
        if (this._saveTimer) clearTimeout(this._saveTimer);
        this._saveTimer = setTimeout(() => {
          this._saveTimer = null;
          this.saveProgress(true);
        }, 820);
        return;
      }
      if (this._saveTimer) { clearTimeout(this._saveTimer); this._saveTimer = null; }
      this._saveAt = now;
      const snap = this._lastSave || { page: this.current, pct: 0 };
      JD.progress.set(this.book.id, { page: snap.page, pct: snap.pct, pages: this.numPages });
      window.dispatchEvent(new CustomEvent('jd:progress'));
    }

    /* ============ 翻页 ============ */
    go(delta) {
      const target = JD.util.clamp(this.current + delta, 1, this.numPages);
      if (target === this.current) return;
      this.scrollToPage(target, true);
    }

    scrollToPage(n, smooth) {
      if (!this.numPages) return;
      n = JD.util.clamp(n, 1, this.numPages);
      let top = 0;
      if (this.mode === 'page') {
        if (!this.tops.length) this.measureTops();
        top = (this.tops[n - 1] || 0) - 6;
      } else {
        const sec = this.el.reflow.querySelector(`.reflow-page[data-page="${n}"]`);
        top = sec ? Math.max(0, sec.offsetTop - 10) : 0;
      }
      this.el.scroll.scrollTo({ top: Math.max(0, top), behavior: smooth ? 'smooth' : 'auto' });
      this.current = n;

      if (smooth) {
        // 滚动动画期间锁定进度计算，落位后再更新
        this._scrollLock = true;
        const release = () => {
          if (!this._scrollLock) return;
          clearTimeout(this._lockTimer);
          this._scrollLock = false;
          this.update();
        };
        clearTimeout(this._lockTimer);
        this._lockTimer = setTimeout(release, 560);
        if (this._onScrollEnd) this.el.scroll.removeEventListener('scrollend', this._onScrollEnd);
        this._onScrollEnd = () => {
          if (this._onScrollEnd) this.el.scroll.removeEventListener('scrollend', this._onScrollEnd);
          this._onScrollEnd = null;
          release();
        };
        this.el.scroll.addEventListener('scrollend', this._onScrollEnd);
      }
      setTimeout(() => this.update(), smooth ? 360 : 40);
    }

    // 布局刚完成时 scrollHeight 还不稳定，scrollTo 会被截断。
    // 这里逐帧重试直到真正落到目标位置，用于「恢复上次阅读位置」。
    async scrollToPageStable(n) {
      if (!this.numPages) return;
      n = JD.util.clamp(n, 1, this.numPages);
      this._scrollLock = true;
      const targetOf = () => {
        if (this.mode === 'page') {
          this.measureTops();
          return Math.max(0, (this.tops[n - 1] || 0) - 6);
        }
        const sec = this.el.reflow.querySelector(`.reflow-page[data-page="${n}"]`);
        return sec ? Math.max(0, sec.offsetTop - 10) : 0;
      };
      for (let i = 0; i < 16; i++) {
        const target = targetOf();
        this.el.scroll.scrollTop = target;
        await JD.util.nextFrame();
        if (Math.abs(this.el.scroll.scrollTop - target) <= 2) break;
      }
      this.current = n;
      this._scrollLock = false;
    }

    async pump() {
      if (this.pumping) return;
      this.pumping = true;
      while (this.pending.length && !this.destroyed) {
        const n = this.pending.shift();
        if (this.rendered.has(n)) continue;
        try { await this.renderOne(n); } catch (e) { console.warn('渲染第 ' + n + ' 页失败', e); }
      }
      this.pumping = false;
    }

    /* ============ 设置 ============ */
    async setMode(mode, opts) {
      if (mode === this.mode && this.numPages) {
        if (mode === 'text' && !this.reflowBuilt) { /* 继续 */ }
        else return;
      }
      const keep = this.current;
      this.mode = mode;
      this.applySettings();
      this.setStatus('');
      if (mode === 'page') {
        this.el.reflow.hidden = true;
        this.layoutPages();
        this.el.pages.hidden = false;
        this.scrollToPage(keep, false);
        this.update();
      } else {
        this.el.pages.hidden = true;
        this.rendered.clear();
        this.el.reflow.hidden = false;
        if (!this.reflowBuilt) {
          await this.buildReflow();
        }
        this.setStatus('');
        this.measureReflow();
        this.scrollToPage(keep, false);
        this.update();
      }
    }

    applySettings(opts) {
      opts = opts || {};
      const s = JD.settings.all();
      this.el.view.dataset.paper = s.paper;
      const meta = document.querySelector('meta[name="theme-color"]');
      const bg = getComputedStyle(this.el.view).getPropertyValue('--r-bg').trim();
      if (meta && bg) meta.setAttribute('content', bg);

      this.el.reflow.style.setProperty('--rfs', s.fontSize + 'px');
      this.el.reflow.style.setProperty('--rlh', (s.lineHeight / 10).toFixed(2));
      this.el.reflow.style.setProperty('--rff', s.fontFamily === 'sans'
        ? 'var(--sans)' : 'var(--serif)');
      this.el.view.classList.toggle('no-pill', !s.showPill);
      this.el.view.classList.toggle('mode-text', this.mode === 'text');

      const invert = !!s.invertPage;
      Array.from(this.el.pages.children).forEach(el => el.classList.toggle('invert', invert));
      if (opts.relayout && this.numPages && this.mode === 'page') this.relayout(true);

      // 清晰度变了：已渲染的页按旧的像素密度画在 canvas 上，必须重画才看得出差别
      if (this.numPages && this.mode === 'page') {
        const pr = this.pixelRatio();
        if (this._pxRatio && Math.abs(pr - this._pxRatio) > 0.01 && !opts.relayout) {
          this._pxRatio = pr;
          this.rerenderAll();
        } else {
          this._pxRatio = pr;
        }
      } else {
        this._pxRatio = this.pixelRatio();
      }

      // 文字模式下改字号/行距/字体后段落高度会变，需要重测页面位置，否则进度与跳页会偏
      if (this.mode === 'text' && this.reflowBuilt && this.numPages) {
        clearTimeout(this._reflowTimer);
        this._reflowTimer = setTimeout(() => {
          if (this.destroyed || this.mode !== 'text') return;
          this.measureReflow();
          this.update();
        }, 140);
      }
      this.updateBadge();
    }

    updateBadge() {
      if (!this.book) return;
      const n = JD.notes.count(this.book.id);
      this.el.badge.hidden = n === 0;
      this.el.badge.textContent = n > 99 ? '99+' : String(n);
    }

    get currentPage() { return this.current; }
    get isOpen() { return !this.destroyed && !!this.numPages; }
  }

  JD.reader = new Reader();
})();
