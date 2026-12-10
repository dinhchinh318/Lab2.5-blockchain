import { randomBytes } from 'node:crypto';
import { buildPoseidon } from 'circomlibjs';
import { AbiCoder, keccak256 } from 'ethers';
import { groth16 } from 'snarkjs';

export const FIELD = 21888242871839275222246405745257275088548364400416034343698204186575808495617n;
const WORDS = 32;
const WORD_BYTES = 31;
export const MAX_BYTES = WORDS * WORD_BYTES;
let poseidonPromise;

function field(value) {
  return (value % FIELD + FIELD) % FIELD;
}

async function hashFunction() {
  poseidonPromise ??= buildPoseidon();
  const poseidon = await poseidonPromise;
  return inputs => poseidon.F.toObject(poseidon(inputs));
}

function pack(file) {
  if (file.length > MAX_BYTES) throw new Error(`Tệp vượt quá ${MAX_BYTES} byte.`);
  const words = Array(WORDS).fill(0n);
  for (const [i, byte] of file.entries()) {
    words[Math.floor(i / WORD_BYTES)] |= BigInt(byte) << BigInt(8 * (i % WORD_BYTES));
  }
  return words;
}

function fileHash(hash, length, words) {
  return hash([BigInt(length), hash(words.slice(0, 16)), hash(words.slice(16))]);
}

function masks(hash, seller, buyer, nonce, key) {
  const context = hash([BigInt(seller), BigInt(buyer), BigInt(nonce)]);
  return Array.from({ length: WORDS }, (_, i) => hash([key, context, BigInt(i)]));
}

export function randomNonce() {
  return BigInt(`0x${randomBytes(16).toString('hex')}`);
}

export function randomKey() {
  let key;
  do {
    key = BigInt(`0x${randomBytes(32).toString('hex')}`);
  } while (key === 0n || key >= FIELD);
  return key;
}

export function offerId(seller, buyer, nonce) {
  return keccak256(AbiCoder.defaultAbiCoder().encode(['address', 'address', 'uint128'], [seller, buyer, nonce]));
}

export async function digestFile(file) {
  return fileHash(await hashFunction(), file.length, pack(file));
}

export async function proveOffer(file, { seller, buyer, nonce, digest, key }) {
  const hash = await hashFunction();
  const words = pack(file);
  const length = file.length;
  if (fileHash(hash, length, words) !== digest) throw new Error('Tệp không khớp digest đã thỏa thuận.');
  const keyHash = hash([key]);
  const ciphertext = masks(hash, seller, buyer, nonce, key).map((mask, i) => field(words[i] + mask));
  const values = [BigInt(seller), BigInt(buyer), nonce, BigInt(length), digest, keyHash, ...ciphertext];
  const input = {
    seller: values[0].toString(), buyer: values[1].toString(), nonce: nonce.toString(), length,
    digest: digest.toString(), keyHash: keyHash.toString(), ciphertext: ciphertext.map(String),
    key: key.toString(), words: words.map(String),
  };
  const { proof, publicSignals } = await groth16.fullProve(
    input, 'build/file-sale_js/file-sale.wasm', 'build/file-sale.zkey', undefined, undefined, { singleThread: true },
  );
  if (publicSignals.length !== values.length || publicSignals.some((value, i) => BigInt(value) !== values[i])) {
    throw new Error('Thứ tự tín hiệu công khai không khớp hợp đồng.');
  }
  const a = proof.pi_a.slice(0, 2);
  const b = proof.pi_b.slice(0, 2).map(([real, imaginary]) => [imaginary, real]);
  const c = proof.pi_c.slice(0, 2);
  return { length, keyHash, ciphertext, proof: { a, b, c } };
}

export async function recoverFile(offer) {
  if (offer.state !== 'Paid') throw new Error('Chỉ giải mã sau khi giao dịch đã thanh toán.');
  const hash = await hashFunction();
  const { seller, terms, ciphertext } = offer;
  const key = BigInt(offer.key);
  const words = masks(hash, seller, terms.buyer, terms.nonce, key).map((mask, i) => field(BigInt(ciphertext[i]) - mask));
  const file = Buffer.alloc(MAX_BYTES);
  for (const [i, word] of words.entries()) {
    if (word >= 1n << 248n) throw new Error('Bản mã giải ra một khối không hợp lệ.');
    for (let j = 0; j < WORD_BYTES; j++) {
      file[i * WORD_BYTES + j] = Number(word >> BigInt(8 * j) & 255n);
    }
  }
  const length = Number(terms.length);
  const plaintext = file.subarray(0, length);
  if (file.subarray(length).some(byte => byte !== 0) || await digestFile(plaintext) !== BigInt(terms.digest)) {
    throw new Error('Tệp giải mã không khớp digest đã thỏa thuận.');
  }
  return plaintext;
}
