import express, { type Request, type Response, type NextFunction } from 'express';
import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';
import zlib from 'zlib';
import { fileURLToPath } from 'url';
import { dispatchApiRequest } from './api/_router.ts';
import { buildSitemapXml } from './api/_sitemap.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.disable('x-powered-by');
app.set('trust proxy', 1);

// Lightweight iframe-safe HTTP security headers
app.use((_req: Request, res: Response, next: NextFunction) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-DNS-Prefetch-Control', 'on');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  next();
});

// Zero-dependency gzip compression for text/JSON/JS/CSS responses >= 1KB
app.use((req: Request, res: Response, next: NextFunction) => {
  const acceptEncoding = String(req.headers['accept-encoding'] || '');
  if (!acceptEncoding.includes('gzip') || req.method === 'HEAD') {
    next();
    return;
  }
  const origSend = res.send.bind(res);
  res.send = ((body?: unknown) => {
    if (res.headersSent || res.getHeader('Content-Encoding')) {
      return origSend(body);
    }
    const ct = String(res.getHeader('Content-Type') || '');
    const isCompressible =
      ct.includes('json') ||
      ct.includes('text/') ||
      ct.includes('javascript') ||
      ct.includes('svg') ||
      ct.includes('xml');
    if (!isCompressible) {
      return origSend(body);
    }
    const buf = Buffer.isBuffer(body)
      ? body
      : typeof body === 'string'
      ? Buffer.from(body, 'utf8')
      : null;
    if (!buf || buf.length < 1024) {
      return origSend(body);
    }
    const compressed = zlib.gzipSync(buf, { level: 6 });
    res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Vary', 'Accept-Encoding');
    res.setHeader('Content-Length', String(compressed.length));
    return origSend(compressed);
  }) as Response['send'];
  next();
});

app.use(express.json({ limit: '4mb' }));

app.use('/api', (req: Request, res: Response) => {
  void dispatchApiRequest(req, res);
});

app.get('/sitemap.xml', async (req: Request, res: Response) => {
  try {
    const xml = await buildSitemapXml(req);
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600, stale-while-revalidate=86400');
    res.status(200).send(xml);
  } catch {
    res.status(500).type('text/plain').send('Failed to generate sitemap');
  }
});

app.get('/robots.txt', (req: Request, res: Response) => {
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  const sitemapLine = host ? `\nSitemap: ${proto}://${host}/sitemap.xml\n` : '\n';
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.status(200).send(`User-agent: *\nAllow: /\nDisallow: /api/${sitemapLine}`);
});

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const enableHmr = process.env.ENABLE_HMR === 'true';
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: enableHmr ? undefined : false,
        ws: enableHmr ? undefined : false,
      },
      appType: 'spa',
    });

    if (!enableHmr) {
      app.get('/@vite/client', async (_req: Request, res: Response, next) => {
        try {
          const result = await vite.transformRequest('/@vite/client');
          if (!result) {
            next();
            return;
          }
          const patched = result.code.replace(
            /transport\.connect\(createHMRHandler\(handleMessage\)\);?/g,
            '/* Vite HMR WebSocket disabled */'
          );
          res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
          res.setHeader('Cache-Control', 'no-cache');
          res.send(patched);
        } catch {
          next();
        }
      });
    }

    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distPath)) {
      app.use(
        express.static(distPath, {
          setHeaders: (res, filePath) => {
            if (filePath.includes(`${path.sep}assets${path.sep}`)) {
              res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
            } else if (/\.(webp|png|jpg|jpeg|svg|ico|woff2?)$/i.test(filePath)) {
              res.setHeader('Cache-Control', 'public, max-age=604800, stale-while-revalidate=86400');
            } else if (filePath.endsWith('index.html') || filePath.endsWith('sw.js')) {
              res.setHeader('Cache-Control', 'no-cache');
            }
          },
        })
      );
      const STATIC_FILE_EXT_RE = /\.(json|webmanifest|js|mjs|cjs|css|map|png|jpe?g|webp|gif|svg|ico|woff2?|ttf|eot|txt|xml)$/i;
      app.get('*', (req: Request, res: Response) => {
        const reqPath = (req.path || '').trim();
        // Return a real HTTP 404 for missing static assets/files instead of serving index.html
        if (
          reqPath.startsWith('/assets/') ||
          reqPath === '/manifest.json' ||
          reqPath === '/service-worker.js' ||
          STATIC_FILE_EXT_RE.test(reqPath)
        ) {
          res.status(404).type('text/plain').send('404 Not Found');
          return;
        }
        res.setHeader('Cache-Control', 'no-cache');
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
