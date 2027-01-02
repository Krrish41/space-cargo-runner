import { useState } from 'react';
import type { ReactNode } from 'react';
import { keepPreviousData, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { ArrowRight } from 'lucide-react';
import { encodeFunctionData, formatEther } from 'viem';
import type { Hex } from 'viem';
import { useConnection, useReadContract, useWaitForTransactionReceipt, WagmiContext } from 'wagmi';
import { CONTRACT_ADDRESS, SPACE_CARGO_TOKEN_ABI } from '../contracts/SpaceCargoToken';
import { formatDate } from '../lib/format';
import { loadOpenClaim, requestReward } from '../lib/session';
import type { OpenClaim } from '../lib/session';
import { useStore } from '../store/useStore';
import { explain, sendTransaction } from './access';
import { sameAddress } from './address';
import { CopyButton } from './CopyButton';
import { queryClient, secureChain, wagmiConfig } from './config';

/** On a low screen the result, or the button below it, would appear outside the visible part of the panel. */
function intoView(part: HTMLElement | null) {
  part?.closest('.withdraw-box')?.querySelector('.withdraw-row')?.scrollIntoView({ block: 'nearest' });
  part?.scrollIntoView({ block: 'nearest' });
}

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

/** The withdrawal this window is working on, or has just finished. */
interface Sent {
  credits: number;
  tokens: number;
  /** When its credits left the game, if that was before this moment. */
  earlier?: string;
  /** Tells it apart from the next one that waits. */
  createdAt?: string;
  more: number;
}

const count = (value: number) => value.toLocaleString('en');
const inTokens = (amount: string) => Math.floor(Number(formatEther(BigInt(amount))));
const day = (iso: string) => (formatDate(iso) === formatDate(new Date().toISOString()) ? 'earlier today' : `on ${formatDate(iso)}`);

function Form() {
  const { address } = useConnection();
  const credits = useStore((state) => state.user.coins);
  const { minClaimAmount: minimum, coinToTokenRate: rate } = useStore((state) => state.gameConfig);
  const pilotId = useStore((state) => state.user.publicId);
  const online = useStore((state) => state.connection === 'online');
  const [amount, setAmount] = useState('');
  const [step, setStep] = useState<'idle' | 'preparing' | 'wallet'>('idle');
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const [sent, setSent] = useState<Sent | null>(null);
  const [hash, setHash] = useState<Hex>();
  /** The last one that went through: the balance does not fall back while the next one runs, and it is never offered again. */
  const [paid, setPaid] = useState<{ hash?: Hex; createdAt?: string }>({});
  const receipt = useWaitForTransactionReceipt({ hash, chainId: secureChain.id });
  const finished = receipt.isSuccess ? sent : null;
  const balance = useReadContract({
    address: CONTRACT_ADDRESS,
    abi: SPACE_CARGO_TOKEN_ABI,
    functionName: 'balanceOf',
    args: address ? [address] : undefined,
    chainId: secureChain.id,
    // Read again once a claim has gone through.
    scopeKey: (receipt.isSuccess ? hash : paid.hash) ?? 'initial',
    query: { enabled: Boolean(address), placeholderData: keepPreviousData },
  });

  // A withdrawal that was started earlier: it waits for the admin, or for the player's wallet.
  const done = finished?.createdAt ?? paid.createdAt;
  const openClaim = useQuery({
    queryKey: ['open-claim', pilotId],
    queryFn: loadOpenClaim,
    enabled: online,
    staleTime: 0,
    retry: 1,
    // The server can need a moment to see that the last one is done.
    refetchInterval: ({ state: { data } }) => (data && data.createdAt === done ? 1500 : false),
  });
  const claim = openClaim.data ?? null;
  const notSeenYet = Boolean(claim && claim.createdAt === done);
  const open = notSeenYet ? null : claim;
  const inReview = open?.status === 'pending';
  const tokensOf = ({ amount: taken, tokenAmount }: OpenClaim) => (tokenAmount ? inTokens(tokenAmount) : taken * rate);

  const value = open ? open.amount : Number(amount);
  const valid = open ? !inReview : Number.isInteger(value) && value >= minimum && value <= credits;
  const confirming = Boolean(hash) && receipt.isLoading;
  const busy = step !== 'idle' || confirming;

  const startAgain = () => {
    setError(null);
    setNote(null);
    if (finished) setPaid({ hash, createdAt: finished.createdAt });
    setHash(undefined);
  };

  const checkAgain = async () => {
    startAgain();
    const { data, isError } = await openClaim.refetch();
    if (isError) setNote('The server is not reachable right now. Try again in a moment.');
    else if (data === null) setNote('Your withdrawal was not approved. The credits are back in the game.');
  };

  const withdraw = async () => {
    startAgain();
    setSent({ credits: value, tokens: open ? tokensOf(open) : value * rate, more: 0 });
    try {
      setStep('preparing');
      if (open) {
        // If it was finished in another window by now, the same request would start a new withdrawal.
        const { data, error: unreachable } = await openClaim.refetch();
        if (unreachable) throw unreachable;
        if (data?.createdAt !== open.createdAt) {
          setNote('This withdrawal is finished already. No credits were taken.');
          return;
        }
      }
      const reward = await requestReward(value);
      const listed = openClaim.refetch();
      if (reward.review) {
        setAmount('');
        return;
      }
      if (reward.reissued && !open) setNote(`Finishing your earlier withdrawal of ${count(reward.amount)} credits first.`);
      if (reward.contract && !sameAddress(reward.contract, CONTRACT_ADDRESS)) {
        setError('The token contract has changed. Reload the page, then finish your withdrawal here. No more credits are taken.');
        return;
      }
      setStep('wallet');
      const data = encodeFunctionData({
        abi: SPACE_CARGO_TOKEN_ABI,
        functionName: 'claimReward',
        args: [BigInt(reward.tokenAmount), BigInt(reward.nonce), reward.signature as Hex],
      });
      const transaction = await sendTransaction(CONTRACT_ADDRESS, data);
      const { data: own } = await listed;
      setSent({
        credits: reward.amount,
        tokens: inTokens(reward.tokenAmount),
        earlier: reward.reissued ? own?.createdAt : undefined,
        createdAt: own?.createdAt,
        more: own?.more ?? 0,
      });
      setHash(transaction);
      setAmount('');
    } catch (reason) {
      setError(explain(reason, 'You cancelled the transaction. Press the button again to finish it; no more credits are taken.'));
    } finally {
      setStep('idle');
    }
  };

  const problem = error ?? (receipt.isError ? 'The transaction failed on-chain. Press the button to try again; no more credits are taken.' : null);
  const waiting = open && open.more !== undefined ? open.more + 1 : 1;
  const nextIsLoading = Boolean(finished && notSeenYet && finished.more > 0);

  let heading = 'NEW WITHDRAWAL';
  let text: ReactNode = valid
    ? `${count(value)} credits leave the game at once, and ${count(value * rate)} SCR come to your wallet. You also pay the network fee.`
    : `1 credit gives ${count(rate)} SCR. The credits leave the game at once, and you also pay the network fee.`;
  if (busy && sent) {
    heading = `${count(sent.tokens)} SCR TO YOUR WALLET`;
    text = step === 'preparing' ? 'Your withdrawal is being prepared.'
      : step === 'wallet' ? 'Confirm it in your wallet. You pay only the network fee.'
        : 'Waiting until the network has confirmed it.';
  } else if (open && inReview) {
    heading = 'WAITING FOR APPROVAL';
    text = `Your withdrawal of ${count(open.amount)} credits is waiting for approval: the first ones of new pilots and large ones are checked by hand. If it is refused, the credits come back.`;
  } else if (open) {
    heading = waiting > 1 ? `${waiting} WITHDRAWALS TO FINISH` : 'WITHDRAWAL TO FINISH';
    text = `You get ${count(tokensOf(open))} SCR now and pay only the network fee. The ${count(open.amount)} credits for it left the game ${day(open.createdAt)}, so your credits stay the same.`;
  } else if (credits < minimum) {
    text = `You need at least ${count(minimum)} credits to withdraw. 1 credit gives ${count(rate)} SCR.`;
  }

  const label = step === 'preparing' ? 'Preparing...'
    : step === 'wallet' ? 'Check wallet...'
      : confirming ? 'Confirming...'
        : nextIsLoading ? 'Loading...'
          : open ? 'FINISH WITHDRAWAL' : 'WITHDRAW';
  const places = [
    ['IN GAME', `${count(credits)} credits`],
    ['IN WALLET', balance.data !== undefined ? `${count(Math.floor(Number(formatEther(balance.data))))} SCR` : balance.isError ? 'Not reachable' : '... SCR'],
  ];

  const nextOne = open && (waiting > 1
    ? `${waiting} more are waiting, the next one with ${count(tokensOf(open))} SCR.`
    : `One more is waiting, with ${count(tokensOf(open))} SCR.`);

  return (
    <div className="withdraw-box">
      <dl className="withdraw-places">
        {places.map(([place, holds], i) => (
          <div key={place}>
            {i > 0 && <ArrowRight size={22} aria-hidden="true" />}
            <dt>{place}</dt>
            <dd className="withdraw-balance">{holds}</dd>
          </div>
        ))}
      </dl>

      {openClaim.isLoading && !busy ? <p className="notice">Loading...</p> : (
        <>
          <div role="status" className="withdraw-state">
            {finished && (
              <div className="notice notice-ok" ref={intoView}>
                <p>
                  {count(finished.tokens)} SCR arrived in your wallet.{' '}
                  {finished.earlier
                    ? `Your credits stay the same: these ${count(finished.credits)} left the game ${day(finished.earlier)}.`
                    : `${count(finished.credits)} credits left the game for it.`}
                </p>
              </div>
            )}
            {finished && (open || nextIsLoading) && <p className="notice">{nextOne ?? (finished.more > 1 ? `${finished.more} more are waiting.` : 'One more is waiting.')}</p>}
            {finished && !open && !nextIsLoading && (
              <div className="notice">
                <p>If your wallet does not list SCR, add this address:</p>
                <div className="token-address">
                  <code><span>{CONTRACT_ADDRESS.slice(0, -6)}</span>{CONTRACT_ADDRESS.slice(-6)}</code>
                </div>
              </div>
            )}
            {!finished && <h3 className="withdraw-title" ref={open ? intoView : undefined}>{heading}</h3>}
            {!finished && (problem
              ? <p className="notice notice-error" ref={intoView}>{problem}</p>
              : <p className="notice">{note ?? text}</p>)}
          </div>

          <form
            className="withdraw-row"
            onSubmit={(event) => {
              event.preventDefault();
              if (valid && !busy) void withdraw();
            }}
          >
            {finished && !open && !nextIsLoading ? (
              <>
                <CopyButton text={CONTRACT_ADDRESS} label="Copy address" done="Address copied" className="physical-btn" />
                {/* The keys keep React from turning the pressed button into the one that sends the form. */}
                <button key="more" type="button" className="physical-btn withdraw-btn" onClick={startAgain}>Withdraw more</button>
              </>
            ) : (
              <>
                {!open && !busy && !finished && (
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
                {inReview && !busy ? (
                  <button key="check" type="button" className="physical-btn withdraw-btn" disabled={openClaim.isFetching} onClick={() => void checkAgain()}>
                    {openClaim.isFetching ? 'Checking...' : 'CHECK AGAIN'}
                  </button>
                ) : (
                  <button key="send" type="submit" className="physical-btn withdraw-btn" disabled={!valid || busy}>{label}</button>
                )}
              </>
            )}
          </form>
        </>
      )}

      {!finished && <p className="withdraw-about">SCR is the game's own token on SecureChain. It has no price, and the game does not take it back.</p>}
    </div>
  );
}
