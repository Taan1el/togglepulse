import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { defaultEnvironments } from '../../../shared/evaluate';
import { LocalFlags } from './LocalFlags';
const store = vi.hoisted(() => ({ loadWorkspaceSnapshot: vi.fn(), saveWorkspace: vi.fn() }));
vi.mock('./workspace', () => store);

beforeEach(() => {
  vi.clearAllMocks();
  store.loadWorkspaceSnapshot.mockResolvedValue({ data: { version: 1, bucketing: 'sha256-32be-mod100', flags: [{ key: 'checkout', name: 'Checkout', description: '', tags: [], environments: defaultEnvironments() }] }, revision: 0 });
  store.saveWorkspace.mockResolvedValue(1);
});

const open = async () => {
  await waitFor(() => expect(screen.getByRole('button', { name: 'New flag' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'New flag' }));
};

describe('create flag form in the workspace', () => {
  it('shows an error summary that takes focus, links to the fields and keeps what was typed', async () => {
    render(<LocalFlags />); await open();
    fireEvent.change(screen.getByLabelText('Flag key'), { target: { value: 'Bad Key!' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create flag' }));
    const summary = screen.getAllByRole('alert').find((node) => node.classList.contains('error-summary'))!;
    expect(summary).toHaveFocus();
    expect(within(summary).getByText('There is a problem')).toBeInTheDocument();
    expect(within(summary).getByRole('link', { name: /Use lowercase letters, digits, _ or -/ })).toHaveAttribute('href', '#new-key');
    expect(within(summary).getByRole('link', { name: 'Enter a display name, for example Instant checkout.' })).toHaveAttribute('href', '#new-name');
    expect(screen.getByLabelText('Flag key')).toHaveValue('Bad Key!');
    expect(screen.getByLabelText('Flag key')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText('Flag key')).toHaveAccessibleDescription(/Use lowercase letters/);
    expect(store.saveWorkspace).not.toHaveBeenCalled();
    fireEvent.click(within(summary).getByRole('link', { name: /Use lowercase letters/ }));
    expect(screen.getByLabelText('Flag key')).toHaveFocus();
  });

  it('refuses a key that already exists and says how to fix it', async () => {
    render(<LocalFlags />); await open();
    fireEvent.change(screen.getByLabelText('Flag key'), { target: { value: 'checkout' } });
    fireEvent.change(screen.getByLabelText('Display name'), { target: { value: 'Again' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create flag' }));
    expect(await screen.findByRole('link', { name: 'A flag with the key "checkout" already exists. Choose a different key.' })).toBeInTheDocument();
    expect(store.saveWorkspace).not.toHaveBeenCalled();
  });

  it('creates the flag once the problems are fixed and clears the summary', async () => {
    render(<LocalFlags />); await open();
    fireEvent.click(screen.getByRole('button', { name: 'Create flag' }));
    expect(screen.getByText('There is a problem')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Flag key'), { target: { value: 'fresh' } });
    fireEvent.change(screen.getByLabelText('Display name'), { target: { value: 'Fresh' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create flag' }));
    await waitFor(() => expect(store.saveWorkspace).toHaveBeenCalled());
    expect(screen.queryByText('There is a problem')).toBeNull();
  });
});
