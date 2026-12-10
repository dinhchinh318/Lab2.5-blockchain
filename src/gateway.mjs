import { once } from 'node:events';
import { createServer } from 'node:http';
import { getAddress, isHexString, verifyMessage } from 'ethers';
import { RequestError } from './chain.mjs';
import { deliveryMessage } from './client.mjs';

export const json = value => JSON.stringify(value, (_, item) => typeof item === 'bigint' ? item.toString() : item);

async function readJson(request) {
  if (request.headers['content-type'] !== 'application/json') throw new RequestError('Cần gửi JSON.');
  let data = '';
  for await (const chunk of request) {
    data += chunk.toString('utf8');
    if (data.length > 16_384) throw new RequestError('Yêu cầu quá lớn.');
  }
  try {
    const result = JSON.parse(data);
    if (!result || typeof result !== 'object' || Array.isArray(result)) throw new Error();
    return result;
  } catch {
    throw new RequestError('JSON không hợp lệ.');
  }
}

export async function startGateway(chain, port = 8546) {
  const server = createServer(async (request, response) => {
    function send(status, data) {
      response.writeHead(status, {
        'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', connection: 'close',
      });
      response.end(json(data));
    }
    const path = request.url;
    try {
      if (request.method === 'GET' && path === '/network') return send(200, chain.info);
      if (request.method === 'GET' && path === '/block') return send(200, { number: await chain.block() });
      if (request.method === 'GET' && /^\/account\/0x[\da-f]{40}$/i.test(path)) {
        return send(200, await chain.account(getAddress(path.slice('/account/'.length))));
      }
      if (request.method === 'GET' && /^\/offer\/0x[\da-f]{64}$/i.test(path)) {
        const offer = await chain.getOffer(path.slice('/offer/'.length));
        return offer ? send(200, { ...offer, key: null }) : send(404, { error: 'Không tìm thấy chào bán.' });
      }
      if (request.method === 'POST' && path === '/transactions') {
        const { raw } = await readJson(request);
        if (!isHexString(raw, true)) throw new RequestError('Cần cung cấp giao dịch đã ký dưới dạng hex.');
        return send(200, await chain.submit(raw));
      }
      if (request.method === 'POST' && path === '/delivery') {
        const { id, signature } = await readJson(request);
        if (!isHexString(id, 32) || !isHexString(signature, 65)) throw new RequestError('ID hoặc chữ ký không hợp lệ.');
        let signer;
        try {
          signer = verifyMessage(deliveryMessage(chain.info, id), signature);
        } catch {
          throw new RequestError('Chữ ký không hợp lệ.');
        }
        const offer = await chain.getOffer(id);
        if (!offer) return send(404, { error: 'Không tìm thấy chào bán.' });
        if (signer !== offer.terms.buyer) return send(403, { error: 'Chỉ người mua mới có thể tải tệp.' });
        if (offer.state !== 'Paid') throw new RequestError('Chỉ giải mã sau khi giao dịch đã thanh toán.');
        return send(200, offer);
      }
      return send(404, { error: 'Đường dẫn không có trong API.' });
    } catch (error) {
      // RPC errors can include raw calldata. Expose only application error messages.
      return error instanceof RequestError
        ? send(400, { error: error.message })
        : send(500, { error: 'Nút giao dịch không xử lý được yêu cầu.' });
    }
  });
  server.requestTimeout = 20_000;
  server.listen(port, '127.0.0.1');
  await once(server, 'listening');
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())),
  };
}
