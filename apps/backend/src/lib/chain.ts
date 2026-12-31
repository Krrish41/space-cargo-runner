import { ethers } from 'ethers';

const ABI = ['function nonces(address) view returns (uint256)', 'function hasRole(bytes32, address) view returns (bool)'];

/** The blockchain cannot be asked right now. The message is for the player. */
export class ChainError extends Error {}

/** The token contract, written the same way every time, so that stored addresses can be compared. */
export function tokenContract(): string {
  if (!process.env.TOKEN_CONTRACT_ADDRESS) throw new Error('TOKEN_CONTRACT_ADDRESS is not set');
  return ethers.getAddress(process.env.TOKEN_CONTRACT_ADDRESS);
}

async function askContract<T>(question: (contract: ethers.Contract) => Promise<T>): Promise<T> {
  const address = tokenContract();
  const request = new ethers.FetchRequest(process.env.RPC_URL || 'https://mainnet-rpc.scai.network');
  request.timeout = 15_000;
  const chainId = parseInt(process.env.CHAIN_ID || '34', 10);
  const provider = new ethers.JsonRpcProvider(request, chainId, { staticNetwork: true });
  try {
    return await question(new ethers.Contract(address, ABI, provider));
  } catch (error) {
    // An empty answer means that there is no contract at this address. It happened in the summer of 2026,
    // when SecureChain was reset to an older block and everything after it was gone.
    if (ethers.isError(error, 'BAD_DATA')) {
      console.error(`No token contract at ${address}. Deploy it again and set TOKEN_CONTRACT_ADDRESS.`);
      throw new ChainError('Withdrawals are not available right now. Your credits stay with your pilot.');
    }
    console.error('The blockchain node did not answer:', error);
    throw new ChainError('The blockchain does not answer right now. Try again later. No credits were taken.');
  } finally {
    provider.destroy();
  }
}

/** How many rewards this wallet has claimed on-chain, which is also its next valid nonce. */
export const readClaimNonce = (wallet: string): Promise<number> => askContract(async (contract) => Number(await contract.nonces(wallet)));

/**
 * One line for the log when the server starts. Without it, a wrong address or key would show only
 * when a player withdraws. A new contract needs the address of the signer (docs/deployment.md).
 */
export async function describeWithdrawals(): Promise<string> {
  const { GAME_SERVER_PRIVATE_KEY: key, TOKEN_CONTRACT_ADDRESS: address } = process.env;
  if (!key) return 'Withdrawals are off: GAME_SERVER_PRIVATE_KEY is not set.';
  const signer = new ethers.Wallet(key).address;
  if (!address) return `Withdrawals are off: TOKEN_CONTRACT_ADDRESS is not set. The signer is ${signer}.`;
  try {
    const accepted = await askContract((contract) => contract.hasRole(ethers.id('GAME_SERVER_ROLE'), signer));
    return accepted
      ? `Withdrawals are on. The contract ${address} accepts the signer ${signer}.`
      : `Withdrawals will fail: the contract ${address} does not accept the signer ${signer}.`;
  } catch {
    return `Withdrawals do not work right now: no answer from the contract ${address}. The signer is ${signer}.`;
  }
}
