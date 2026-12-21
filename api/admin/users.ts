import type { ApiRequestLike, ApiResponseLike } from '../_aiHandlers.ts';
import { handleAdminUsersRequest } from '../_adminAuth.ts';

export default async function handler(req: ApiRequestLike, res: ApiResponseLike) {
  return handleAdminUsersRequest(req, res);
}
