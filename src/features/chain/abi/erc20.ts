import { Interface } from 'ethers';

// The standard ERC-20 parts the backend uses on TRNSK, Transak's test token. It is a third-party token,
// so no build of ours produces its ABI; the audit contract's ABI comes pinned from the contracts repository.
export const ERC20_ABI = [
  'function decimals() view returns (uint8)',
  'function balanceOf(address owner) view returns (uint256)',
  'function transfer(address to, uint256 amount) returns (bool)',
  'event Transfer(address indexed from, address indexed to, uint256 value)',
] as const;

export const erc20Interface = new Interface(ERC20_ABI);
