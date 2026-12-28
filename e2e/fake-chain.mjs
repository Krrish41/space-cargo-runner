/**
 * A stand-in for the blockchain node, so the tests never touch the real network.
 * It answers the few calls the game makes: nonces(), balanceOf() and transaction receipts.
 */
import http from 'node:http';

const BLOCK = `0x${'22'.repeat(32)}`;
const word = (value) => `0x${BigInt(value).toString(16).padStart(64, '0')}`;

const answers = {
  eth_chainId: () => '0x22',
  eth_blockNumber: () => '0x10',
  eth_call: ([{ data, input }]) => {
    const selector = (data ?? input).slice(0, 10);
    return selector === '0x70a08231' ? word(250n * 10n ** 18n) : word(0); // balanceOf, otherwise nonces
  },
  eth_getTransactionReceipt: ([hash]) => ({
    transactionHash: hash, transactionIndex: '0x0', blockHash: BLOCK, blockNumber: '0x10', status: '0x1', type: '0x2',
    from: word(0).slice(0, 42), to: word(0).slice(0, 42), contractAddress: null, logs: [], logsBloom: `0x${'00'.repeat(256)}`,
    cumulativeGasUsed: '0x5208', gasUsed: '0x5208', effectiveGasPrice: '0x1',
  }),
  eth_getTransactionByHash: ([hash]) => ({ hash, blockHash: BLOCK, blockNumber: '0x10', from: word(0).slice(0, 42), nonce: '0x0', value: '0x0', input: '0x', gas: '0x5208', type: '0x2', transactionIndex: '0x0' }),
};

const answer = ({ id, method, params }) =>
  answers[method]
    ? { jsonrpc: '2.0', id, result: answers[method](params) }
    : { jsonrpc: '2.0', id, error: { code: -32601, message: `${method} is not supported by the fake chain` } };

http
  .createServer((req, res) => {
    let body = '';
    req.on('data', (part) => (body += part));
    req.on('end', () => {
      res.setHeader('access-control-allow-origin', '*');
      res.setHeader('access-control-allow-headers', '*');
      res.setHeader('content-type', 'application/json');
      if (!body) return res.end('{}');
      const calls = JSON.parse(body);
      res.end(JSON.stringify(Array.isArray(calls) ? calls.map(answer) : answer(calls)));
    });
  })
  .listen(Number(process.argv[2]), '127.0.0.1');
