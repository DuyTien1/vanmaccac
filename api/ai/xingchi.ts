import { handleXingchiRequest, type ApiRequestLike, type ApiResponseLike } from '../_aiHandlers.ts';

export default async function handler(req: ApiRequestLike, res: ApiResponseLike) {
  return handleXingchiRequest(req, res);
}
