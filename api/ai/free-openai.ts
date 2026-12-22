import {
  handleFreeOpenAIRequest,
  type ApiRequestLike,
  type ApiResponseLike,
} from '../_aiHandlers.ts';

export default async function handler(req: ApiRequestLike, res: ApiResponseLike) {
  return handleFreeOpenAIRequest(req, res);
}
