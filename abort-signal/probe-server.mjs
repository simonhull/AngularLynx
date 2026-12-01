// Probe server for the AbortSignal checks. No dependencies.
//   /slow?ms=3000   answers after ms; logs when the client goes away first
//   POST /report    logs the body
import { createServer } from 'node:http';
const port = Number(process.argv[2] ?? 8792);
const t0 = Date.now();
const log = (...a) => console.log(`[${Date.now() - t0}ms]`, ...a);
createServer((req, res) => {
  res.setHeader('access-control-allow-origin', '*');
  res.setHeader('access-control-allow-headers', '*');
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/report') {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => { console.log('REPORT', body); res.end('ok'); });
    return;
  }
  if (url.pathname === '/slow') {
    const ms = Number(url.searchParams.get('ms') ?? 3000);
    const tag = url.searchParams.get('tag') ?? '';
    log('GET /slow', tag);
    const timer = setTimeout(() => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ ok: true, tag })); log('answered', tag); }, ms);
    res.on('close', () => { if (!res.writableEnded) { clearTimeout(timer); log('CLIENT WENT AWAY', tag); } });
    return;
  }
  res.writeHead(404); res.end();
}).listen(port, () => log('listening', port));
