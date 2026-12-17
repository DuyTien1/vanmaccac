import {
  handleAiKeysRequest,
  type VaultRequestLike,
  type VaultResponseLike,
} from '../_aiKeyVault.ts';

export default async function handler(req: VaultRequestLike, res: VaultResponseLike) {
  return handleAiKeysRequest(req, res);
}
