import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { parseArgs } from 'node:util';
import { Wallet, getAddress, isHexString, parseEther } from 'ethers';
import { loadArtifacts } from './chain.mjs';
import { json } from './gateway.mjs';
import { checkTerms, createClient, sendCall } from './client.mjs';
import { FIELD, digestFile, offerId, proveOffer, randomKey, randomNonce, recoverFile } from './crypto.mjs';

const commands = {
  wallet: ['out'],
  digest: ['file'],
  balance: ['wallet'],
  block: [],
  offer: ['wallet', 'buyer', 'file', 'digest', 'price', 'blocks', 'secret'],
  status: ['id'],
  fund: ['wallet', 'seller', 'id', 'digest', 'price', 'blocks'],
  claim: ['wallet', 'secret'],
  refund: ['wallet', 'id'],
  download: ['wallet', 'id', 'out'],
};

async function writeNew(path, data) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, data, { flag: 'wx', mode: 0o600 });
}

function agreed(values) {
  const digest = BigInt(values.digest);
  const price = parseEther(values.price);
  const deliveryBlocks = Number(values.blocks);
  if (digest < 0n || digest >= FIELD || price <= 0n || !Number.isInteger(deliveryBlocks) ||
      deliveryBlocks < 3 || deliveryBlocks > 100_000) {
    throw new Error('Digest, giá hoặc số block không hợp lệ.');
  }
  return { digest, price, deliveryBlocks };
}

async function main() {
  const [command, ...args] = process.argv.slice(2);
  if (!command || command === '--help') {
    for (const [name, fields] of Object.entries(commands)) {
      console.log(`npm run trade -- ${name}${fields.map(field => ` --${field} <${field}>`).join('')}`);
    }
    return;
  }
  if (!Object.hasOwn(commands, command)) throw new Error('Lệnh không xác định. Dùng --help để xem cách chạy.');
  const required = commands[command];
  const { values } = parseArgs({
    args,
    options: Object.fromEntries([...required, 'url'].map(name => [name, { type: 'string' }])),
  });
  for (const name of required) if (!values[name]) throw new Error(`Thiếu --${name}.`);
  if (values.id && !isHexString(values.id, 32)) throw new Error('ID phải là chuỗi hex 32 byte.');

  if (command === 'wallet') {
    const { address, privateKey } = Wallet.createRandom();
    await writeNew(values.out, json({ address, privateKey }));
    return address;
  }
  if (command === 'digest') return (await digestFile(await readFile(values.file))).toString();

  const client = createClient(values.url ?? 'http://127.0.0.1:8546');
  const wallet = values.wallet ? new Wallet(JSON.parse(await readFile(values.wallet, 'utf8')).privateKey) : null;
  if (command === 'balance') return client.account(wallet.address);
  if (command === 'block') return client.block();
  if (command === 'status') return client.offer(values.id);
  if (command === 'download') {
    const file = await recoverFile(await client.delivery(values.id, wallet));
    await writeNew(values.out, file);
    return { file: values.out, bytes: file.length };
  }

  const { escrow: { abi } } = await loadArtifacts();
  if (command === 'offer') {
    const terms = { ...agreed(values), buyer: getAddress(values.buyer), nonce: randomNonce() };
    const key = randomKey();
    const id = offerId(wallet.address, terms.buyer, terms.nonce);
    const file = await readFile(values.file);
    const { length, keyHash, ciphertext, proof } = await proveOffer(file, { ...terms, seller: wallet.address, key });
    const { address, chainId } = await client.network();
    await writeNew(values.secret, json({ id, key, contract: address, chainId, seller: wallet.address }));
    const receipt = await sendCall(client, abi, wallet, 'createOffer', [{ ...terms, length, keyHash }, ciphertext, proof]);
    return { id, ...receipt };
  }
  if (command === 'fund') {
    const terms = agreed(values);
    checkTerms(await client.offer(values.id), { ...terms, seller: values.seller, buyer: wallet.address });
    return sendCall(client, abi, wallet, 'fund', [values.id], { value: terms.price });
  }
  if (command === 'claim') {
    const { id, key, contract, chainId, seller } = JSON.parse(await readFile(values.secret, 'utf8'));
    const network = await client.network();
    if (contract !== network.address || chainId !== network.chainId || seller !== wallet.address) {
      throw new Error('Tệp khóa không thuộc mạng hoặc ví Alice đang dùng.');
    }
    const offer = await client.offer(id);
    const { number } = await client.block();
    if (offer.state !== 'Funded' || number + 1 >= offer.deadlineBlock) {
      throw new Error('Giao dịch chưa được ký quỹ hoặc không còn block hợp lệ để claim.');
    }
    return sendCall(client, abi, wallet, 'claim', [id, key]);
  }
  return sendCall(client, abi, wallet, 'refund', [values.id]);
}

try {
  const result = await main();
  if (result !== undefined) console.log(typeof result === 'string' ? result : json(result));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
