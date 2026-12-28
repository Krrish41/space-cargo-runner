import { useStore } from '../../store/useStore';
import { Panel } from './Panel';

export function HangarScreen() {
  const skins = useStore((state) => state.shipSkins);
  const selected = useStore((state) => state.selectedSkinId);
  const { selectSkin } = useStore.getState();

  return (
    <Panel title="SHIP HANGAR" exit="Exit Hangar">
      <div className="skin-grid">
        {skins.map((skin) => (
          <button
            key={skin.id}
            className={`skin-card ${selected === skin.id ? 'selected' : ''}`}
            aria-pressed={selected === skin.id}
            onClick={() => selectSkin(skin.id)}
            disabled={!skin.unlocked}
          >
            <span className="card-heading">
              <span className="skin-swatch" style={{ background: skin.color }} />
              <strong>{skin.name}</strong>
            </span>
            <small>{!skin.unlocked ? skin.unlock : selected === skin.id ? 'Equipped' : 'Available'}</small>
          </button>
        ))}
      </div>
    </Panel>
  );
}
