import type { ApiRequestLike, ApiResponseLike } from '../_aiHandlers.js';
import { handleNovelSyncRequest } from '../_novelSync.js';

export default async function handler(req: ApiRequestLike, res: ApiResponseLike) {
  return handleNovelSyncRequest(req, res);
}
