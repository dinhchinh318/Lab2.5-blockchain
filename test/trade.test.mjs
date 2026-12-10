import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Wallet, parseEther } from 'ethers';
import { loadArtifacts, startChain } from '../src/chain.mjs';
import { checkTerms, createClient, sendCall } from '../src/client.mjs';
import { FIELD, MAX_BYTES, digestFile, offerId, proveOffer, randomKey, randomNonce, recoverFile } from '../src/crypto.mjs';
import { startGateway } from '../src/gateway.mjs';

test('Mua bán tệp qua cổng giao dịch và hợp đồng EVM', async t => {
  const alice = Wallet.createRandom();
  const bob = Wallet.createRandom();
  const eve = Wallet.createRandom();
  const { escrow: { abi } } = await loadArtifacts();
  const dataDir = await mkdtemp(join(tmpdir(), 'file-escrow-test-'));
  let chain, gateway;
  t.after(async () => {
    await gateway?.close();
    await chain?.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  chain = await startChain({ dataDir, fund: [alice.address, bob.address, eve.address] });
  gateway = await startGateway(chain, 0);
  let client = createClient(gateway.url);

  const price = parseEther('0.1');
  const deliveryBlocks = 8;
  const gasPrice = BigInt((await client.network()).gasPrice);
  const contract = (await client.network()).address;
  const balance = async address => BigInt((await client.account(address)).balance);
  const tx = (wallet, method, args, options) => sendCall(client, abi, wallet, method, args, options);

  async function prepare(file) {
    const digest = await digestFile(file);
    const key = randomKey();
    const nonce = randomNonce();
    const params = { seller: alice.address, buyer: bob.address, nonce, digest };
    const { length, keyHash, ciphertext, proof } = await proveOffer(file, { ...params, key });
    const terms = { buyer: bob.address, nonce, length, digest, keyHash, price, deliveryBlocks };
    return { key, terms, ciphertext, proof, id: offerId(alice.address, bob.address, nonce) };
  }

  const file = Buffer.from(Array.from({ length: MAX_BYTES }, (_, i) => i % 256));
  const sale = await prepare(file);
  const { terms, ciphertext, proof, id, key } = sale;

  await t.test('Từ chối nội dung, bản mã, người bán và người mua không khớp bằng chứng', async () => {
    await assert.rejects(proveOffer(Buffer.from('wrong file'), {
      seller: alice.address, buyer: bob.address, nonce: terms.nonce, digest: terms.digest, key,
    }), /không khớp digest/);
    await assert.rejects(digestFile(Buffer.alloc(MAX_BYTES + 1)), /vượt quá/);
    const height = (await client.block()).number;
    const badCiphertext = [...ciphertext];
    badCiphertext[0] = (badCiphertext[0] + 1n) % FIELD;
    await assert.rejects(tx(alice, 'createOffer', [terms, badCiphertext, proof]), /InvalidProof/);
    await assert.rejects(tx(alice, 'createOffer', [{ ...terms, digest: (terms.digest + 1n) % FIELD }, ciphertext, proof]), /InvalidProof/);
    await assert.rejects(tx(eve, 'createOffer', [terms, ciphertext, proof]), /InvalidProof/);
    await assert.rejects(tx(alice, 'createOffer', [{ ...terms, buyer: eve.address }, ciphertext, proof]), /InvalidProof/);
    await assert.rejects(client.offer(id), /Không tìm thấy/);
    assert.equal((await client.block()).number, height);
    assert.equal(await balance(contract), 0n);
  });

  await t.test('Khóa chưa công khai, ký quỹ sai vai trò hoặc sai giá bị từ chối', async () => {
    await tx(alice, 'createOffer', [terms, ciphertext, proof]);
    const open = await client.offer(id);
    assert.equal(open.state, 'Open');
    assert.equal(open.key, null);
    await assert.rejects(client.delivery(id, bob), /sau khi giao dịch đã thanh toán/);
    assert.throws(() => checkTerms(open, { ...terms, seller: alice.address, price: price + 1n }), /không khớp/);
    assert.throws(() => checkTerms(open, { ...terms, seller: alice.address, digest: (terms.digest + 1n) % FIELD }), /không khớp/);
    checkTerms(open, { ...terms, seller: alice.address });

    await assert.rejects(tx(alice, 'claim', [id, key]), /InvalidState/);
    await assert.rejects(tx(eve, 'fund', [id], { value: price }), /Unauthorized/);
    await assert.rejects(tx(bob, 'fund', [id], { value: price - 1n }), /WrongAmount/);
    const before = await balance(bob.address);
    const funded = await tx(bob, 'fund', [id], { value: price });
    const offer = await client.offer(id);
    assert.equal(offer.state, 'Funded');
    assert.equal(offer.key, null);
    assert.equal(offer.deadlineBlock, funded.blockNumber + deliveryBlocks);
    assert.equal(await balance(contract), price);
    assert.equal(await balance(bob.address), before - price - gasPrice * BigInt(funded.gasUsed));
    await assert.rejects(client.delivery(id, bob), /sau khi giao dịch đã thanh toán/);
    await assert.rejects(tx(bob, 'fund', [id], { value: price }), /InvalidState/);
    await assert.rejects(tx(bob, 'refund', [id]), /RefundTooEarly/);
    const rpc = await fetch(gateway.url, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', method: 'eth_getBlockByNumber', params: ['pending', true], id: 1 }),
    });
    assert.equal(rpc.status, 404);
  });

  await t.test('Thanh toán đúng một lần và khôi phục đủ 992 byte nhị phân', async () => {
    const height = (await client.block()).number;
    await assert.rejects(tx(alice, 'claim', [id, key === 1n ? 2n : 1n]), /InvalidKey/);
    await assert.rejects(tx(bob, 'claim', [id, key]), /Unauthorized/);
    assert.equal((await client.block()).number, height);
    assert.equal((await client.offer(id)).key, null);

    const before = await balance(alice.address);
    const paid = await tx(alice, 'claim', [id, key]);
    const offer = await client.offer(id);
    assert.equal(offer.state, 'Paid');
    assert.equal(offer.key, null);
    assert.equal(await balance(alice.address), before + price - gasPrice * BigInt(paid.gasUsed));
    assert.equal(await balance(contract), 0n);
    await assert.rejects(client.delivery(id, eve), /Chỉ người mua/);
    const delivery = await client.delivery(id, bob);
    assert.equal(delivery.key, key.toString());
    assert.deepEqual(await recoverFile(delivery), file);
    await assert.rejects(tx(alice, 'claim', [id, key]), /InvalidState/);
    await assert.rejects(tx(bob, 'refund', [id]), /InvalidState/);
    await assert.rejects(tx(alice, 'createOffer', [terms, ciphertext, proof]), /DuplicateOffer/);
  });

  await t.test('Hết hạn ở block kế tiếp, loại claim và hoàn ETH sau khi khởi động lại', async () => {
    const late = await prepare(Buffer.from([0, 12, 255, 0]));
    await tx(alice, 'createOffer', [late.terms, late.ciphertext, late.proof]);
    await tx(bob, 'fund', [late.id], { value: price });
    const { deadlineBlock } = await client.offer(late.id);
    await gateway.close();
    gateway = null;
    await chain.close();
    chain = null;
    chain = await startChain({ dataDir });
    gateway = await startGateway(chain, 0);
    client = createClient(gateway.url);
    assert.equal((await client.network()).address, contract);
    assert.equal((await client.offer(id)).state, 'Paid');
    assert.equal((await client.offer(late.id)).state, 'Funded');
    assert.equal(await balance(contract), price);

    while ((await client.block()).number < deadlineBlock - 1) await chain.mineBlock();
    await assert.rejects(tx(alice, 'claim', [late.id, late.key]), /ClaimExpired/);
    assert.equal((await client.block()).number, deadlineBlock - 1);
    assert.equal((await client.offer(late.id)).key, null);
    await chain.mineBlock();
    await assert.rejects(tx(alice, 'claim', [late.id, late.key]), /ClaimExpired/);
    await assert.rejects(tx(eve, 'refund', [late.id]), /Unauthorized/);
    const before = await balance(bob.address);
    const refund = await tx(bob, 'refund', [late.id]);
    assert.equal(await balance(bob.address), before + price - gasPrice * BigInt(refund.gasUsed));
    const offer = await client.offer(late.id);
    assert.equal(offer.state, 'Refunded');
    assert.equal(offer.key, null);
    assert.equal(await balance(contract), 0n);
    await assert.rejects(client.delivery(late.id, bob), /sau khi giao dịch đã thanh toán/);
    await assert.rejects(tx(bob, 'refund', [late.id]), /InvalidState/);
    await assert.rejects(tx(alice, 'claim', [late.id, late.key]), /InvalidState/);
  });
});
