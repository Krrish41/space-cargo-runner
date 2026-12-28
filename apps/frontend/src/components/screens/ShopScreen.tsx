import { useState } from 'react';
import { ArrowRight, Coins } from 'lucide-react';
import { upgradeShip } from '../../lib/session';
import { useStore } from '../../store/useStore';
import { Panel } from './Panel';

type Stat = 'shield' | 'fuel';

export function CreditBalance() {
  const credits = useStore((state) => state.user.coins);
  return (
    <div className="credit-balance">
      CREDITS: {credits} <Coins size={18} className="spinning-coin" />
    </div>
  );
}

export function ShopScreen() {
  const shieldLevel = useStore((state) => state.shieldLevel);
  const fuelLevel = useStore((state) => state.fuelLevel);
  const config = useStore((state) => state.gameConfig);
  const [buying, setBuying] = useState<Stat | null>(null);
  const [error, setError] = useState<string | null>(null);

  const buy = async (stat: Stat) => {
    setBuying(stat);
    setError(await upgradeShip(stat));
    setBuying(null);
  };

  return (
    <Panel title="SHIP UPGRADES" exit="Exit Shop" className="shop-panel" aside={<CreditBalance />}>
      <UpgradeRow name="DEFLECTOR SHIELDS" unit="HP" kind="hull" level={shieldLevel} cost={shieldLevel * config.shieldUpgradeBaseCost} busy={buying !== null} onBuy={() => buy('shield')} />
      <UpgradeRow name="PLASMA FUEL CORE" unit="FUEL" kind="fuel" level={fuelLevel} cost={fuelLevel * config.fuelUpgradeBaseCost} busy={buying !== null} onBuy={() => buy('fuel')} />
      {error && <p className="notice notice-error" role="alert">{error}</p>}
    </Panel>
  );
}

interface UpgradeRowProps {
  name: string;
  unit: string;
  kind: 'hull' | 'fuel';
  level: number;
  cost: number;
  busy: boolean;
  onBuy: () => void;
}

function UpgradeRow({ name, unit, kind, level, cost, busy, onBuy }: UpgradeRowProps) {
  const affordable = useStore((state) => state.user.coins >= cost);
  return (
    <div className={`upgrade-row upgrade-${kind}`}>
      <div>
        <span className="upgrade-name">{name}</span>
        <span className="upgrade-step">LVL {level} <ArrowRight size={14} /> <b>LVL {level + 1}</b></span>
        <span className="upgrade-step">{unit} {level * 100} <ArrowRight size={14} /> <b className="upgrade-gain">{unit} {(level + 1) * 100}</b></span>
      </div>
      <button className="physical-btn upgrade-btn" onClick={onBuy} disabled={busy || !affordable}>
        UPGRADE ({cost} <Coins size={14} color="#ffd166" />)
      </button>
    </div>
  );
}
