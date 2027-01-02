import { ethers } from 'ethers';

const ABI = ['function nonces(address) view returns (uint256)', 'function hasRole(bytes32, address) view returns (bool)'];

/** The token contract. The game has the same address in apps/frontend/src/contracts/SpaceCargoToken.ts. */
export const TOKEN_CONTRACT = '0x731d200CE455F3b03deb10688Bea3B018aDe19B9';

/** The blockchain cannot be asked right now. The message is for the player. */
export class ChainError extends Error {}

async function askNode<T>(question: (provider: ethers.JsonRpcProvider) => Promise<T>, comfort: string): Promise<T> {
  const request = new ethers.FetchRequest(process.env.RPC_URL || 'https://mainnet-rpc.scai.network');
  request.timeout = 15_000;
  const chainId = parseInt(process.env.CHAIN_ID || '34', 10);
  const provider = new ethers.JsonRpcProvider(request, chainId, { staticNetwork: true });
  try {
    return await question(provider);
  } catch (error) {
    // An empty answer means that there is no contract at this address. It happened in the summer of 2026,
    // when SecureChain was reset to an older block and everything after it was gone.
    if (ethers.isError(error, 'BAD_DATA')) {
      console.error(`No token contract at ${TOKEN_CONTRACT}. Deploy it again (docs/deployment.md).`);
      throw new ChainError('Withdrawals are not available right now. Your credits stay with your pilot.');
    }
    console.error('The blockchain node did not answer:', error);
    throw new ChainError(`The blockchain does not answer right now. Try again later. ${comfort}`);
  } finally {
    provider.destroy();
  }
}

const askContract = <T>(question: (contract: ethers.Contract) => Promise<T>): Promise<T> =>
  askNode((provider) => question(new ethers.Contract(TOKEN_CONTRACT, ABI, provider)), 'No credits were taken.');

/** What happened in a transaction, or null while it is not in a block. */
export const readReceipt = (hash: string) => askNode(
  (provider) => provider.send('eth_getTransactionReceipt', [hash]) as Promise<{ status: string; logs: { address: string; topics: string[]; data: string }[] } | null>,
  'Your payment is not lost.',
);

/** How many rewards this wallet has claimed on-chain, which is also its next valid nonce. */
export const readClaimNonce = (wallet: string): Promise<number> => askContract(async (contract) => Number(await contract.nonces(wallet)));

/**
 * Whether withdrawals work, in one line for the log and the admin panel. Without it, a wrong address or
 * key would show only when a player withdraws. A new contract needs the address of the signer.
 */
export async function describeWithdrawals(): Promise<{ ok: boolean; message: string }> {
  const key = process.env.GAME_SERVER_PRIVATE_KEY;
  if (!key) return { ok: false, message: 'Withdrawals are off: GAME_SERVER_PRIVATE_KEY is not set.' };
  let signer: string;
  try {
    signer = new ethers.Wallet(key).address;
  } catch {
    return { ok: false, message: 'Withdrawals are off: GAME_SERVER_PRIVATE_KEY is not a valid key.' };
  }
  try {
    const ok = await askContract<boolean>((contract) => contract.hasRole(ethers.id('GAME_SERVER_ROLE'), signer));
    const message = ok
      ? `Withdrawals are on. The contract ${TOKEN_CONTRACT} accepts the signer ${signer}.`
      : `Withdrawals will fail: the contract ${TOKEN_CONTRACT} does not accept the signer ${signer}.`;
    return { ok, message };
  } catch {
    return { ok: false, message: `Withdrawals do not work right now: no answer from the contract ${TOKEN_CONTRACT}. The signer is ${signer}.` };
  }
}
