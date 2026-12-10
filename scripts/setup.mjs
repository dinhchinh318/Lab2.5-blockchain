import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { access, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import solc from 'solc';

const require = createRequire(import.meta.url);
const snark = require.resolve('snarkjs').replace(/main\.cjs$/, 'cli.cjs');
const tau = 'build/powersOfTau28_hez_final_15.ptau';
const zkey = 'build/file-sale.zkey';
const initialKey = 'build/initial.zkey';
const verifierPath = 'build/Groth16Verifier.sol';
const expectedTauHash = '982372c867d229c236091f767e703253249a9b432c1710b4f326306bfa2428a17b06240359606cfe4d580b10a5a1f63fbed499527069c18ae17060472969ae6e';

async function exists(path) {
  return access(path).then(() => true, () => false);
}

function run(command, ...args) {
  const result = spawnSync(command, args, { stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Lệnh ${args[0]} thất bại (mã ${result.status}).`);
}

async function fileDigest(path, algorithm) {
  const hash = createHash(algorithm);
  for await (const data of createReadStream(path)) hash.update(data);
  return hash.digest('hex');
}

async function download(url, path, algorithm, expectedHash) {
  if (await exists(path) && await fileDigest(path, algorithm) === expectedHash) return;
  console.log(`Đang tải ${path}...`);
  const response = await fetch(url, { signal: AbortSignal.timeout(180_000) });
  if (!response.ok) throw new Error(`Không tải được ${path} (HTTP ${response.status}).`);
  const partial = `${path}.partial`;
  try {
    await pipeline(Readable.fromWeb(response.body), createWriteStream(partial));
    if (await fileDigest(partial, algorithm) !== expectedHash) throw new Error(`Sai mã kiểm tra của ${path}.`);
    await rename(partial, path);
  } finally {
    await rm(partial, { force: true });
  }
}

await mkdir('build', { recursive: true });
await download('https://circom.info/powersOfTau28_hez_final_15.ptau', tau, 'blake2b512', expectedTauHash);
const circuitArgs = ['circuits/file-sale.circom', '--r1cs', '--wasm', '--O2', '-l', 'node_modules', '-o', 'build'];
if (process.platform === 'win32') {
  const circom = 'build/circom-windows-amd64.exe';
  await download(
    'https://github.com/iden3/circom/releases/download/v2.2.3/circom-windows-amd64.exe',
    circom, 'sha256', 'e43f132ee6f0aa79b705beceb59c2a7e6a54d7bdeab917ca34e9fc1951d185e1',
  );
  run(circom, ...circuitArgs);
} else {
  run(process.execPath, require.resolve('circom2/cli.js'), ...circuitArgs);
}

// Keep the same verification key across repeated setup runs.
if (!await exists(zkey)) {
  const pendingKey = `${zkey}.partial`;
  try {
    run(process.execPath, snark, 'groth16', 'setup', 'build/file-sale.r1cs', tau, initialKey);
    run(process.execPath, snark, 'zkey', 'contribute', initialKey, pendingKey, '--name=Local lab', `-e=${randomBytes(64).toString('hex')}`);
    await rename(pendingKey, zkey);
  } finally {
    await rm(initialKey, { force: true });
    await rm(pendingKey, { force: true });
  }
}
run(process.execPath, snark, 'zkey', 'verify', 'build/file-sale.r1cs', tau, zkey);
run(process.execPath, snark, 'zkey', 'export', 'solidityverifier', zkey, verifierPath);

const sources = {
  'FileEscrow.sol': { content: await readFile('contracts/FileEscrow.sol', 'utf8') },
  'Groth16Verifier.sol': { content: await readFile(verifierPath, 'utf8') },
};
const compiled = JSON.parse(solc.compile(JSON.stringify({
  language: 'Solidity',
  sources,
  settings: {
    evmVersion: 'shanghai',
    optimizer: { enabled: true, runs: 200 },
    outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object', 'evm.deployedBytecode.object'] } },
  },
})));
const errors = (compiled.errors ?? []).filter(({ severity }) => severity === 'error');
if (errors.length) throw new Error(errors.map(({ formattedMessage }) => formattedMessage).join('\n'));

const escrow = compiled.contracts['FileEscrow.sol'].FileEscrow;
const verifier = compiled.contracts['Groth16Verifier.sol'].Groth16Verifier;
const artifacts = { escrow, verifier };
await writeFile('build/contracts.json', JSON.stringify(artifacts));
console.log('Đã biên dịch mạch, verifier và hợp đồng ký quỹ.');
