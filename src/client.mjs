import { Interface, getAddress } from 'ethers';

export function deliveryMessage({ chainId, address }, id) {
  return ['Digital File Escrow - read paid file', String(chainId), address, id.toLowerCase()].join('\n');
}

export function createClient(url) {
  async function request(path, data) {
    const response = await fetch(new URL(path, url), {
      ...(data && { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) }),
      redirect: 'error',
      signal: AbortSignal.timeout(20_000),
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error ?? `HTTP ${response.status}`);
    return payload;
  }
  const network = () => request('/network');
  return {
    network,
    block: () => request('/block'),
    account: address => request(`/account/${getAddress(address)}`),
    offer: id => request(`/offer/${id}`),
    submit: raw => request('/transactions', { raw }),
    delivery: async (id, wallet) => {
      const signature = await wallet.signMessage(deliveryMessage(await network(), id));
      return request('/delivery', { id, signature });
    },
  };
}

export async function signCall(client, abi, wallet, method, args, { value = 0n, overrides = {} } = {}) {
  const network = await client.network();
  const { nonce } = await client.account(wallet.address);
  return wallet.signTransaction({
    type: 0, chainId: network.chainId, nonce, to: network.address, value,
    gasLimit: network.gasLimit, gasPrice: network.gasPrice,
    data: new Interface(abi).encodeFunctionData(method, args),
    ...overrides,
  });
}

export async function sendCall(client, abi, wallet, method, args, options) {
  return client.submit(await signCall(client, abi, wallet, method, args, options));
}

export function checkTerms(offer, { seller, buyer, digest, price, deliveryBlocks }) {
  const { terms } = offer;
  if (offer.state !== 'Open') throw new Error('Chào bán không ở trạng thái Open.');
  if (offer.seller !== getAddress(seller) || terms.buyer !== getAddress(buyer) || BigInt(terms.digest) !== digest ||
      BigInt(terms.price) !== price || Number(terms.deliveryBlocks) !== deliveryBlocks) {
    throw new Error('Chào bán không khớp địa chỉ, digest, giá hoặc thời hạn đã thỏa thuận.');
  }
}
