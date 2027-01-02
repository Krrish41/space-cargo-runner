import { useEffect, useState } from 'react';
import { Check, Copy } from 'lucide-react';

export function CopyButton({ text, label, done, className = 'wallet-stage__ghost-btn' }: { text: string; label: string; done: string; className?: string }) {
  const [result, setResult] = useState<string | null>(null);

  useEffect(() => {
    if (!result) return;
    const timer = setTimeout(() => setResult(null), 2200);
    return () => clearTimeout(timer);
  }, [result]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setResult(done);
    } catch {
      setResult('Copying is blocked here');
    }
  };

  return (
    <button type="button" onClick={copy} className={className}>
      {result === done ? <Check size={16} /> : <Copy size={16} />} {result ?? label}
    </button>
  );
}
