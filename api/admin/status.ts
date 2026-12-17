import {
  handleAdminStatusRequest,
  type AuthRequestLike,
  type AuthResponseLike,
} from '../_adminAuth.ts';

export default async function handler(req: AuthRequestLike, res: AuthResponseLike) {
  return handleAdminStatusRequest(req, res);
}
