import { useStore } from '../../store/useStore';
import { Panel } from './Panel';

/** The ship stands in the dock behind this screen and takes on the chosen colour at once. */
export function HangarScreen() {
  const skins = useStore((state) => state.shipSkins);
  const selected = useStore((state) => state.selectedSkinId);
  const { selectSkin } = useStore.getState();

  return (
    <div className="hangar-screen">
      <div className="dock-slot" data-dock="ship" />
      <Panel title="SHIP HANGAR" exit="Exit Hangar" className="hangar-panel">
        <div className="skin-grid">
          {skins.map((skin) => (
            <button
              key={skin.id}
              className={`skin-card ${selected === skin.id ? 'selected' : ''}`}
              aria-pressed={selected === skin.id}
              onClick={() => selectSkin(skin.id)}
              disabled={!skin.unlocked}
            >
              <span className="skin-swatch" style={{ background: skin.color, color: skin.color }} />
              <strong>{skin.name}</strong>
              <small>{!skin.unlocked ? skin.unlock : selected === skin.id ? 'Equipped' : 'Available'}</small>
            </button>
          ))}
        </div>
      </Panel>
    </div>
  );
}
