import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { defaultEnvironments } from '../../../shared/evaluate';
import { LocalFlags } from './LocalFlags';
import { StorageWriteError, STORAGE_FULL_MESSAGE } from './storageStatus';
const store = vi.hoisted(() => ({ loadWorkspaceSnapshot: vi.fn(), saveWorkspace: vi.fn() }));
const files = vi.hoisted(() => ({ downloadFile: vi.fn() }));
vi.mock('./workspace', () => store);
vi.mock('./files', () => files);

const saved = { version: 1, bucketing: 'sha256-32be-mod100', flags: [{ key: 'checkout', name: 'Checkout', description: '', tags: [], environments: defaultEnvironments() }] };
const createFlag = async (key: string) => {
  await waitFor(() => expect(screen.getByRole('button', { name: 'New flag' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'New flag' }));
  fireEvent.change(screen.getByLabelText('Flag key'), { target: { value: key } });
  fireEvent.change(screen.getByLabelText('Display name'), { target: { value: key } });
  fireEvent.click(screen.getByRole('button', { name: 'Create flag' }));
};

beforeEach(() => {
  vi.clearAllMocks();
  store.loadWorkspaceSnapshot.mockResolvedValue({ data: saved, revision: 0 });
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('when browser storage refuses a save', () => {
  it('keeps the change on screen, says it is not saved, and still exports it', async () => {
    store.saveWorkspace.mockRejectedValue(new StorageWriteError(new DOMException('full', 'QuotaExceededError')));
    render(<LocalFlags />);
    await createFlag('fresh');
    expect(await screen.findByRole('alert')).toHaveTextContent(STORAGE_FULL_MESSAGE);
    expect(screen.getByRole('alert')).toHaveTextContent('Export flags.json');
    expect(screen.getAllByText('fresh').length).toBeGreaterThan(0);
    expect(screen.queryByText(/Saved in this browser/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    await waitFor(() => expect(files.downloadFile).toHaveBeenCalled());
    const exported = JSON.parse(files.downloadFile.mock.calls[0][1] as string);
    expect(exported.flags.map((flag: { key: string }) => flag.key)).toEqual(['checkout', 'fresh']);
  });

  it('saves the kept change with the next successful save', async () => {
    store.saveWorkspace.mockRejectedValueOnce(new StorageWriteError(new DOMException('full', 'QuotaExceededError'))).mockResolvedValue(1);
    render(<LocalFlags />);
    await createFlag('first');
    await screen.findByRole('alert');
    fireEvent.click(screen.getByRole('button', { name: 'New flag' }));
    fireEvent.change(screen.getByLabelText('Flag key'), { target: { value: 'second' } });
    fireEvent.change(screen.getByLabelText('Display name'), { target: { value: 'second' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create flag' }));
    await waitFor(() => expect(store.saveWorkspace).toHaveBeenCalledTimes(2));
    expect(store.saveWorkspace.mock.calls[1][0].flags.map((flag: { key: string }) => flag.key)).toEqual(['checkout', 'first', 'second']);
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });
});

describe('asking the browser to keep the workspace', () => {
  it('asks after the first save and says what the browser answered', async () => {
    store.saveWorkspace.mockResolvedValue(1);
    const persist = vi.fn(async () => true);
    vi.stubGlobal('navigator', { ...navigator, storage: { persist, persisted: async () => false } });
    vi.resetModules();
    const { LocalFlags: Fresh } = await import('./LocalFlags');
    render(<Fresh />);
    expect(screen.queryByText(/agreed to keep your workspace/)).toBeNull();
    expect(persist).not.toHaveBeenCalled();
    await createFlag('fresh');
    expect(await screen.findByText('This browser has agreed to keep your workspace until you clear site data.')).toBeInTheDocument();
    expect(persist).toHaveBeenCalledTimes(1);
  });

  it('says plainly when the browser declines', async () => {
    store.saveWorkspace.mockResolvedValue(1);
    vi.stubGlobal('navigator', { ...navigator, storage: { persist: async () => false, persisted: async () => false } });
    vi.resetModules();
    const { LocalFlags: Fresh } = await import('./LocalFlags');
    render(<Fresh />);
    await createFlag('fresh');
    expect(await screen.findByText(/may remove your workspace when it runs low on space/)).toBeInTheDocument();
  });
});
