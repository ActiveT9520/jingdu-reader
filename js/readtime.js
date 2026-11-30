/* 每日阅读时长 —— 按天累计秒数，存在 localStorage
   规则：阅读器打开、页面在前台才计时；超过 5 分钟没有任何操作自动暂停，
   避免「开着忘了关」也被算成阅读。只记整数秒，一天的记录不到 40 字节。 */
(function () {
  'use strict';
  const JD = window.JD = window.JD || {};

  const KEY = 'jingdu.readtime.v1';
  const KEEP_DAYS = 120;      // 只保留最近 120 天，超出的丢掉
  const IDLE_MS = 5 * 60000;  // 5 分钟无操作即视为离开
  const TICK_MS = 5000;
  const FLUSH_MS = 15000;
  const DAY_MIN = 60;         // 当天满 1 分钟才算「读过这一天」

  const pad = n => String(n).padStart(2, '0');
  const keyOf = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  function keyAt(offset) {
    const d = new Date();
    d.setDate(d.getDate() + (offset || 0));
    return keyOf(d);
  }

  /* ---------- 存储 ---------- */
  let days = {};
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || '{}');
    const src = raw && typeof raw === 'object' ? (raw.days && typeof raw.days === 'object' ? raw.days : raw) : {};
    Object.keys(src).forEach(k => {
      const v = Math.round(Number(src[k]));
      if (/^\d{4}-\d{2}-\d{2}$/.test(k) && isFinite(v) && v > 0) days[k] = v;
    });
  } catch (e) { days = {}; }

  function prune() {
    const keys = Object.keys(days).sort();
    while (keys.length > KEEP_DAYS) delete days[keys.shift()];
  }

  function save() {
    prune();
    try { localStorage.setItem(KEY, JSON.stringify({ v: 1, days })); } catch (e) {}
  }

  function addSeconds(sec) {
    if (!(sec > 0)) return;
    const k = keyAt(0);
    days[k] = (days[k] || 0) + sec;
    save();
  }

  /* ---------- 查询 ---------- */
  function todaySec() { return days[keyAt(0)] || 0; }

  function weekSec() {
    let sum = 0;
    for (let i = 0; i < 7; i++) sum += days[keyAt(-i)] || 0;
    return sum;
  }

  function last7() {
    const out = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const k = keyOf(d);
      out.push({ key: k, sec: days[k] || 0, day: d.getDate(), today: i === 0 });
    }
    return out;
  }

  /* 连续天数：今天还没读就从昨天往前数，读过的这一天不断签 */
  function streak() {
    let n = 0;
    let start = todaySec() >= DAY_MIN ? 0 : -1;
    for (let i = start; i > -400; i--) {
      if ((days[keyAt(i)] || 0) >= DAY_MIN) n++;
      else break;
    }
    return n;
  }

  /* ---------- 计时 ---------- */
  let running = false;
  let timer = 0;
  let acc = 0;          // 还没写盘的毫秒
  let last = 0;         // 上一次采样时间
  let lastAct = 0;      // 最后一次用户操作

  function touch() { lastAct = Date.now(); }

  function sample() {
    const now = Date.now();
    if (!last) { last = now; return; }
    let d = now - last;
    last = now;
    if (d < 0) d = 0;
    if (d > TICK_MS * 3) d = TICK_MS;        // 息屏/后台回来，别把断档算进去
    if (!running || document.hidden) return;
    if (now - lastAct > IDLE_MS) return;     // 太久没动，暂停累计
    acc += d;
    if (acc >= FLUSH_MS) flush();
  }

  function flush() {
    const sec = Math.round(acc / 1000);
    acc = 0;
    if (sec > 0) addSeconds(sec);
  }

  function start() {
    if (running) return;
    running = true;
    acc = 0;
    last = Date.now();
    touch();
    clearInterval(timer);
    timer = setInterval(sample, TICK_MS);
  }

  function stop() {
    if (!running) return;
    sample();
    running = false;
    clearInterval(timer);
    timer = 0;
    flush();
    last = 0;
    if (JD.readTime) JD.readTime.paint();
  }

  ['pointerdown', 'touchstart', 'wheel', 'keydown', 'scroll'].forEach(ev => {
    document.addEventListener(ev, touch, { passive: true, capture: true });
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { sample(); flush(); }
    else if (running) { last = Date.now(); touch(); }
  });
  window.addEventListener('pagehide', () => { if (running) { sample(); flush(); } });

  /* ---------- 显示 ---------- */
  function fmt(sec) {
    if (sec > 0 && sec < 60) return { num: sec, unit: '秒' };   // 刚开卷不至于显示成 0
    return { num: Math.floor(sec / 60), unit: '分钟' };
  }

  function paint() {
    const card = document.getElementById('rtCard');
    if (!card) return;
    const t = fmt(todaySec());

    const num = document.getElementById('rtNum');
    const unit = document.getElementById('rtUnit');
    if (num) num.textContent = t.num;
    if (unit) unit.textContent = t.unit;

    const st = streak();
    const chip = document.getElementById('rtStreak');
    if (chip) {
      chip.hidden = st < 2;
      chip.textContent = '连续 ' + st + ' 天';
    }

    const bars = document.getElementById('rtBars');
    if (bars) {
      const list = last7();
      const peak = Math.max(1800, ...list.map(x => x.sec));  // 半小时打满，太小的日子也有高度
      bars.innerHTML = list.map(x => {
        const h = x.sec > 0 ? Math.max(10, Math.round(Math.min(1, x.sec / peak) * 100)) : 8;
        const label = x.sec >= 60 ? Math.floor(x.sec / 60) + ' 分钟' : (x.sec > 0 ? '不到 1 分钟' : '没有阅读');
        return `<i class="${x.today ? 'on' : ''}" style="height:${h}%" title="${x.key} · ${label}"></i>`;
      }).join('');
    }

    card.setAttribute('aria-label', `今日阅读 ${t.num} ${t.unit}，近 7 天共 ${Math.floor(weekSec() / 60)} 分钟`);
  }

  JD.readTime = { start, stop, paint, todaySec, weekSec, streak, last7, addSeconds };
})();
