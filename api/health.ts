import { handleHealthRequest, type ApiRequestLike, type ApiResponseLike } from './_aiHandlers.js';

export default async function handler(req: ApiRequestLike, res: ApiResponseLike) {
  return handleHealthRequest(req, res);
}
