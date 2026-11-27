/* 极简静态服务器：node server.js [端口] */
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { exec } = require('child_process');

const ROOT = __dirname;
const PORT = Number(process.argv[2] || process.env.PORT || 8788);
const OPEN = !process.argv.includes('--no-open');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.pdf': 'application/pdf',
  '.bcmap': 'application/octet-stream',
  '.ttf': 'font/ttf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.pfb': 'application/octet-stream',
};

const server = http.createServer((req, res) => {
  let urlPath;
  try {
    urlPath = decodeURIComponent(req.url.split('?')[0]);
  } catch (e) {
    res.writeHead(400); res.end('Bad Request'); return;
  }
  if (urlPath === '/' || urlPath === '') urlPath = '/index.html';

  const filePath = path.join(ROOT, path.normalize(urlPath).replace(/^(\.\.[/\\])+/, ''));
  if (!filePath.startsWith(ROOT)) {
    res.writeHead(403); res.end('Forbidden'); return;
  }

  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('404 Not Found: ' + urlPath);
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    const type = MIME[ext] || 'application/octet-stream';
    const cache = (ext === '.html' || ext === '.js' || ext === '.css') ? 'no-cache' : 'public, max-age=86400';
    res.writeHead(200, {
      'Content-Type': type,
      'Content-Length': stat.size,
      'Cache-Control': cache,
    });
    fs.createReadStream(filePath).pipe(res);
  });
});

// 探测某个端口上是否已经跑着本程序
function probeRunning(port, cb) {
  const req = http.get({ host: '127.0.0.1', port, path: '/', timeout: 2500 }, res => {
    let body = '';
    res.setEncoding('utf8');
    res.on('data', c => { if (body.length < 4096) body += c; });
    res.on('end', () => cb(res.statusCode === 200 && /静读/.test(body)));
  });
  req.on('timeout', () => { req.destroy(); cb(false); });
  req.on('error', () => cb(false));
}

server.on('error', err => {
  if (err.code === 'EADDRINUSE') {
    probeRunning(PORT, alive => {
      const url = `http://localhost:${PORT}`;
      if (alive) {
        console.log('');
        console.log('  静读已经在运行了，正在为你打开浏览器：' + url);
        console.log('  要重启的话，先关掉之前那个黑色窗口。');
        console.log('');
        if (OPEN && process.platform === 'win32') exec(`start "" "${url}"`);
        process.exit(2); // 2 = 已在运行，交给启动脚本显示友好提示
      }
      console.error('');
      console.error(`  端口 ${PORT} 被其它程序占用了，无法启动。`);
      console.error(`  可以换个端口试试：node server.js 8789`);
      console.error('');
      process.exit(1);
    });
  } else {
    console.error(err);
    process.exit(1);
  }
});

server.listen(PORT, '0.0.0.0', () => {
  const url = `http://localhost:${PORT}`;
  console.log('');
  console.log('  静读 · 本地 PDF 书房已启动');
  console.log('  ─────────────────────────────');
  console.log('  本机访问：' + url);
  const ips = [];
  Object.values(os.networkInterfaces()).forEach(list => {
    (list || []).forEach(i => {
      if (i.family === 'IPv4' && !i.internal) ips.push(i.address);
    });
  });
  ips.forEach(ip => console.log(`  手机访问：http://${ip}:${PORT}   （需同一 Wi-Fi）`));
  console.log('');
  console.log('  按 Ctrl+C 停止服务');
  console.log('');

  if (OPEN && process.platform === 'win32') {
    exec(`start "" "${url}"`);
  }
});
