import type { FieldChange, FlagChange } from '../../../shared/types.js';

function describeField(change: FieldChange): string {
  switch (change.field) {
    case 'rolloutPercentage':
      return `rollout ${change.from}% to ${change.to}%`;
    case 'enabled':
      return change.to ? 'enabled' : 'disabled';
    case 'killSwitchActive':
      return change.to ? 'kill switch triggered' : 'kill switch released';
  }
}

// One line of plain text for a change record, for example
// "production: disabled, rollout 35% to 100%".
export function describeChange(change: FlagChange): string {
  if (change.action === 'created') return 'Flag created';
  if (change.action === 'deleted') return 'Flag deleted';
  const fields = change.changes.map(describeField).join(', ');
  return `${change.environment}: ${fields}`;
}

// UTC so the same record reads the same for everyone looking at it.
export function formatChangeTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return `${date.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}
