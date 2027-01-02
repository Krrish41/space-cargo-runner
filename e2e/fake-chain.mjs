/**
 * A stand-in for the blockchain node, so the tests never touch the real network.
 * It answers the few calls the game makes: nonces(), balanceOf(), hasRole(), transfers of SCR and
 * transaction receipts. A GET request is a question to the explorer, which lists the transfers.
 */
import { randomBytes } from 'node:crypto';
import http from 'node:http';

const BLOCK = `0x${'22'.repeat(32)}`;
const word = (value) => `0x${BigInt(value).toString(16).padStart(64, '0')}`;

/** Claims per wallet, as the contract counts them. */
const nonces = new Map();
/** What a test has given to a wallet with `test_wallet`: SCR, SCAI, and whether its transfers get into a block. */
const purses = new Map();
const purseOf = (address) => purses.get(wallet(address)) ?? { scr: 250, scai: 1, mined: true };
const transfers = [];
const TOKEN = '0x731d200ce455f3b03deb10688bea3b018ade19b9';
const TRANSFER_EVENT = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const wallet = (address) => address.toLowerCase().slice(-40);

const receipt = (hash, logs) => ({
  transactionHash: hash, transactionIndex: '0x0', blockHash: BLOCK, blockNumber: '0x10', status: '0x1', type: '0x2',
  from: word(0).slice(0, 42), to: word(0).slice(0, 42), contractAddress: null, logs, logsBloom: `0x${'00'.repeat(256)}`,
  cumulativeGasUsed: '0x5208', gasUsed: '0x5208', effectiveGasPrice: '0x1',
});

const answers = {
  eth_chainId: () => '0x22',
  eth_blockNumber: () => '0x10',
  eth_call: ([{ data, input }]) => {
    const selector = (data ?? input).slice(0, 10);
    if (selector === '0x70a08231') return word(BigInt(purseOf(data ?? input).scr) * 10n ** 18n); // balanceOf
    if (selector === '0x91d14854') return word(1); // hasRole
    return word(nonces.get(wallet(data ?? input)) ?? 0); // nonces
  },
  eth_getBalance: ([address]) => word(BigInt(purseOf(address).scai) * 10n ** 18n),
  test_wallet: ([address, purse]) => {
    purses.set(wallet(address), { ...purseOf(address), ...purse });
    return null;
  },
  eth_sendTransaction: ([{ from, data }]) => {
    if (data.startsWith('0xa9059cbb')) { // transfer
      const value = BigInt(`0x${data.slice(74, 138)}`);
      const hash = `0x${randomBytes(32).toString('hex')}`;
      transfers.push({ hash, from: from.toLowerCase(), to: `0x${data.slice(34, 74)}`, value });
      purses.set(wallet(from), { ...purseOf(from), scr: purseOf(from).scr - Number(value / 10n ** 18n) });
      return hash;
    }
    nonces.set(wallet(from), (nonces.get(wallet(from)) ?? 0) + 1);
    return `0x${'ab'.repeat(32)}`;
  },
  eth_getTransactionReceipt: ([hash]) => {
    const transfer = transfers.find((one) => one.hash === hash);
    if (transfer && !purseOf(transfer.from).mined) return null;
    const topic = (address) => `0x${address.slice(2).padStart(64, '0')}`;
    return receipt(hash, transfer ? [{ address: TOKEN, topics: [TRANSFER_EVENT, topic(transfer.from), topic(transfer.to)], data: word(transfer.value) }] : []);
  },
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
      if (!body) return res.end(JSON.stringify({ message: 'OK', result: transfers.map((one) => ({ ...one, value: String(one.value) })) }));
      const calls = JSON.parse(body);
      res.end(JSON.stringify(Array.isArray(calls) ? calls.map(answer) : answer(calls)));
    });
  })
  .listen(Number(process.argv[2]), '127.0.0.1');
