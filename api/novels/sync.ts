import type { ApiRequestLike, ApiResponseLike } from '../_aiHandlers.ts';
import { handleNovelSyncRequest } from '../_novelSync.ts';

export default async function handler(req: ApiRequestLike, res: ApiResponseLike) {
  return handleNovelSyncRequest(req, res);
}
