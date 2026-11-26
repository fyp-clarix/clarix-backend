import { ChainNetwork } from '../../generated/prisma/enums.js';

// The chain id of each network a wallet may be on. Fixed in code, not configured: the driver refuses to
// start on any other chain, so a wrong RPC URL can never reach mainnet.
export const CHAIN_IDS: Record<ChainNetwork, bigint> = {
  [ChainNetwork.SEPOLIA]: 11155111n,
};
