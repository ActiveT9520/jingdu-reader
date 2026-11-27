/* PDF 引擎按需加载：首屏不再等待 312KB 的 pdf.js */
(function () {
  'use strict';
  const JD = window.JD = window.JD || {};
  let loading = null;

  JD.loadPdf = function () {
    if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
    if (loading) return loading;
    loading = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'vendor/pdf.min.js';
      s.async = true;
      s.onload = () => {
        if (!window.pdfjsLib) { loading = null; reject(new Error('PDF 引擎未就绪')); return; }
        window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js';
        resolve(window.pdfjsLib);
      };
      s.onerror = () => {
        loading = null;
        reject(new Error('PDF 引擎加载失败，请检查网络'));
      };
      document.head.appendChild(s);
    });
    return loading;
  };

  /* 空闲时提前把引擎取下来，用户真去开书时就不用等 */
  JD.prefetchPdf = function () {
    const run = () => { JD.loadPdf().catch(() => {}); };
    if ('requestIdleCallback' in window) {
      requestIdleCallback(run, { timeout: 3000 });
    } else {
      setTimeout(run, 1200);
    }
  };
})();
