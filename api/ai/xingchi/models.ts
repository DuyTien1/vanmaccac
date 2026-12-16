import { handleXingchiModelsRequest, type ApiRequestLike, type ApiResponseLike } from '../../_aiHandlers.js';

export default async function handler(req: ApiRequestLike, res: ApiResponseLike) {
  return handleXingchiModelsRequest(req, res);
}
