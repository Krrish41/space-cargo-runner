import { ethers } from 'ethers';

const NONCE_ABI = ['function nonces(address) view returns (uint256)'];

/** How many rewards this wallet has claimed on-chain, which is also its next valid nonce. */
export async function readClaimNonce(walletAddress: string): Promise<number> {
  const contractAddress = process.env.TOKEN_CONTRACT_ADDRESS;
  if (!contractAddress) throw new Error('TOKEN_CONTRACT_ADDRESS is not set');

  const request = new ethers.FetchRequest(process.env.RPC_URL || 'https://mainnet-rpc.scai.network');
  request.timeout = 15_000;
  const chainId = parseInt(process.env.CHAIN_ID || '34', 10);
  const provider = new ethers.JsonRpcProvider(request, chainId, { staticNetwork: true });
  try {
    const contract = new ethers.Contract(contractAddress, NONCE_ABI, provider);
    return Number(await contract.nonces(walletAddress));
  } finally {
    provider.destroy();
  }
}
