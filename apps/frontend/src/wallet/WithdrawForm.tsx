import { useState } from 'react';
import { QueryClientProvider, useQuery } from '@tanstack/react-query';
import { ArrowDownToLine } from 'lucide-react';
import { formatEther } from 'viem';
import { useConnection, useReadContract, useWaitForTransactionReceipt, useWriteContract, WagmiContext } from 'wagmi';
import { CONTRACT_ADDRESS, SPACE_CARGO_TOKEN_ABI } from '../contracts/SpaceCargoToken';
import { loadOpenClaim, requestReward } from '../lib/session';
import { useStore } from '../store/useStore';
import { toGameNetwork, withAccess } from './access';
import { queryClient, secureChain, wagmiConfig } from './config';

export default function WithdrawForm() {
  return (
    // Only the context: WalletLayer has the WagmiProvider, and a second one would drop the connection.
    <WagmiContext.Provider value={wagmiConfig}>
      <QueryClientProvider client={queryClient}>
        <Form />
      </QueryClientProvider>
    </WagmiContext.Provider>
  );
}

/** Wallet errors are pages long. Show the first line, and plain words when the player said no. */
function explain(error: unknown): string {
  const { shortMessage, message } = (error ?? {}) as { shortMessage?: string; message?: string };
  const text = shortMessage || message || 'The transaction failed.';
  if (/rejected|denied/i.test(text)) return 'You cancelled the transaction. Press the button again to finish it; no more credits are taken.';
  return text.split('\n')[0];
}

function Form() {
  const { address } = useConnection();
  const credits = useStore((state) => state.user.coins);
  const minimum = useStore((state) => state.gameConfig.minClaimAmount);
  const pilotId = useStore((state) => state.user.publicId);
  const online = useStore((state) => state.connection === 'online');
  const [amount, setAmount] = useState('');
  const [step, setStep] = useState<'idle' | 'preparing' | 'wallet'>('idle');
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const { mutateAsync: writeContract, data: hash, reset } = useWriteContract();
  const receipt = useWaitForTransactionReceipt({ hash, chainId: secureChain.id });
  const balance = useReadContract({
    address: CONTRACT_ADDRESS,
    abi: SPACE_CARGO_TOKEN_ABI,
    functionName: 'balanceOf',
    args: address ? [address] : undefined,
    chainId: secureChain.id,
    // Read again once a claim has gone through.
    scopeKey: receipt.isSuccess ? hash : 'initial',
    query: { enabled: Boolean(address) },
  });

  // A withdrawal that was started earlier: it waits for the admin, or for the player's wallet.
  const openClaim = useQuery({ queryKey: ['open-claim', pilotId], queryFn: loadOpenClaim, enabled: online, staleTime: 0, retry: 1 });
  const open = receipt.isSuccess ? null : openClaim.data ?? null;
  const inReview = open?.status === 'pending';

  const value = open ? open.amount : Number(amount);
  const valid = open ? !inReview : Number.isInteger(value) && value >= minimum && value <= credits;
  const confirming = Boolean(hash) && receipt.isLoading;
  const busy = step !== 'idle' || confirming;

  const checkAgain = async () => {
    setNote(null);
    const { data, isError } = await openClaim.refetch();
    if (isError) setNote('The server is not reachable right now. Try again in a moment.');
    else if (data === null) setNote('Your withdrawal was not approved. The credits are back in your balance.');
  };

  const withdraw = async () => {
    setError(null);
    setNote(null);
    reset();
    try {
      setStep('preparing');
      const reward = await requestReward(value);
      void openClaim.refetch();
      if (reward.review) {
        setAmount('');
        return;
      }
      if (reward.reissued && !open) setNote(`Finishing your earlier withdrawal of ${reward.amount} credits first.`);
      setStep('wallet');
      await toGameNetwork();
      await withAccess(() =>
        writeContract({
          address: CONTRACT_ADDRESS,
          abi: SPACE_CARGO_TOKEN_ABI,
          functionName: 'claimReward',
          args: [BigInt(reward.tokenAmount), BigInt(reward.nonce), reward.signature as `0x${string}`],
          chainId: secureChain.id,
        })
      );
      setAmount('');
    } catch (reason) {
      setError(explain(reason));
    } finally {
      setStep('idle');
    }
  };

  const label = step === 'preparing' ? 'Preparing...'
    : step === 'wallet' ? 'Check wallet...'
      : confirming ? 'Confirming...'
        : open ? 'FINISH WITHDRAWAL' : 'WITHDRAW';

  return (
    <div className="withdraw-box">
      <div className="withdraw-heading">
        <div>
          <span className="withdraw-title">WITHDRAW TO WALLET</span>
          <span className="withdraw-subtitle">Turn credits into SCR tokens on SecureChain</span>
        </div>
        <ArrowDownToLine size={28} color="#ffd166" />
      </div>

      {balance.data !== undefined && (
        <div className="withdraw-balance">ON-CHAIN BALANCE: {Math.floor(Number(formatEther(balance.data)))} SCR</div>
      )}

      <form
        className="withdraw-row"
        onSubmit={(event) => {
          event.preventDefault();
          if (valid && !busy) void withdraw();
        }}
      >
        {!open && (
          <input
            type="number"
            inputMode="numeric"
            aria-label="Credits to withdraw"
            placeholder={`Amount (min ${minimum})`}
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
            min={minimum}
            max={credits}
          />
        )}
        {inReview ? (
          <button type="button" className="physical-btn withdraw-btn" disabled={openClaim.isFetching} onClick={() => void checkAgain()}>
            {openClaim.isFetching ? 'Checking...' : 'CHECK AGAIN'}
          </button>
        ) : (
          <button type="submit" className="physical-btn withdraw-btn" disabled={!valid || busy}>{label}</button>
        )}
      </form>

      <div role="status">
        {inReview && (
          <p className="notice">
            Your withdrawal of {open.amount} credits is waiting for approval. The first withdrawals of new pilots and large ones
            are checked by hand. Come back later and finish it here.
          </p>
        )}
        {open && !inReview && !busy && !error && (
          <p className="notice">Your withdrawal of {open.amount} credits is ready. Confirm it in your wallet to get the tokens.</p>
        )}
        {!open && credits < minimum && <p className="notice">You need at least {minimum} credits to withdraw.</p>}
        {note && <p className="notice">{note}</p>}
        {error && <p className="notice notice-error">{error}</p>}
        {receipt.isError && <p className="notice notice-error">The transaction failed on-chain. Press the button to try again; no more credits are taken.</p>}
        {receipt.isSuccess && <p className="notice notice-ok">Tokens claimed. Check your wallet.</p>}
      </div>
    </div>
  );
}
