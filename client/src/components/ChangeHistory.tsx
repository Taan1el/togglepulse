import React, { useEffect, useState } from 'react';
import type { FlagChange } from '../../../shared/types.js';
import { fetchChanges } from '../services/index.js';
import { describeChange, formatChangeTime } from '../utils/changeText.js';

export const CHANGE_HISTORY_LIMIT = 10;

interface ChangeHistoryProps {
  flagKey: string | null;
  // Changes whenever the flag is saved, so the list reloads after each change.
  version: string | undefined;
}

type HistoryState =
  | { status: 'loading' }
  | { status: 'ready'; changes: FlagChange[] }
  | { status: 'error' };

export const ChangeHistory: React.FC<ChangeHistoryProps> = ({ flagKey, version }) => {
  const [state, setState] = useState<HistoryState>({ status: 'loading' });

  useEffect(() => {
    if (!flagKey) return;
    let live = true;
    setState({ status: 'loading' });
    fetchChanges(flagKey, CHANGE_HISTORY_LIMIT)
      .then((changes) => {
        if (live) setState({ status: 'ready', changes });
      })
      .catch((err) => {
        console.error('Failed to load change history:', err);
        if (live) setState({ status: 'error' });
      });
    return () => {
      live = false;
    };
  }, [flagKey, version]);

  if (!flagKey) return null;

  return (
    <section aria-labelledby="history-heading" aria-busy={state.status === 'loading'}>
      <h2 className="section-heading" id="history-heading">Change history</h2>
      <p className="section-description">
        Latest changes to <span className="mono">{flagKey}</span> in every environment, newest first.
      </p>
      {state.status === 'loading' && <p className="result-empty">Loading changes</p>}
      {state.status === 'error' && (
        <output className="alert alert-error history-alert">The change history could not be loaded.</output>
      )}
      {state.status === 'ready' &&
        (state.changes.length === 0 ? (
          <p className="result-empty">No changes recorded for this flag yet.</p>
        ) : (
          <ol className="change-list">
            {state.changes.map((change) => (
              <li key={change.id}>
                <time className="change-time mono" dateTime={change.timestamp}>
                  {formatChangeTime(change.timestamp)}
                </time>
                <span className="change-text">{describeChange(change)}</span>
              </li>
            ))}
          </ol>
        ))}
    </section>
  );
};
