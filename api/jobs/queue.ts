import type { ApiRequestLike, ApiResponseLike } from '../_aiHandlers.ts';
import { handleJobQueueRequest } from '../_jobQueue.ts';

export default async function handler(req: ApiRequestLike, res: ApiResponseLike) {
  return handleJobQueueRequest(req, res);
}
