/* PDF 引擎加载：优先国内 CDN（手机跨境访问 GitHub Pages 常常只有几十 KB/s），
   逐个源回落，最后用本站自带的 vendor 文件兜底。 */
(function () {
  'use strict';
  const JD = window.JD = window.JD || {};

  const VER = '3.11.174';
  const NM = 'https://registry.npmmirror.com/pdfjs-dist/' + VER + '/files/build/';
  const NM_CDN = 'https://cdn.npmmirror.com/packages/pdfjs-dist/' + VER + '/files/build/';
  const JSD = 'https://fastly.jsdelivr.net/npm/pdfjs-dist@' + VER + '/build/';

  /* 顺序 = 优先级。timeout 是「整个脚本下载完」的上限，超时就换下一个源 */
  const SOURCES = [
    { name: 'npmmirror', js: NM + 'pdf.min.js', worker: NM + 'pdf.worker.min.js', timeout: 9000 },
    { name: 'npmmirror-cdn', js: NM_CDN + 'pdf.min.js', worker: NM_CDN + 'pdf.worker.min.js', timeout: 9000 },
    { name: 'jsdelivr', js: JSD + 'pdf.min.js', worker: JSD + 'pdf.worker.min.js', timeout: 9000 },
    { name: 'local', js: 'vendor/pdf.min.js', worker: 'vendor/pdf.worker.min.js', timeout: 30000 },
  ];

  const KEY = 'jdPdfSrc';
  let loading = null;
  let warm = null;

  function readIdx() {
    try {
      const v = parseInt(localStorage.getItem(KEY), 10);
      return v >= 0 && v < SOURCES.length ? v : 0;
    } catch (e) { return 0; }
  }
  function writeIdx(i) {
    try { localStorage.setItem(KEY, String(i)); } catch (e) { /* ignore */ }
  }

  /* 首次在这台设备上开书，需要真的下载引擎：给用户一句实话，别让他以为卡死 */
  JD.firstEngineLoad = (function () {
    try { return !localStorage.getItem('jdEngineOk'); } catch (e) { return false; }
  })();

  function inject(src, timeout) {
    return new Promise(function (resolve, reject) {
      const s = document.createElement('script');
      s.src = src;
      s.async = true;
      let settled = false;
      const timer = setTimeout(function () {
        if (settled) return;
        settled = true;
        try { s.remove(); } catch (e) { /* ignore */ }
        reject(new Error('timeout ' + src));
      }, timeout);
      s.onload = function () {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      };
      s.onerror = function () {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try { s.remove(); } catch (e) { /* ignore */ }
        reject(new Error('error ' + src));
      };
      document.head.appendChild(s);
    });
  }

  JD.loadPdf = function () {
    if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
    if (loading) return loading;

    const first = readIdx();
    const order = [first].concat(SOURCES.map(function (_, i) { return i; }).filter(function (i) { return i !== first; }));

    loading = (async function () {
      let lastErr = null;
      for (const idx of order) {
        const cfg = SOURCES[idx];
        try {
          await inject(cfg.js, cfg.timeout);
          if (!window.pdfjsLib || !window.pdfjsLib.getDocument) throw new Error('引擎未就绪：' + cfg.js);
          window.pdfjsLib.GlobalWorkerOptions.workerSrc = cfg.worker;
          JD.pdfSource = cfg;
          writeIdx(idx);
          try { localStorage.setItem('jdEngineOk', '1'); } catch (e) { /* ignore */ }
          return window.pdfjsLib;
        } catch (e) {
          lastErr = e;
          if (window.pdfjsLib && window.pdfjsLib.getDocument) {
            // 上一个源其实已经成功了，只是 onload 晚了
            window.pdfjsLib.GlobalWorkerOptions.workerSrc = cfg.worker;
            JD.pdfSource = cfg;
            return window.pdfjsLib;
          }
        }
      }
      loading = null;
      throw lastErr || new Error('PDF 引擎加载失败，请检查网络');
    })();

    return loading;
  };

  /* 提前把引擎与 worker 都取下来：用户还在看书架时就已经装好，点书即开。
     worker 有 350KB，比引擎还大，所以**两个并行下**，别串着等。 */
  JD.warmPdf = function () {
    if (warm) return warm;
    const guess = SOURCES[readIdx()];
    const workerPre = guess
      ? fetch(guess.worker, { mode: 'no-cors' }).catch(function () { return null; })
      : Promise.resolve(null);

    warm = Promise.all([JD.loadPdf().catch(function () { return null; }), workerPre])
      .then(function (r) {
        const lib = r[0];
        if (!lib) return null;
        const cfg = JD.pdfSource;
        // 引擎回落到了别的源，worker 也要跟着换
        if (cfg && guess && cfg.worker !== guess.worker) {
          return fetch(cfg.worker, { mode: 'no-cors' }).catch(function () { return null; });
        }
        return null;
      })
      .catch(function () { return null; });
    return warm;
  };

  /* 兼容旧调用名 */
  JD.prefetchPdf = JD.warmPdf;
})();
