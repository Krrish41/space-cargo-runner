import type { ReactNode } from 'react';
import { useStore } from '../../store/useStore';

interface PanelProps {
  title: string;
  exit: string;
  className?: string;
  /** Shown to the right of the title, for example the credit balance. */
  aside?: ReactNode;
  children: ReactNode;
}

/** The framed panel shared by all menu screens: title, scrolling content, exit button. */
export function Panel({ title, exit, className = 'meta-panel', aside, children }: PanelProps) {
  return (
    <div className={`crt-panel ${className}`}>
      <div className={`panel-header ${aside ? 'panel-header-split' : ''}`}>
        <h2 className="title">{title}</h2>
        {aside}
      </div>
      <div className="panel-body">{children}</div>
      <button className="physical-btn panel-exit" onClick={() => useStore.getState().setGameState('MENU')}>{exit}</button>
    </div>
  );
}
