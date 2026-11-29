import { concat, getBytes, keccak256 } from 'ethers';

// A Merkle tree in OpenZeppelin's MerkleProof convention, as ClarixAnchor.verify walks it: a parent is keccak256 of
// its two children in ascending order, and an odd node at the end of a level is carried up unchanged. Leaves stay
// in the order given (the batch's leafIndex), so one batch always rebuilds the same tree.

const hashPair = (a: string, b: string): string => {
  const [x, y] = a.toLowerCase() < b.toLowerCase() ? [a, b] : [b, a];
  return keccak256(concat([getBytes(x), getBytes(y)]));
};

function levels(leaves: string[]): string[][] {
  if (leaves.length === 0) throw new Error('A Merkle tree needs at least one leaf');
  const out = [leaves.map((leaf) => leaf.toLowerCase())];
  while (out[out.length - 1].length > 1) {
    const level = out[out.length - 1];
    const next: string[] = [];
    for (let i = 0; i < level.length; i += 2) next.push(i + 1 < level.length ? hashPair(level[i], level[i + 1]) : level[i]);
    out.push(next);
  }
  return out;
}

export const merkleRoot = (leaves: string[]): string => levels(leaves).at(-1)![0];

/** The siblings from the leaf up to the root; empty for a one-leaf tree or a node carried up. */
export function merkleProof(leaves: string[], index: number): string[] {
  if (index < 0 || index >= leaves.length) throw new Error(`No leaf ${index} in a tree of ${leaves.length}`);
  const proof: string[] = [];
  let i = index;
  for (const level of levels(leaves).slice(0, -1)) {
    const sibling = i % 2 === 0 ? i + 1 : i - 1;
    if (sibling < level.length) proof.push(level[sibling]);
    i = Math.floor(i / 2);
  }
  return proof;
}

/** What ClarixAnchor.verify computes; the same check anyone can run off-chain. */
export const processProof = (leaf: string, proof: string[]): string => proof.reduce((node, sibling) => hashPair(node, sibling), leaf.toLowerCase());
