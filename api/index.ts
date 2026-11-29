import type { IncomingMessage, ServerResponse } from 'http';
import { createApiApp } from '../server.js';

const app = createApiApp();

export default function handler(req: IncomingMessage, res: ServerResponse) {
  const rawUrl = req.url || '/api';
  try {
    const parsed = new URL(rawUrl, 'http://localhost');
    if (parsed.searchParams.has('__api_path')) {
      const subPath = parsed.searchParams.getAll('__api_path').join('/').replace(/^\/+/, '');
      parsed.searchParams.delete('__api_path');
      const qs = parsed.searchParams.toString();
      const basePath = subPath ? `/api/${subPath}` : '/api';
      req.url = qs ? `${basePath}?${qs}` : basePath;
    } else if (parsed.pathname === '/api/index' || !parsed.pathname.startsWith('/api')) {
      const fwdHeader =
        (typeof req.headers['x-vercel-forwarded-url'] === 'string' && req.headers['x-vercel-forwarded-url']) ||
        (typeof req.headers['x-forwarded-uri'] === 'string' && req.headers['x-forwarded-uri']) ||
        (typeof req.headers['x-invoke-path'] === 'string' && req.headers['x-invoke-path']) ||
        '';
      if (fwdHeader) {
        const fwdParsed = new URL(fwdHeader, 'http://localhost');
        if (fwdParsed.pathname.startsWith('/api') && fwdParsed.pathname !== '/api/index') {
          req.url = `${fwdParsed.pathname}${parsed.search || fwdParsed.search}`;
          return app(req as Parameters<typeof app>[0], res as Parameters<typeof app>[1]);
        }
      }
      if (!parsed.pathname.startsWith('/api')) {
        const cleanPath = parsed.pathname.startsWith('/') ? `/api${parsed.pathname}` : `/api/${parsed.pathname}`;
        req.url = `${cleanPath}${parsed.search}`;
      }
    }
  } catch {
    if (!rawUrl.startsWith('/api')) {
      req.url = rawUrl.startsWith('/') ? `/api${rawUrl}` : `/api/${rawUrl}`;
    }
  }
  return app(req as Parameters<typeof app>[0], res as Parameters<typeof app>[1]);
}
