/* 笔记页：跨书的全部摘录 */
(function () {
  'use strict';
  const JD = window.JD;
  const $ = s => document.querySelector(s);
  const { esc, fmtDate } = JD.util;

  const listEl = $('#notesAll');
  const countEl = $('#allNoteCount');
  const badge = $('#tabNoteBadge');

  let bookMap = {};

  function updateBadge() {
    if (!badge) return;
    const n = JD.notes.all().length;
    badge.hidden = !n;
    badge.textContent = n > 99 ? '99+' : String(n);
  }

  async function loadBooks() {
    const books = await JD.db.listBooks();
    bookMap = {};
    books.forEach(b => { bookMap[b.id] = b; });
  }

  function groups() {
    const map = new Map();
    JD.notes.all().forEach(n => {
      if (!map.has(n.bookId)) map.set(n.bookId, []);
      map.get(n.bookId).push(n);
    });
    const rows = [];
    map.forEach((notes, bookId) => {
      notes.sort((a, b) => a.page - b.page || a.createdAt - b.createdAt);
      rows.push({
        bookId,
        book: bookMap[bookId] || null,
        notes,
        last: notes.reduce((m, n) => Math.max(m, n.createdAt || 0), 0),
      });
    });
    rows.sort((a, b) => b.last - a.last);
    return rows;
  }

  function emptyHTML() {
    return `
      <div class="notes-empty">
        <svg viewBox="0 0 24 24"><path d="M5 4h11l3 3v13H5z"/><path d="M8 10h8M8 14h5"/></svg>
        <div>还没有任何笔记或画框。<br>读书时点顶栏的画框按钮，在纸面上点一下就圈出一块红框；<br>选中正文里的文字可以复制，或点「记一条」摘录。所有书的记录都会汇总到这里。</div>
      </div>`;
  }

  function groupHTML(g) {
    const title = g.book ? g.book.title : '已删除的书';
    const cover = g.book && g.book.cover
      ? `<img src="${g.book.cover}" alt="" loading="lazy">`
      : `<span>${esc((title || '').slice(0, 3))}</span>`;
    return `
      <section class="note-group" data-book="${esc(g.bookId)}">
        <header class="note-group-head">
          <div class="ng-cover">${cover}</div>
          <div class="ng-info">
            <div class="ng-title" title="${esc(title)}">${esc(title)}</div>
            <div class="ng-sub">${g.notes.length} 条 · 最近 ${fmtDate(g.last)}</div>
          </div>
          ${g.book ? '<button class="btn btn-line btn-sm" data-open>打开</button>' : ''}
        </header>
        <div class="note-list"></div>
      </section>`;
  }

  function noteHTML(n) {
    const isHl = n.kind === 'highlight';
    return `
      <div class="note${isHl ? ' hl' : ''}" data-note="${esc(n.id)}">
        <div class="note-top">
          <button class="note-page" data-jump>第 ${n.page} 页</button>
          ${isHl ? `<i class="note-swatch" style="background:${esc(n.color || '#dc2626')}"></i><span class="note-kind">${n.quote ? '旧高亮' : '画框'}</span>` : ''}
          <span>${fmtDate(n.createdAt)}</span>
        </div>
        ${n.quote ? `<blockquote class="note-quote">${esc(n.quote)}</blockquote>` : ''}
        ${!n.quote && isHl && !n.text ? '<p class="note-text note-region">纸面上圈出的一个框</p>' : ''}
        ${n.text ? `<p class="note-text">${esc(n.text)}</p>` : ''}
        <div class="note-tools">
          <button data-jump-text>跳到这一页</button>
          <button data-del>删除</button>
        </div>
      </div>`;
  }

  async function render() {
    await loadBooks();
    const all = JD.notes.all();
    countEl.textContent = all.length ? `${all.length} 条` : '';
    updateBadge();

    if (!all.length) {
      listEl.innerHTML = emptyHTML();
      return;
    }

    listEl.innerHTML = '';
    groups().forEach(g => {
      const wrap = document.createElement('div');
      wrap.innerHTML = groupHTML(g);
      const sec = wrap.firstElementChild;

      if (g.book) {
        sec.querySelector('[data-open]').addEventListener('click', () => {
          JD.app.openBook(g.bookId);
        });
      }

      const box = sec.querySelector('.note-list');
      g.notes.forEach(n => {
        const tmp = document.createElement('div');
        tmp.innerHTML = noteHTML(n);
        const card = tmp.firstElementChild;

        const jump = () => {
          if (!g.book) { JD.ui.toast('这本书已被删除，无法跳转', 'err'); return; }
          JD.app.openBook(g.bookId, { startPage: n.page });
        };
        card.querySelectorAll('[data-jump]').forEach(b => b.addEventListener('click', jump));
        card.querySelector('[data-jump-text]').addEventListener('click', jump);

        card.querySelector('[data-del]').addEventListener('click', async () => {
          const yes = await JD.ui.confirm('删除这条笔记？删除后无法恢复。', { title: '删除笔记', okText: '删除', danger: true });
          if (!yes) return;
          JD.notes.remove(n.id);
          await render();
        });

        box.appendChild(card);
      });

      listEl.appendChild(sec);
    });
  }

  function markdown() {
    const stamp = new Date().toLocaleString('zh-CN');
    const lines = ['# 积极书房 · 全部读书笔记', '', `> 导出时间：${stamp}`, ''];
    groups().forEach(g => {
      const title = g.book ? g.book.title : '已删除的书';
      lines.push(`## ${title}`, '');
      g.notes.forEach(n => {
        lines.push(`### 第 ${n.page} 页`);
        if (n.quote) lines.push('', ...n.quote.split('\n').map(l => '> ' + l));
        if (n.text) lines.push('', n.text);
        lines.push('');
      });
    });
    return lines.join('\n');
  }

  function exportAll() {
    const all = JD.notes.all();
    if (!all.length) { JD.ui.toast('还没有笔记可导出', 'err'); return; }
    const blob = new Blob([markdown()], { type: 'text/markdown;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `积极书房-全部笔记-${new Date().toISOString().slice(0, 10)}.md`;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
    JD.ui.toast('已导出全部笔记');
  }

  function init() {
    $('#btnExportAll').addEventListener('click', exportAll);
    updateBadge();
  }

  JD.notesPage = { init, render, updateBadge, exportAll };
})();
