import { parseArgs } from 'node:util';
import { startChain } from './chain.mjs';
import { startGateway } from './gateway.mjs';

async function main() {
  const { values } = parseArgs({
    options: {
      fund: { type: 'string', multiple: true, default: [] },
      data: { type: 'string', default: '.local/network' },
      port: { type: 'string', default: '8546' },
      'block-ms': { type: 'string', default: '3000' },
    },
  });
  const intervalMs = Number(values['block-ms']);
  const port = Number(values.port);
  if (!Number.isSafeInteger(intervalMs) || intervalMs < 500 || intervalMs > 2_147_483_647 ||
      !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Cổng hoặc chu kỳ tạo block không hợp lệ.');
  }

  const chain = await startChain({ dataDir: values.data, fund: values.fund });
  let gateway;
  try {
    gateway = await startGateway(chain, port);
  } catch (error) {
    await chain.close();
    throw error;
  }
  console.log(`Mạng lab tại ${gateway.url} | Hợp đồng ${chain.info.address}`);
  console.log(`Tạo block khi có giao dịch hoặc mỗi ${intervalMs} ms | Dữ liệu: ${values.data}`);

  let closing = false;
  const interval = setInterval(async () => {
    try {
      await chain.mineBlock();
    } catch {
      console.error('Nút lab gặp lỗi khi tạo block.');
      process.exitCode = 1;
      await close();
    }
  }, intervalMs);
  async function close() {
    if (closing) return;
    closing = true;
    clearInterval(interval);
    await gateway.close();
    await chain.close();
  }
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, () => close().catch(() => { process.exitCode = 1; }));
  }
}

try {
  await main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
