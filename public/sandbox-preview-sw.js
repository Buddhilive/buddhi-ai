/**
 * Dedicated Service Worker for Buddhi AI Browser WebContainer live previews.
 * Registered under scope `/sandbox-preview/` (excluded from Angular's ngsw-config.json)
 * so it never collides with `ngsw-worker.js`.
 *
 * Phase 1: Handles lifecycle activation, health checks, and port registration.
 * Phase 2: Proxies `/sandbox-preview/<projectId>/*` requests over MessageChannel
 *          to the WebContainer virtual Node `http.Server`.
 */

const PREVIEW_PREFIX = '/sandbox-preview/';

/** @type {Map<string, MessagePort>} */
const projectPorts = new Map();

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || typeof data !== 'object') return;

  if (data.type === 'registerProjectPort' && typeof data.projectId === 'string' && event.ports[0]) {
    projectPorts.set(data.projectId, event.ports[0]);
    event.ports[0].start();
    if (event.source && 'postMessage' in event.source) {
      event.source.postMessage({ type: 'projectPortRegistered', projectId: data.projectId });
    }
    return;
  }

  if (data.type === 'unregisterProjectPort' && typeof data.projectId === 'string') {
    const existing = projectPorts.get(data.projectId);
    if (existing) {
      existing.close();
      projectPorts.delete(data.projectId);
    }
    return;
  }

  if (data.type === 'ping' && event.ports[0]) {
    event.ports[0].postMessage({ type: 'pong', scope: self.registration.scope });
  }
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (!url.pathname.startsWith(PREVIEW_PREFIX)) {
    return;
  }

  const remainder = url.pathname.slice(PREVIEW_PREFIX.length);
  const slashIndex = remainder.indexOf('/');
  const projectId = slashIndex === -1 ? remainder : remainder.slice(0, slashIndex);
  const targetPath = slashIndex === -1 ? '/' : remainder.slice(slashIndex);

  if (!projectId) {
    event.respondWith(
      new Response('Missing WebContainer projectId in preview URL.', {
        status: 400,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      }),
    );
    return;
  }

  const port = projectPorts.get(projectId);
  if (!port) {
    event.respondWith(
      new Response(
        `<!doctype html><html><body style="font-family:system-ui;padding:24px;color:#e5e7eb;background:#0b0f19">` +
          `<h3>WebContainer Preview Idle</h3>` +
          `<p>No active dev server is registered for project <code>${projectId}</code> (path: <code>${targetPath}</code>).</p>` +
          `</body></html>`,
        {
          status: 503,
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        },
      ),
    );
    return;
  }

  event.respondWith(proxyRequestToWebContainer(port, event.request, targetPath + url.search));
});

/**
 * Forward an HTTP request over MessageChannel to the WebContainer virtual http.Server.
 * @param {MessagePort} port
 * @param {Request} request
 * @param {string} targetUrl
 * @returns {Promise<Response>}
 */
async function proxyRequestToWebContainer(port, request, targetUrl) {
  const requestId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  /** @type {Record<string, string>} */
  const headers = {};
  request.headers.forEach((value, key) => {
    headers[key] = value;
  });

  const hasBody = request.method !== 'GET' && request.method !== 'HEAD';
  const bodyBuffer = hasBody ? await request.arrayBuffer() : null;

  return new Promise((resolve) => {
    const channel = new MessageChannel();
    const timeoutId = setTimeout(() => {
      channel.port1.close();
      resolve(
        new Response('WebContainer virtual server timed out.', {
          status: 504,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        }),
      );
    }, 30_000);

    channel.port1.onmessage = (msgEvent) => {
      clearTimeout(timeoutId);
      const res = msgEvent.data || {};
      const status = typeof res.status === 'number' ? res.status : 200;
      const resHeaders = new Headers(res.headers || {});
      resHeaders.set('Cross-Origin-Embedder-Policy', 'credentialless');
      resHeaders.set('Cross-Origin-Resource-Policy', 'same-origin');
      resolve(new Response(res.body ?? null, { status, headers: resHeaders }));
    };

    const transfer = [channel.port2];
    if (bodyBuffer) {
      transfer.push(bodyBuffer);
    }

    port.postMessage(
      {
        type: 'httpRequest',
        requestId,
        method: request.method,
        url: targetUrl,
        headers,
        body: bodyBuffer,
      },
      transfer,
    );
  });
}
