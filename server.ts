import express, { type Request, type Response } from 'express';
import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import {
  handleFreeOpenAIRequest,
  handleGeminiRequest,
  handleHealthRequest,
  handleIndexTranslateRequest,
  handleXingchiModelsRequest,
  handleXingchiRequest,
} from './api/_aiHandlers.ts';
import {
  handleAdminLoginRequest,
  handleAdminSetupRequest,
  handleAdminStatusRequest,
  handleAdminUsersRequest,
} from './api/_adminAuth.ts';
import { handleNovelSyncRequest } from './api/_novelSync.ts';
import { handleAiKeysRequest } from './api/_aiKeyVault.ts';
import { handleJobQueueRequest } from './api/_jobQueue.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.use(express.json({ limit: '4mb' }));

app.get('/api/health', (req: Request, res: Response) => {
  void handleHealthRequest(req, res);
});

app.get('/api/admin/status', (req: Request, res: Response) => {
  void handleAdminStatusRequest(req, res);
});

app.post('/api/admin/setup', (req: Request, res: Response) => {
  void handleAdminSetupRequest(req, res);
});

app.post('/api/admin/login', (req: Request, res: Response) => {
  void handleAdminLoginRequest(req, res);
});

app.post('/api/admin/users', (req: Request, res: Response) => {
  void handleAdminUsersRequest(req, res);
});

app.post('/api/ai/gemini', (req: Request, res: Response) => {
  void handleGeminiRequest(req, res);
});

app.post('/api/ai/xingchi', (req: Request, res: Response) => {
  void handleXingchiRequest(req, res);
});

app.post('/api/ai/xingchi/models', (req: Request, res: Response) => {
  void handleXingchiModelsRequest(req, res);
});

app.post('/api/ai/index-translate', (req: Request, res: Response) => {
  void handleIndexTranslateRequest(req, res);
});

app.post('/api/ai/free-openai', (req: Request, res: Response) => {
  void handleFreeOpenAIRequest(req, res);
});

app.post('/api/novels/sync', (req: Request, res: Response) => {
  void handleNovelSyncRequest(req, res);
});

app.all('/api/ai/keys', (req: Request, res: Response) => {
  void handleAiKeysRequest(req, res);
});

app.post('/api/jobs/queue', (req: Request, res: Response) => {
  void handleJobQueueRequest(req, res);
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
      app.use(express.static(distPath));
      app.get('*', (_req: Request, res: Response) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
