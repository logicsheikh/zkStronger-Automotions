import { validatePostText } from './guardrails.js';

/** Curated, text-only, link-free, mention-free zk/Circom posts (<=280 weighted chars). */
export const DAILY_POSTS: readonly string[] = [
  'A zero-knowledge proof lets you prove "I know a secret" without revealing it. Privacy is not hiding data — it is proving the right thing about data.',
  'Circom rule #1: every signal you compute should be constrained. <-- gives you convenience; === gives you soundness. Know which one you are using.',
  'Groth16 proofs are tiny and fast to verify, but each circuit needs its own trusted setup. PLONK trades a universal setup for slightly larger proofs.',
  'In Circom, a missing range check is not a minor bug. If a signal can wrap around the BN254 scalar field, your constraint can be satisfied by values that were never intended.',
  'Think of the witness as the private answer and the public inputs as the statement everyone agrees on. A good circuit binds them tightly.',
  'Poseidon is designed for arithmetic circuits. SHA-256 is designed for bits. Choosing the wrong hash can turn a 200-constraint circuit into 20,000.',
  'Underconstrained signals are the classic zk bug: the prover can choose a different witness than the one you expected, and the verifier will never notice.',
  'A proof only guarantees what the circuit says. If the circuit omits a check, the cryptography is working perfectly — and the application is still broken.',
  'Trusted setup ceremony: if even one participant destroys their toxic waste, the proving key is safe. That is the beauty of 1-of-N trust.',
  'snarkjs tip: always verify a generated proof locally before shipping the verifier contract. A failing verify is cheaper to catch in CI than on-chain.',
  'Nullifiers let a user prove "I did this once" without revealing who they are — as long as the nullifier is bound to the right secret and domain.',
  'Zero knowledge is about minimizing what you disclose, not maximizing what you hide. Good protocol design starts by listing exactly what must be public.',
  'The field matters. BN254, BLS12-381, and Goldilocks each have different native arithmetic; pick the curve that matches your computation.',
  'Circom templates are parameterized building blocks. Read circomlib before writing your own comparator or merkle tree — the edge cases are already handled.',
  'Constraint count is not the only metric. Proving time, witness generation, and memory all shape whether a circuit is usable in the real world.',
  'Add a domain separator to hashed inputs. Reusing the same hash across nullifiers, commitments, and identities can link things that should stay separate.',
  'Test your circuit with invalid witnesses, not just valid ones. If a bad input still produces a satisfying assignment, you found a soundness bug.',
  'zk is not magic privacy: metadata, timing, and network-level fingerprints can still leak. The circuit is one layer of the system, not the whole system.',
  'Recursion turns many proofs into one. It is how rollups scale verification without asking the chain to check every single transaction.',
  'Stronger zk habits: constrain every output, range-check every field-derived number, document every public input, and audit before mainnet.',
];

export function selectDailyPost(state: { usedPostIndices: number[] }, dateKey: string): { index: number; text: string } {
  const used = new Set(state.usedPostIndices);
  const seed = [...dateKey].reduce((acc, ch) => (acc * 31 + ch.charCodeAt(0)) >>> 0, 7);
  const count = DAILY_POSTS.length;
  for (let offset = 0; offset < count; offset += 1) {
    const index = (seed + offset) % count;
    if (!used.has(index)) {
      const text = DAILY_POSTS[index];
      if (text === undefined) continue;
      const check = validatePostText(text);
      if (!check.ok) throw new Error(`Built-in post #${index} is invalid: ${check.reason}`);
      return { index, text };
    }
  }
  throw new Error('All curated posts have been used; add more entries to DAILY_POSTS');
}
