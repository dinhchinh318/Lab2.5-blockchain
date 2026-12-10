import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { startChain } from '../src/chain.mjs';
import { startGateway } from '../src/gateway.mjs';

function cli(...args) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['src/cli.mjs', ...args], { stdio: ['ignore', 'pipe', 'inherit'] });
    let output = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => { output += chunk; });
    child.on('error', reject);
    child.on('close', code => code === 0 ? resolve(output.trim()) : reject(new Error(`Lệnh ${args[0]} thất bại.`)));
  });
}

await mkdir('.local', { recursive: true });
const dir = await mkdtemp(join('.local', 'demo-'));
const alice = join(dir, 'alice.json');
const bob = join(dir, 'bob.json');
const secret = join(dir, 'secret.json');
const recovered = join(dir, 'received.txt');
const source = 'examples/message.txt';
const [seller, buyer, digest] = await Promise.all([
  cli('wallet', '--out', alice),
  cli('wallet', '--out', bob),
  cli('digest', '--file', source),
]);
const chain = await startChain({ fund: [seller, buyer] });
let gateway;
try {
  gateway = await startGateway(chain, 0);
  const options = ['--digest', digest, '--price', '0.1', '--blocks', '20', '--url', gateway.url];
  const offered = JSON.parse(await cli('offer', '--wallet', alice, '--buyer', buyer, '--file', source, '--secret', secret, ...options));
  console.log('Alice tạo chào bán', offered);
  const funded = JSON.parse(await cli('fund', '--wallet', bob, '--seller', seller, '--id', offered.id, ...options));
  console.log('Bob khóa 0,1 ETH thử nghiệm', funded);
  const paid = JSON.parse(await cli('claim', '--wallet', alice, '--secret', secret, '--url', gateway.url));
  console.log('Alice nhận ETH, khóa xuất hiện on-chain', paid);
  await cli('download', '--wallet', bob, '--id', offered.id, '--out', recovered, '--url', gateway.url);
  assert.deepEqual(await readFile(recovered), await readFile(source));
  console.log(`Tệp Bob nhận giống từng byte với tệp gốc. Đường dẫn ${recovered}`);
} finally {
  await gateway?.close();
  await chain.close();
}
