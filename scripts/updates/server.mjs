import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';

export const startUpdateServer = async ({ root, port = 18765, prefix = '/', host = '127.0.0.1' }) => {
  const directory = await realpath(root);
  if (!prefix.startsWith('/') || !prefix.endsWith('/')) throw new Error('INVALID_SERVER_PREFIX');
  const server = createServer((request, response) => {
    const respond = (status) => { response.writeHead(status, { 'Cache-Control': 'no-store' }); response.end(); };
    void (async () => {
      if (!['GET', 'HEAD'].includes(request.method)) { respond(405); return; }
      const encodedPath = (request.url ?? '').split('?')[0];
      let path;
      try { path = decodeURIComponent(encodedPath); } catch { respond(404); return; }
      if (!path.startsWith(prefix) || path.includes('\\') || path.includes('\0') || path.split('/').some((part) => part.startsWith('.'))) { respond(404); return; }
      const relative = path.slice(prefix.length);
      const isIcon = relative === 'formelier.ico';
      const allowed = /^(darwin\/(arm64|x64)|win32\/x64)\/(latest\.json|releases\/\d+\.\d+\.\d+\/[^/]+)$/u.test(relative);
      if (!isIcon && (!allowed || !['.json', '.zip', '.nupkg', '.exe'].includes(extname(relative)) && !relative.endsWith('/RELEASES') && !relative.endsWith('/SHA256SUMS'))) { respond(404); return; }
      const file = await realpath(resolve(directory, relative)).catch(() => null);
      if (!file || !file.startsWith(`${directory}${sep}`)) { respond(404); return; }
      const info = await stat(file);
      if (!info.isFile()) { respond(404); return; }
      const type = isIcon ? 'image/x-icon' : relative.endsWith('.json') ? 'application/json' : relative.endsWith('/RELEASES') || relative.endsWith('/SHA256SUMS') ? 'text/plain' : 'application/octet-stream';
      response.writeHead(200, { 'Content-Type': type, 'Content-Length': info.size, 'Cache-Control': isIcon || relative.endsWith('/latest.json') ? 'no-store' : 'public, max-age=31536000, immutable' });
      if (request.method === 'HEAD') response.end();
      else await pipeline(createReadStream(file), response);
    })().catch(() => { if (!response.headersSent) respond(500); else response.destroy(); });
  });
  await new Promise((resolveStart, reject) => { server.once('error', reject); server.listen(port, host, resolveStart); });
  const address = server.address();
  return { url: `http://${host.includes(':') ? `[${host}]` : host}:${address.port}${prefix}`, close: () => new Promise((done, reject) => { server.close((error) => error ? reject(error) : done()); server.closeAllConnections(); }) };
};
