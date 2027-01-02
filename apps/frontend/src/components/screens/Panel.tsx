import type { ReactNode } from 'react';
import { useStore } from '../../store/useStore';

interface PanelProps {
  title: string;
  exit: string;
  className?: string;
  /** Shown to the right of the title, for example the credit balance. */
  aside?: ReactNode;
  /** A button beside the exit. */
  beside?: ReactNode;
  children: ReactNode;
}

/** The framed panel shared by all menu screens: title, scrolling content, exit button. */
export function Panel({ title, exit, className = 'meta-panel', aside, beside, children }: PanelProps) {
  const leave = <button className="physical-btn panel-exit" onClick={() => useStore.getState().setGameState('MENU')}>{exit}</button>;
  return (
    <div className={`crt-panel ${className}`}>
      <div className={`panel-header ${aside ? 'panel-header-split' : ''}`}>
        <h2 className="title">{title}</h2>
        {aside}
      </div>
      <div className="panel-body">{children}</div>
      {beside ? <div className="panel-exits">{beside}{leave}</div> : leave}
    </div>
  );
}
