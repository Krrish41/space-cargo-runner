import { useState } from 'react';
import type { FormEvent } from 'react';
import { useEscape } from '../lib/useEscape';
import { renamePilot } from '../lib/session';
import { useStore } from '../store/useStore';

export default function EditPilotModal({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState(useStore.getState().user.username);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  useEscape(onClose);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (trimmed.length < 3) {
      setError('Use at least 3 characters.');
      return;
    }
    setSaving(true);
    const problem = await renamePilot(trimmed);
    setSaving(false);
    if (problem) setError(problem);
    else onClose();
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="edit-pilot-title">
      <div className="crt-panel edit-pilot-modal">
        <h2 className="title" id="edit-pilot-title">UPDATE PILOT CALLSIGN</h2>
        <form onSubmit={save}>
          <input
            type="text"
            className="console-input"
            aria-label="Pilot name"
            placeholder="ENTER CALLSIGN"
            value={name}
            onChange={(event) => setName(event.target.value)}
            onFocus={(event) => event.target.select()}
            maxLength={20}
            autoComplete="off"
            spellCheck={false}
            autoFocus
          />
          {error && <p className="notice notice-error" role="alert">{error}</p>}
          <div className="button-row">
            <button type="button" className="physical-btn" onClick={onClose} disabled={saving}>Cancel</button>
            <button type="submit" className="physical-btn primary" disabled={saving}>{saving ? 'Saving...' : 'Confirm'}</button>
          </div>
        </form>
      </div>
    </div>
  );
}
