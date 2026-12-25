import http from 'node:http';
import { pathToFileURL } from 'node:url';
import * as cronHandler from '../api/cron.js';
import * as interactionsHandler from '../api/interactions.js';

const routes = {
  '/api/cron': cronHandler,
  '/api/interactions': interactionsHandler
};

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export function createDevServer() {
  return http.createServer(async (req, res) => {
    const host = req.headers.host || 'localhost';
    const url = new URL(req.url || '/', `http://${host}`);
    const route = routes[url.pathname];

    if (!route) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          error: 'Not Found',
          endpoints: ['GET /api/interactions', 'POST /api/interactions', 'GET /api/cron']
        })
      );
      return;
    }

    const method = (req.method || 'GET').toUpperCase();
    const handler = route[method];

    if (!handler) {
      res.writeHead(405, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: `Method ${method} Not Allowed` }));
      return;
    }

    try {
      const hasBody = method !== 'GET' && method !== 'HEAD';
      const bodyBuffer = hasBody ? await readBody(req) : undefined;
      const webRequest = new Request(url, {
        method,
        headers: req.headers,
        body: hasBody ? bodyBuffer : undefined
      });

      const webResponse = await handler(webRequest);
      const responseHeaders = Object.fromEntries(webResponse.headers.entries());
      const responseBuffer = Buffer.from(await webResponse.arrayBuffer());

      res.writeHead(webResponse.status, responseHeaders);
      res.end(responseBuffer);
    } catch (err) {
      console.error(`[dev] ${method} ${url.pathname} error:`, err);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
    }
  });
}

const isMain =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMain) {
  const port = Number(process.env.PORT || 3000);
  const autoPoll = process.argv.includes('--auto');
  const server = createDevServer();

  server.listen(port, () => {
    console.log(`🚀 Petit Planet Bot local server đang chạy tại http://localhost:${port}`);
    console.log(`   - GET  http://localhost:${port}/api/interactions`);
    console.log(`   - POST http://localhost:${port}/api/interactions`);
    console.log(`   - GET  http://localhost:${port}/api/cron?dryRun=1`);

    if (autoPoll) {
      const runAutoCycle = async () => {
        try {
          const res = await fetch(`http://127.0.0.1:${port}/api/cron`, {
            headers: process.env.CRON_SECRET
              ? { Authorization: `Bearer ${process.env.CRON_SECRET}` }
              : {}
          });
          const data = await res.json();
          const waitMins = data.nextIntervalMinutes || data.remainingMinutes || 15;
          console.log(
            `[${new Date().toLocaleTimeString('vi-VN')}] Auto-poll:`,
            JSON.stringify(data)
          );
          setTimeout(runAutoCycle, waitMins * 60 * 1000);
        } catch (err) {
          console.error('[auto-poll] Lỗi, thử lại sau 15 phút:', err.message);
          setTimeout(runAutoCycle, 15 * 60 * 1000);
        }
      };

      console.log('⏱️  Đã bật tự động quét luân phiên 15 phút → 30 phút → 15 phút → 30 phút');
      runAutoCycle();
    }
  });
}
