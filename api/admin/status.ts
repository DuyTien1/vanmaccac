import {
  handleAdminStatusRequest,
  type AuthRequestLike,
  type AuthResponseLike,
} from '../_adminAuth.js';

export default async function handler(req: AuthRequestLike, res: AuthResponseLike) {
  return handleAdminStatusRequest(req, res);
}
