import React, { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { createFlag } from '../services/index.js';
import { ErrorSummary, keyAndNameProblems, type Problem } from './ErrorSummary.js';

interface CreateFlagDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onCreated: (key: string) => void;
}

export const CreateFlagDialog: React.FC<CreateFlagDialogProps> = ({ isOpen, onClose, onCreated }) => {
  const [key, setKey] = useState('');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [tags, setTags] = useState('canary, rollout');
  const [rolloutPercentage, setRolloutPercentage] = useState(10);
  const [loading, setLoading] = useState(false);
  const [problems, setProblems] = useState<Problem[]>([]);
  const keyRef = useRef<HTMLInputElement>(null);

  // Focus starts in the form and goes back to the control that opened it when the dialog closes.
  useEffect(() => {
    if (!isOpen) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    keyRef.current?.focus();
    return () => { if (opener?.isConnected) opener.focus(); };
  }, [isOpen]);

  useEffect(() => { if (!isOpen) setProblems([]); }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const found = keyAndNameProblems(key, name);
    if (found.length > 0) {
      setProblems(found);
      return;
    }

    try {
      setLoading(true);
      setProblems([]);
      const tagArray = tags.split(',').map((t) => t.trim()).filter(Boolean);
      const newFlag = await createFlag({
        key,
        name,
        description,
        tags: tagArray,
        environments: { production: { rolloutPercentage } },
      });
      onCreated(newFlag.key);
      onClose();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'The flag could not be created. Try again.';
      setProblems([{ field: /key/i.test(message) ? 'new-key' : undefined, message }]);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="create-heading"
        onClick={(e) => e.stopPropagation()}
      >
        <form onSubmit={handleSubmit}>
          <div className="modal-header">
            <h2 id="create-heading">Create flag</h2>
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Close dialog">
              <X size={18} strokeWidth={1.75} aria-hidden="true" />
            </button>
          </div>

          <div className="modal-body">
            <div className="field">
              <label className="field-label" htmlFor="new-key">Flag key</label>
              <input
                id="new-key"
                ref={keyRef}
                type="text"
                value={key}
                onChange={(e) => setKey(e.target.value)}
                placeholder="checkout_v3_beta"
                aria-invalid={problems.some((p) => p.field === 'new-key') || undefined}
                aria-describedby={problems.some((p) => p.field === 'new-key') ? 'new-key-error' : undefined}
              />
              {problems.filter((p) => p.field === 'new-key').map((p) => <span key={p.message} className="field-error" id="new-key-error">{p.message}</span>)}
              <span className="field-help">Lowercased; anything except letters, digits, _ and - becomes _.</span>
            </div>
            <div className="field">
              <label className="field-label" htmlFor="new-name">Display name</label>
              <input
                id="new-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Instant checkout"
                aria-invalid={problems.some((p) => p.field === 'new-name') || undefined}
                aria-describedby={problems.some((p) => p.field === 'new-name') ? 'new-name-error' : undefined}
              />
              {problems.filter((p) => p.field === 'new-name').map((p) => <span key={p.message} className="field-error" id="new-name-error">{p.message}</span>)}
            </div>
            <div className="field">
              <label className="field-label" htmlFor="new-description">Description</label>
              <textarea
                id="new-description"
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="What it changes and when it can go to 100%"
              />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="new-tags">Tags, comma-separated</label>
              <input id="new-tags" type="text" value={tags} onChange={(e) => setTags(e.target.value)} />
            </div>
            <div className="field">
              <div className="field-row">
                <label className="field-label" htmlFor="new-rollout">Initial production rollout</label>
                <output className="field-value" htmlFor="new-rollout">{`${rolloutPercentage}%`}</output>
              </div>
              <input
                id="new-rollout"
                type="range"
                min="0"
                max="100"
                value={rolloutPercentage}
                onChange={(e) => setRolloutPercentage(parseInt(e.target.value, 10))}
              />
            </div>
            <ErrorSummary problems={problems} />
          </div>

          <div className="modal-footer">
            <button type="button" className="btn btn-secondary" onClick={onClose} disabled={loading}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={loading}>
              {loading ? 'Creating' : 'Create flag'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
