import { useState } from 'react';
import { QueryClientProvider, useQuery } from '@tanstack/react-query';
import { ArrowDownToLine } from 'lucide-react';
import { encodeFunctionData, formatEther } from 'viem';
import type { Hex } from 'viem';
import { useConnection, useReadContract, useWaitForTransactionReceipt, WagmiContext } from 'wagmi';
import { CONTRACT_ADDRESS, SPACE_CARGO_TOKEN_ABI } from '../contracts/SpaceCargoToken';
import { loadOpenClaim, requestReward } from '../lib/session';
import { useStore } from '../store/useStore';
import { explain, sendTransaction } from './access';
import { sameAddress } from './address';
import { CopyButton } from './CopyButton';
import { queryClient, secureChain, wagmiConfig } from './config';

/** On a low screen the result would appear below the visible part of the panel. */
const intoView = (part: HTMLElement | null) => part?.scrollIntoView({ block: 'nearest' });

export default function WithdrawForm() {
  return (
    // Only the context, as in WalletLayer. See restoreConnection.
    <WagmiContext.Provider value={wagmiConfig}>
      <QueryClientProvider client={queryClient}>
        <Form />
      </QueryClientProvider>
    </WagmiContext.Provider>
  );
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

  const [hash, setHash] = useState<Hex>();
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
    setHash(undefined);
    try {
      setStep('preparing');
      const reward = await requestReward(value);
      void openClaim.refetch();
      if (reward.review) {
        setAmount('');
        return;
      }
      if (reward.reissued && !open) setNote(`Finishing your earlier withdrawal of ${reward.amount} credits first.`);
      if (reward.contract && !sameAddress(reward.contract, CONTRACT_ADDRESS)) {
        setError('The token contract has changed. Reload the page, then finish your withdrawal here. No more credits are taken.');
        return;
      }
      setStep('wallet');
      const claim = encodeFunctionData({
        abi: SPACE_CARGO_TOKEN_ABI,
        functionName: 'claimReward',
        args: [BigInt(reward.tokenAmount), BigInt(reward.nonce), reward.signature as Hex],
      });
      setHash(await sendTransaction(CONTRACT_ADDRESS, claim));
      setAmount('');
    } catch (reason) {
      setError(explain(reason, 'You cancelled the transaction. Press the button again to finish it; no more credits are taken.'));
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
        {note && <p className="notice" ref={intoView}>{note}</p>}
        {error && <p className="notice notice-error" ref={intoView}>{error}</p>}
        {receipt.isError && <p className="notice notice-error" ref={intoView}>The transaction failed on-chain. Press the button to try again; no more credits are taken.</p>}
        {receipt.isSuccess && (
          <div className="notice notice-ok" ref={intoView}>
            <p>Tokens claimed. If your wallet does not list them, import the token with this address:</p>
            <div className="token-address">
              <code><span>{CONTRACT_ADDRESS.slice(0, -6)}</span>{CONTRACT_ADDRESS.slice(-6)}</code>
              <CopyButton text={CONTRACT_ADDRESS} label="Copy address" done="Address copied" />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
