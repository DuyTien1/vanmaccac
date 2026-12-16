import {
  handleAdminSetupRequest,
  type AuthRequestLike,
  type AuthResponseLike,
} from '../_adminAuth.js';

export default async function handler(req: AuthRequestLike, res: AuthResponseLike) {
  return handleAdminSetupRequest(req, res);
}
