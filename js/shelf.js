/* 首页（最近阅读）与书架（全部书籍） */
(function () {
  'use strict';
  const JD = window.JD;
  const $ = s => document.querySelector(s);
  const { esc, fmtBytes, fmtDate } = JD.util;

  const shelfGroups = $('#shelfGroups');
  const shelfTotal = $('#shelfTotal');
  const emptyBox = $('#empty');
  const homeGrid = $('#homeGrid');
  const homeEmpty = $('#homeEmpty');
  const recentHead = $('#recentHead');
  const recentCount = $('#recentCount');
  const storageInfo = $('#storageInfo');
  const dropzone = $('#dropzone');
  const fileInput = $('#fileInput');

  const hero = $('#hero');
  const heroCover = $('#heroCover');
  const heroKicker = $('#heroKicker');
  const heroTitle = $('#heroTitle');
  const heroMeta = $('#heroMeta');
  const heroBar = $('#heroBar');
  const heroGhost = $('#heroGhost');

  let books = [];
  let keyword = '';
  let busy = false;
  let pendingShelfId = '';   // 下一次「添加 PDF」要放进哪个书架（空 = 未分类）

  /* ---------- 封面：取第一页渲染成缩略图 ---------- */
  async function inspectPdf(file) {
    await JD.loadPdf();
    const buf = new Uint8Array(await file.arrayBuffer());
    const task = pdfjsLib.getDocument({ data: buf, isEvalSupported: false });
    const pdf = await task.promise;
    const pages = pdf.numPages;
    let cover = '';
    try {
      const page = await pdf.getPage(1);
      const vp1 = page.getViewport({ scale: 1 });
      const targetW = 620;
      const scale = Math.min(4, Math.max(1, targetW / vp1.width));
      const vp = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(vp.width);
      canvas.height = Math.round(vp.height);
      const ctx = canvas.getContext('2d', { alpha: false });
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport: vp }).promise;
      // 封面按 620px 宽、0.86 质量存，高清屏（3x）下书架缩略图也不糊
      cover = canvas.toDataURL('image/jpeg', 0.86);
      page.cleanup();
    } catch (e) {
      console.warn('封面生成失败', e);
    }
    await pdf.destroy();
    return { pages, cover };
  }

  /* ---------- 导入 ---------- */
  async function importFiles(list, targetShelfId) {
    if (busy) return;
    const files = Array.from(list || []).filter(f => /\.pdf$/i.test(f.name) || f.type === 'application/pdf');
    if (!files.length) { JD.ui.toast('只支持 PDF 文件', 'err'); return; }

    // 书架可能在等待文件选择期间被删掉，导入时再取一次
    const shelfId = targetShelfId || '';
    const shelf = shelfId ? JD.shelves.get(shelfId) : null;

    busy = true;
    const btnLabels = Array.from(document.querySelectorAll('[data-add]'));
    const original = btnLabels.map(b => b.innerHTML);
    JD.db.requestPersist();

    let ok = 0;
    const failed = [];
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const label = files.length > 1 ? `解析中 ${i + 1}/${files.length}…` : '解析中…';
      btnLabels.forEach(b => { b.disabled = true; b.textContent = label; });
      try {
        const info = await inspectPdf(file);
        const meta = {
          id: JD.util.uid(),
          title: file.name.replace(/\.pdf$/i, '').replace(/_/g, ' ').trim() || '未命名文档',
          fileName: file.name,
          size: file.size,
          pages: info.pages,
          cover: info.cover,
          addedAt: Date.now(),
          shelfId: shelf ? shelf.id : '',
        };
        await JD.db.addBook(meta, file);
        ok++;
      } catch (err) {
        console.error(err);
        failed.push(file.name);
      }
    }

    btnLabels.forEach((b, i) => { b.disabled = false; b.innerHTML = original[i]; });
    busy = false;

    // 新书进了折叠着的书架时自动展开，否则看起来像没导进去
    if (shelf && JD.shelves.get(shelf.id) && JD.shelves.get(shelf.id).collapsed) {
      JD.shelves.setCollapsed(shelf.id, false);
    }

    await refresh();
    await updateStorage();

    const where = shelf ? `「${shelf.name}」` : '书架';
    if (ok && !failed.length) JD.ui.toast(`已加入${where}：${ok} 本`);
    if (ok && failed.length) JD.ui.toast(`${ok} 本已加入${where}，${failed.length} 本失败`, 'err', 3200);
    if (!ok && failed.length) JD.ui.toast('解析失败，文件可能已加密或损坏', 'err', 3200);
  }

  /* ---------- 排序 ---------- */
  function lastReadAt(id) {
    const p = JD.progress.get(id);
    return p && p.at ? p.at : 0;
  }

  // 读过的书按最近阅读倒序；没读过的排在后面，按入库时间倒序
  function recentSorted() {
    return books.slice().sort((a, b) =>
      lastReadAt(b.id) - lastReadAt(a.id) || b.addedAt - a.addedAt);
  }

  /* ---------- 书卡 ---------- */
  function bookCard(book, opts) {
    const home = !!(opts && opts.home);
    const prog = JD.progress.get(book.id);
    const pct = prog ? Math.round(prog.pct || 0) : 0;
    const marks = JD.notes.all().filter(n => n.bookId === book.id);
    const hlCount = marks.filter(n => n.kind === 'highlight').length;
    const noteCount = marks.length - hlCount;

    const bits = [];
    if (pct) bits.push(`<b class="pct">${pct}%</b>`);
    if (noteCount) bits.push(`${noteCount} 笔记`);
    if (hlCount) bits.push(`${hlCount} 画框`);

    const sub = home
      ? (prog && prog.at
          ? `<span class="sub-item">${pct ? `<b class="pct">${pct}%</b> · ` : ''}${fmtDate(prog.at)}</span>`
          : `<span class="sub-item">未读 · ${fmtDate(book.addedAt)} 入库</span>`)
      : `<span class="sub-item">${book.pages} 页 · ${fmtBytes(book.size)}</span>
         ${bits.length ? `<span class="sub-item">${bits.join(' · ')}</span>` : ''}`;

    const el = document.createElement('div');
    el.className = 'book';
    el.tabIndex = 0;
    el.dataset.id = book.id;
    el.innerHTML = `
      <div class="book-cover">
        ${book.cover
          ? `<img src="${book.cover}" alt="" loading="lazy" draggable="false">`
          : `<div class="fallback">${esc(book.title.slice(0, 6))}</div>`}
        ${pct >= 99 ? '<span class="book-done">已读完</span>' : ''}
        <div class="book-progress"><i style="width:${JD.util.clamp(pct, 0, 100)}%"></i></div>
        <button class="book-more" aria-label="更多操作">
          <svg viewBox="0 0 24 24"><circle cx="5" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="19" cy="12" r="1.4"/></svg>
        </button>
      </div>
      <div class="book-meta">
        <div class="book-title" title="${esc(book.title)}">${esc(book.title)}</div>
        <div class="book-sub">${sub}</div>
      </div>`;

    el.addEventListener('click', e => {
      if (e.target.closest('.book-more')) return;
      JD.app.openBook(book.id);
    });
    el.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); JD.app.openBook(book.id); }
    });

    const more = el.querySelector('.book-more');
    more.addEventListener('click', e => {
      e.stopPropagation();
      JD.ui.menu(more, [
        {
          label: '移动到书架…',
          onClick: () => showMoveMenu(more, book),
        },
        {
          label: '重命名',
          onClick: async () => {
            const name = await JD.ui.prompt('书名', book.title, { title: '重命名', okText: '保存' });
            if (name) {
              const meta = await JD.db.getMeta(book.id) || book;
              meta.title = name;
              await JD.db.saveMeta(meta);
              await refresh();
            }
          },
        },
        {
          label: '删除这本书',
          danger: true,
          onClick: async () => {
            const yes = await JD.ui.confirm(
              `《${book.title}》会从本地彻底删除，包括阅读进度与 ${JD.notes.count(book.id)} 条笔记，无法恢复。`,
              { title: '删除书籍', okText: '删除', danger: true }
            );
            if (!yes) return;
            await JD.db.removeBook(book.id);
            JD.progress.remove(book.id);
            JD.notes.removeByBook(book.id);
            await refresh();
            await updateStorage();
            JD.ui.toast('已删除');
          },
        },
      ]);
    });

    return el;
  }

  /* ---------- 书架归类 ---------- */
  const RESERVED = '未分类';

  async function createShelf(defaultName) {
    const input = await JD.ui.prompt('给这个书架起个名字，比如「金融」「小说」', defaultName || '', {
      title: '新建书架', okText: '创建',
    });
    if (input == null) return null;
    const name = input.trim();
    if (!name) { JD.ui.toast('书架名称不能为空', 'err'); return null; }
    if (name === RESERVED) { JD.ui.toast(`「${RESERVED}」是系统分组名，换一个吧`, 'err'); return null; }
    if (JD.shelves.exists(name)) { JD.ui.toast('已经有同名书架了', 'err'); return null; }
    const s = JD.shelves.add(name);
    await refresh();
    JD.ui.toast(`已创建书架「${s.name}」`);
    return s;
  }

  async function assignShelf(book, shelfId) {
    const meta = await JD.db.getMeta(book.id) || Object.assign({}, book);
    const next = shelfId || '';
    if ((meta.shelfId || '') === next) return;
    meta.shelfId = next;
    await JD.db.saveMeta(meta);

    // 目标书架折叠着的话先展开，不然书像是被弄丢了
    if (next) {
      const target = JD.shelves.get(next);
      if (target && target.collapsed) JD.shelves.setCollapsed(next, false);
    } else if (JD.settings.get('uncatCollapsed')) {
      JD.settings.set({ uncatCollapsed: false });
    }

    await refresh();
    const s = next ? JD.shelves.get(next) : null;
    JD.ui.toast(s ? `已移到「${s.name}」` : '已移出书架');
  }

  function showMoveMenu(anchor, book) {
    const list = JD.shelves.list();
    const cur = book.shelfId || '';
    const items = [];

    if (!list.length) {
      items.push({
        label: '新建书架并移入…',
        onClick: async () => { const s = await createShelf(); if (s) assignShelf(book, s.id); },
      });
    } else {
      list.forEach(s => items.push({
        label: (cur === s.id ? '✓ ' : '') + s.name,
        onClick: () => assignShelf(book, s.id),
      }));
      if (cur) items.push({ label: '移出书架（未分类）', onClick: () => assignShelf(book, '') });
      items.push({
        label: '＋ 新建书架…',
        onClick: async () => { const s = await createShelf(); if (s) assignShelf(book, s.id); },
      });
    }

    JD.ui.menu(anchor, items);
  }

  function showShelfMenu(anchor, shelf) {
    JD.ui.menu(anchor, [
      {
        label: '加书到此书架',
        onClick: () => pickFiles(shelf.id),
      },
      {
        label: '重命名书架',
        onClick: async () => {
          const input = await JD.ui.prompt('书架名称', shelf.name, { title: '重命名书架', okText: '保存' });
          if (input == null) return;
          const name = input.trim();
          if (!name) { JD.ui.toast('书架名称不能为空', 'err'); return; }
          if (name === RESERVED) { JD.ui.toast(`「${RESERVED}」是系统分组名，换一个吧`, 'err'); return; }
          if (JD.shelves.exists(name, shelf.id)) { JD.ui.toast('已经有同名书架了', 'err'); return; }
          JD.shelves.rename(shelf.id, name);
          await refresh();
          JD.ui.toast('已重命名');
        },
      },
      {
        label: '删除书架',
        danger: true,
        onClick: async () => {
          const n = books.filter(b => b.shelfId === shelf.id).length;
          const yes = await JD.ui.confirm(
            n
              ? `「${shelf.name}」里的 ${n} 本书不会删除，会全部移到「未分类」，随时可以再归类。`
              : `「${shelf.name}」还是个空书架，删除后不可恢复。`,
            { title: '删除书架', okText: '删除', danger: true }
          );
          if (!yes) return;
          // 先把书放回未分类，再删书架，避免书指向一个不存在的书架
          const targets = books.filter(b => b.shelfId === shelf.id);
          for (const b of targets) {
            const meta = await JD.db.getMeta(b.id);
            if (meta) { meta.shelfId = ''; await JD.db.saveMeta(meta); }
          }
          JD.shelves.remove(shelf.id);
          await refresh();
          JD.ui.toast(n ? `书架已删除，${n} 本书移到未分类` : '书架已删除');
        },
      },
    ]);
  }

  /* ---------- 「未分类」分组：也能改名 / 归类 / 删除 ---------- */
  function uncatBooks() {
    return books.filter(b => !b.shelfId || !JD.shelves.get(b.shelfId));
  }

  // 把「未分类」变成一个真正的书架：建书架 + 把里面的书全部搬进去
  async function uncatToShelf() {
    const list = uncatBooks();
    if (!list.length) return;
    const input = await JD.ui.prompt(
      `给这 ${list.length} 本书起个书架名，它们会一起搬进新书架`,
      '未命名书架',
      { title: '把「未分类」变成书架', okText: '创建并搬入' }
    );
    if (input == null) return;
    const name = input.trim();
    if (!name) { JD.ui.toast('书架名称不能为空', 'err'); return; }
    if (name === RESERVED) { JD.ui.toast(`「${RESERVED}」是系统分组名，换一个吧`, 'err'); return; }
    if (JD.shelves.exists(name)) { JD.ui.toast('已经有同名书架了', 'err'); return; }

    const s = JD.shelves.add(name);
    for (const b of list) {
      const meta = await JD.db.getMeta(b.id);
      if (meta) { meta.shelfId = s.id; await JD.db.saveMeta(meta); }
    }
    await refresh();
    JD.ui.toast(`已创建书架「${s.name}」，搬入 ${list.length} 本`);
  }

  async function uncatMoveAll(shelfId) {
    const list = uncatBooks();
    const s = JD.shelves.get(shelfId);
    if (!s || !list.length) return;
    for (const b of list) {
      const meta = await JD.db.getMeta(b.id);
      if (meta) { meta.shelfId = s.id; await JD.db.saveMeta(meta); }
    }
    if (s.collapsed) JD.shelves.setCollapsed(s.id, false);
    await refresh();
    JD.ui.toast(`已把 ${list.length} 本书归入「${s.name}」`);
  }

  async function uncatDeleteAll() {
    const list = uncatBooks();
    if (!list.length) return;
    const yes = await JD.ui.confirm(
      `「未分类」里的 ${list.length} 本书会被彻底删除，本地 PDF、阅读进度和笔记一起清掉，无法恢复。` +
      '只是想整理的话，可以先「改名成书架」或「全部归入其他书架」。',
      { title: '删除未分类里的书', okText: `删除 ${list.length} 本`, danger: true }
    );
    if (!yes) return;
    for (const b of list) {
      await JD.db.removeBook(b.id);
      JD.progress.remove(b.id);
      JD.notes.removeByBook(b.id);
    }
    await refresh();
    await updateStorage();
    JD.ui.toast(`已删除 ${list.length} 本书`);
  }

  function showUncatMenu(anchor) {
    const list = uncatBooks();
    const shelves = JD.shelves.list();
    const items = [
      { label: '重命名…（转为独立书架）', onClick: uncatToShelf },
    ];
    if (shelves.length) {
      items.push({
        label: '全部归入其他书架…',
        onClick: () => {
          setTimeout(() => {
            JD.ui.menu(anchor, shelves.map(s => ({
              label: s.name,
              onClick: () => uncatMoveAll(s.id),
            })));
          }, 0);
        },
      });
    }
    items.push({
      label: `删除这里的 ${list.length} 本书`,
      danger: true,
      onClick: uncatDeleteAll,
    });
    JD.ui.menu(anchor, items);
  }

  /* ---------- 书架渲染 ---------- */
  function sortList(list) {
    const sort = JD.settings.get('sort');
    const stamp = b => { const p = JD.progress.get(b.id); return p ? p.at || 0 : 0; };
    if (sort === 'recent') list.sort((a, b) => stamp(b) - stamp(a) || b.addedAt - a.addedAt);
    else if (sort === 'added') list.sort((a, b) => b.addedAt - a.addedAt);
    else list.sort((a, b) => a.title.localeCompare(b.title, 'zh-Hans-CN'));
    return list;
  }

  function visibleBooks() {
    let list = books.slice();
    if (keyword) {
      const k = keyword.toLowerCase();
      list = list.filter(b => b.title.toLowerCase().includes(k) || (b.fileName || '').toLowerCase().includes(k));
    }
    return sortList(list);
  }

  function sgAction(cls, title, path) {
    const b = document.createElement('button');
    b.className = 'sg-btn ' + cls;
    b.title = title;
    b.setAttribute('aria-label', title);
    b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${path}</svg>`;
    return b;
  }

  function toggleGroup(el, o) {
    const now = !el.classList.contains('collapsed');
    el.classList.toggle('collapsed', now);
    const head = el.querySelector('.sg-head');
    if (head) head.setAttribute('aria-expanded', now ? 'false' : 'true');
    if (o.uncat) JD.settings.set({ uncatCollapsed: now });
    else if (o.id) JD.shelves.setCollapsed(o.id, now);
  }

  /* 一个可折叠的书架分组：头部始终可见，展开时显示书籍网格 */
  function groupEl(o) {
    const el = document.createElement('section');
    el.className = 'shelf-group'
      + (o.collapsed ? ' collapsed' : '')
      + (o.search ? ' is-search' : '');
    if (o.id) el.dataset.shelf = o.id;

    const head = document.createElement('header');
    head.className = 'sg-head';
    if (!o.search) {
      head.setAttribute('role', 'button');
      head.setAttribute('aria-expanded', o.collapsed ? 'false' : 'true');
      head.tabIndex = 0;
    }
    head.innerHTML = `
      <span class="sg-caret"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9.5l6 6 6-6"/></svg></span>
      <span class="sg-name">${esc(o.name)}</span>
      <span class="sg-count">${o.books.length}</span>
      <span class="sg-line"></span>
      <span class="sg-actions"></span>`;

    const actions = head.querySelector('.sg-actions');

    if (o.id) {
      const add = sgAction('sg-add', '添加 PDF 到这个书架', '<path d="M12 5v14M5 12h14"/>');
      add.addEventListener('click', e => { e.stopPropagation(); pickFiles(o.id); });
      actions.appendChild(add);

      const more = sgAction('sg-more', '书架操作',
        '<circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/>');
      more.addEventListener('click', e => {
        e.stopPropagation();
        const s = JD.shelves.get(o.id);
        if (s) showShelfMenu(more, s);
      });
      actions.appendChild(more);
    }

    if (!o.search) {
      head.addEventListener('click', e => {
        if (e.target.closest('.sg-actions')) return;
        toggleGroup(el, o);
      });
      head.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleGroup(el, o); }
      });
    }

    // 「未分类」不是真的书架，但也要能改名 / 归类 / 删除，否则这就成了一个动不了的分组
    if (o.uncat) {
      const more = sgAction('sg-more', '未分类操作',
        '<circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/>');
      more.addEventListener('click', e => { e.stopPropagation(); showUncatMenu(more); });
      actions.appendChild(more);
    }

    const body = document.createElement('div');
    body.className = 'sg-body';

    if (o.books.length) {
      const g = document.createElement('div');
      g.className = 'grid';
      o.books.forEach(b => g.appendChild(bookCard(b)));
      body.appendChild(g);
    } else {
      const hint = document.createElement('p');
      hint.className = 'sg-hint';
      hint.textContent = '这个书架还空着 — 点右上角的 ＋ 添加 PDF，或用书卡菜单里的「移动到书架」把书归进来。';
      body.appendChild(hint);
    }

    el.appendChild(head);
    el.appendChild(body);
    return el;
  }

  function render() {
    const list = visibleBooks();
    const shelves = JD.shelves.list();

    shelfTotal.textContent = books.length
      ? `${books.length} 本${shelves.length ? ` · ${shelves.length} 个书架` : ''}`
      : '';

    shelfGroups.innerHTML = '';

    const nothing = books.length === 0;
    const noMatch = !nothing && list.length === 0;

    if (nothing || noMatch) {
      shelfGroups.hidden = true;
      emptyBox.classList.add('show');
      const h2 = emptyBox.querySelector('h2');
      const p = emptyBox.querySelector('p');
      const btn = emptyBox.querySelector('button');
      if (nothing) {
        h2.textContent = '书架还是空的';
        p.innerHTML = '点右上角「添加 PDF」，或把 PDF 文件直接拖进这个页面。<br>书籍只保存在你自己的浏览器里，不上传任何服务器。';
        btn.hidden = false;
      } else {
        h2.textContent = '没有匹配的书';
        p.textContent = `全部书架里都没有包含「${keyword}」的书名，换个关键词试试。`;
        btn.hidden = true;
      }
      return;
    }

    emptyBox.classList.remove('show');
    shelfGroups.hidden = false;

    const frag = document.createDocumentFragment();

    // 还没有任何自定义书架时，保持原来的平铺网格
    if (!keyword && !shelves.length) {
      const g = document.createElement('div');
      g.className = 'grid';
      list.forEach(b => g.appendChild(bookCard(b)));
      frag.appendChild(g);
      shelfGroups.appendChild(frag);
      return;
    }

    if (keyword) {
      // 搜索跨书架进行，结果集中展示，不受折叠状态影响
      frag.appendChild(groupEl({ name: '搜索结果', books: list, search: true }));
    } else {
      shelves.forEach(s => {
        frag.appendChild(groupEl({
          id: s.id,
          name: s.name,
          books: list.filter(b => b.shelfId === s.id),
          collapsed: !!s.collapsed,
        }));
      });

      const uncat = list.filter(b => !b.shelfId || !JD.shelves.get(b.shelfId));
      if (uncat.length) {
        frag.appendChild(groupEl({
          name: '未分类',
          books: uncat,
          uncat: true,
          collapsed: !!JD.settings.get('uncatCollapsed'),
        }));
      }
    }

    shelfGroups.appendChild(frag);
  }

  /* ---------- 首页渲染 ---------- */
  function renderHome() {
    const list = recentSorted();
    const top = list[0];

    if (!top) {
      hero.hidden = true;
      recentHead.hidden = true;
      homeGrid.hidden = true;
      homeEmpty.classList.add('show');
      return;
    }

    homeEmpty.classList.remove('show');
    hero.hidden = false;

    const prog = JD.progress.get(top.id);
    const pct = prog ? Math.round(prog.pct || 0) : 0;
    const started = !!(prog && prog.page > 1);

    hero.dataset.id = top.id;
    heroCover.innerHTML = top.cover
      ? `<img src="${top.cover}" alt="" draggable="false">`
      : `<div class="fallback">${esc(top.title.slice(0, 4))}</div>`;
    heroKicker.textContent = started ? '继续阅读' : '开始阅读';
    heroTitle.textContent = top.title;
    heroMeta.textContent = started
      ? `上次读到第 ${prog.page} / ${top.pages} 页 · ${fmtDate(prog.at)}`
      : `${top.pages} 页 · ${fmtDate(top.addedAt)} 加入`;
    heroBar.style.width = JD.util.clamp(pct, 0, 100) + '%';
    heroGhost.textContent = started ? pct + '%' : '';
    heroGhost.hidden = !started;
    $('#heroBtn').textContent = started ? '继续阅读' : '开始阅读';

    // 首项已单独展示，列表里放剩下的书
    const rest = list.slice(1);
    recentHead.hidden = rest.length === 0;
    homeGrid.hidden = rest.length === 0;
    recentCount.textContent = books.length > 1 ? `共 ${books.length} 本` : '';

    homeGrid.innerHTML = '';
    const frag = document.createDocumentFragment();
    rest.forEach(b => frag.appendChild(bookCard(b, { home: true })));
    homeGrid.appendChild(frag);
  }

  async function refresh() {
    books = await JD.db.listBooks();
    books.sort((a, b) => b.addedAt - a.addedAt);
    render();
    renderHome();
    syncSortSeg();
    if (JD.notesPage) JD.notesPage.updateBadge();
  }

  async function updateStorage() {
    const est = await JD.db.usage();
    const count = books.length;
    if (!est) {
      storageInfo.textContent = count ? `书架共 ${count} 本` : '书架为空';
      return;
    }
    const free = Math.max(0, est.quota - est.used);
    storageInfo.textContent = count
      ? `书架 ${count} 本 · 本站已用 ${fmtBytes(est.used)} · 浏览器剩余 ${fmtBytes(free)}`
      : '书架为空 · 浏览器剩余 ' + fmtBytes(free);
  }

  function syncSortSeg() {
    const sort = JD.settings.get('sort');
    $('#sortSeg').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.sort === sort));
  }

  /* ---------- 事件 ---------- */
  function pickFiles(shelfId) {
    pendingShelfId = shelfId || '';
    fileInput.click();
  }

  function init() {
    document.querySelectorAll('[data-add]').forEach(b => {
      // 顶部的「添加 PDF」不指定书架，导入后落在「未分类」
      b.addEventListener('click', () => { pendingShelfId = ''; fileInput.click(); });
    });

    const btnNewShelf = $('#btnNewShelf');
    if (btnNewShelf) btnNewShelf.addEventListener('click', () => createShelf());

    fileInput.addEventListener('change', () => {
      // 先把文件列表复制成数组，再清空 input，否则部分浏览器会把待读的文件一起清掉
      const files = Array.from(fileInput.files || []);
      const target = pendingShelfId;
      pendingShelfId = '';
      fileInput.value = '';
      if (files.length) importFiles(files, target);
    });

    hero.addEventListener('click', () => {
      if (hero.dataset.id) JD.app.openBook(hero.dataset.id);
    });

    document.querySelectorAll('[data-goto]').forEach(b => {
      b.addEventListener('click', () => JD.app.goTab(b.dataset.goto));
    });

    $('#searchInput').addEventListener('input', JD.util.debounce(e => {
      keyword = e.target.value.trim();
      render();
    }, 120));

    $('#sortSeg').addEventListener('click', e => {
      const btn = e.target.closest('button[data-sort]');
      if (!btn) return;
      JD.settings.set({ sort: btn.dataset.sort });
      syncSortSeg();
      render();
    });

    // 拖拽导入
    let dragDepth = 0;
    window.addEventListener('dragenter', e => {
      if (!e.dataTransfer || !Array.from(e.dataTransfer.types || []).includes('Files')) return;
      dragDepth++;
      dropzone.classList.add('on');
    });
    window.addEventListener('dragover', e => {
      if (e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files')) e.preventDefault();
    });
    window.addEventListener('dragleave', () => {
      dragDepth = Math.max(0, dragDepth - 1);
      if (!dragDepth) dropzone.classList.remove('on');
    });
    window.addEventListener('drop', e => {
      if (!e.dataTransfer) return;
      const files = e.dataTransfer.files;
      if (!files || !files.length) return;
      e.preventDefault();
      dragDepth = 0;
      dropzone.classList.remove('on');
      if ($('#viewReader').hidden === false) return; // 阅读中不接收拖拽
      importFiles(files);
    });

    window.addEventListener('jd:progress', () => {
      if ($('#viewShelf').hidden) return;
      render();
      renderHome();
    });
  }

  JD.shelf = { init, refresh, importFiles, updateStorage, render, renderHome, recentSorted };
})();
