import { dispatchApiRequest, type UnifiedApiRequest } from './_router.ts';
import type { ApiResponseLike } from './_aiHandlers.ts';

export default async function handler(req: UnifiedApiRequest, res: ApiResponseLike) {
  return dispatchApiRequest(req, res);
}
