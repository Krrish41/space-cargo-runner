import { useState } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { BURN_ADDRESS } from 'shared';
import { encodeFunctionData, formatEther, parseEther } from 'viem';
import { useBalance, useConnection, useReadContract, WagmiContext } from 'wagmi';
import { Step } from '../components/screens/HangarScreen';
import { CONTRACT_ADDRESS, SPACE_CARGO_TOKEN_ABI } from '../contracts/SpaceCargoToken';
import type { PaintLook } from '../lib/paints';
import { payments } from '../lib/payments';
import { findPayments } from '../lib/session';
import { useStore } from '../store/useStore';
import { explain, sendTransaction } from './access';
import { queryClient, secureChain, wagmiConfig } from './config';

interface PurchaseProps {
  look: PaintLook;
  /** Why the last payment did not count. */
  refused: string | null;
  onPaid: () => void;
}

export default function PaintPurchase(props: PurchaseProps) {
  return (
    // Only the context, as in WalletLayer. See restoreConnection.
    <WagmiContext.Provider value={wagmiConfig}>
      <QueryClientProvider client={queryClient}>
        <Purchase {...props} />
      </QueryClientProvider>
    </WagmiContext.Provider>
  );
}

/** Pays for a paint with one transfer of SCR. */
function Purchase({ look, refused, onPaid }: PurchaseProps) {
  const { address } = useConnection();
  const [step, setStep] = useState<'idle' | 'checking' | 'wallet'>('idle');
  const [problem, setProblem] = useState(refused);
  const scr = useReadContract({
    address: CONTRACT_ADDRESS,
    abi: SPACE_CARGO_TOKEN_ABI,
    functionName: 'balanceOf',
    args: address ? [address] : undefined,
    chainId: secureChain.id,
    query: { enabled: Boolean(address), staleTime: 0 },
  });
  const fee = useBalance({ address, chainId: secureChain.id, query: { staleTime: 0 } });

  const buy = async () => {
    setProblem(null);
    setStep('checking');
    try {
      // Perhaps it is paid already, from another browser or by a page that was closed too early. The hangar then shows it.
      await findPayments();
      if (!useStore.getState().user.paints?.includes(look.id)) {
        setStep('wallet');
        const data = encodeFunctionData({ abi: SPACE_CARGO_TOKEN_ABI, functionName: 'transfer', args: [BURN_ADDRESS, parseEther(String(look.price))] });
        const hash = await sendTransaction(CONTRACT_ADDRESS, data);
        payments.add({ hash, paint: look.id, at: Date.now() });
        onPaid();
      }
    } catch (error) {
      setProblem(explain(error, 'You cancelled the payment. Nothing was paid.'));
    }
    setStep('idle');
  };

  const askAgain = () => {
    void scr.refetch();
    void fee.refetch();
  };
  const button = `Buy for ${look.price} SCR`;

  if (step === 'checking') return <Step text="Getting your payment ready." button="Preparing..." />;
  if (step === 'wallet') return <Step text="Confirm the payment in your wallet." button="Check wallet..." />;
  if (scr.isError || fee.isError) return <Step error text="Your wallet's balance can't be read right now." button="Try again" onClick={askAgain} />;
  if (scr.data === undefined || !fee.data) return <Step text="Looking into your wallet." button="Loading..." />;
  const have = Math.floor(Number(formatEther(scr.data))).toLocaleString('en');
  if (scr.data < parseEther(String(look.price))) {
    return <Step text={`You have ${have} of ${look.price} SCR. You get SCR by withdrawing credits.`} button="Withdraw credits" onClick={() => useStore.getState().setGameState('WITHDRAW')} />;
  }
  if (fee.data.value === 0n) return <Step text="The network fee is paid in SCAI, and your wallet has none." button="Check again" onClick={askAgain} />;
  if (problem) return <Step error text={problem} button={button} onClick={() => void buy()} />;
  return <Step text={`You have ${have} SCR. The ${look.price} SCR are destroyed: nobody gets them, and you can't get them back.`} button={button} onClick={() => void buy()} />;
}
