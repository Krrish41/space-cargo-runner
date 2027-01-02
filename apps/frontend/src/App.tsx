import { lazy, Suspense, useEffect, useState } from 'react';
import type { ComponentType } from 'react';
import EditPilotModal from './components/EditPilotModal';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Hud, QuickControls } from './components/Hud';
import { PlayerPanel } from './components/PlayerPanel';
import { GameOverScreen } from './components/screens/GameOverScreen';
import { GuideScreen } from './components/screens/GuideScreen';
import { LeaderboardScreen } from './components/screens/LeaderboardScreen';
import { Dashboard, MenuScreen } from './components/screens/MenuScreen';
import { PauseScreen } from './components/screens/PauseScreen';
import { ShopScreen } from './components/screens/ShopScreen';
import { WithdrawScreen } from './components/screens/WithdrawScreen';
import { Dock } from './dock/Dock';
import { startSession } from './lib/session';
import { useStore } from './store/useStore';
import type { GameScreen } from './store/useStore';
import { useWallet, walletOfLastVisit } from './wallet/walletStore';
import './styles/console.css';
import './styles/menu.css';

const HangarScreen = lazy(() => import('./components/screens/HangarScreen').then((module) => ({ default: module.HangarScreen })));
const RecordsScreen = lazy(() => import('./components/screens/RecordsScreen').then((module) => ({ default: module.RecordsScreen })));
const PhaserGame = lazy(() => import('./game/PhaserGame'));
const WalletLayer = lazy(() => walletOfLastVisit().then(() => import('./wallet/WalletLayer')));

const SCREENS: Partial<Record<GameScreen, ComponentType>> = {
  MENU: MenuScreen,
  PAUSED: PauseScreen,
  GAME_OVER: GameOverScreen,
  SHOP: ShopScreen,
  LEADERBOARD: LeaderboardScreen,
  HOW_TO_PLAY: GuideScreen,
  ACHIEVEMENTS: RecordsScreen,
  HANGAR: HangarScreen,
  WITHDRAW: WithdrawScreen,
};

export default function App() {
  const gameState = useStore((state) => state.gameState);
  const walletWanted = useWallet((state) => state.wanted);
  const walletOpen = useWallet((state) => state.modalOpen);
  const [renaming, setRenaming] = useState(false);
  const Screen = SCREENS[gameState];
  const inRun = gameState === 'PLAYING' || gameState === 'PAUSED';

  useEffect(startSession, []);

  // The game must not run on behind a dialog.
  useEffect(() => {
    const { gameState: screen, togglePause } = useStore.getState();
    if ((renaming || walletOpen) && screen === 'PLAYING') togglePause();
  }, [renaming, walletOpen]);

  // Escape pauses a run and leaves any other screen. Open dialogs handle it themselves.
  useEffect(() => {
    if (renaming || walletOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.repeat) return;
      const { gameState: screen, togglePause, setGameState } = useStore.getState();
      if (screen === 'PLAYING' || screen === 'PAUSED') togglePause();
      else setGameState('MENU');
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [renaming, walletOpen]);

  return (
    <>
      <ErrorBoundary message="The game engine could not be loaded. Check your connection and reload the page.">
        <Suspense fallback={null}>
          <PhaserGame />
        </Suspense>
      </ErrorBoundary>
      <Dock />

      <div className={`console-overlay screen-${gameState.toLowerCase().replaceAll('_', '-')}`}>
        <Hud visible={inRun} />
        {inRun && <QuickControls />}
        <PlayerPanel onRename={() => setRenaming(true)} />
        <main className="center-stage">
          <ErrorBoundary key={gameState} message="This page could not be loaded. Check your connection and reload.">
            <Suspense fallback={null}>{Screen && <Screen />}</Suspense>
          </ErrorBoundary>
        </main>
        {gameState === 'MENU' && <Dashboard />}
      </div>

      {walletWanted && (
        <ErrorBoundary message="The wallet could not be loaded. The game still works without it.">
          <Suspense fallback={null}>
            <WalletLayer />
          </Suspense>
        </ErrorBoundary>
      )}
      {renaming && <EditPilotModal onClose={() => setRenaming(false)} />}
    </>
  );
}
