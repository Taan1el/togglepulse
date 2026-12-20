import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPersistenceRequest, isQuotaError, persistenceNote, STORAGE_FAILED_MESSAGE, STORAGE_FULL_MESSAGE } from './storageStatus';

// The workspace module keeps its connection, so every test loads a fresh copy of it together with its error class.
const fresh = async () => { vi.resetModules(); return { ...(await import('./workspace')), ...(await import('./storageStatus')) }; };

// Each test gets its own empty database.
beforeEach(() => { globalThis.indexedDB = new IDBFactory(); });
afterEach(() => { vi.restoreAllMocks(); });

const quota = () => new DOMException('The quota has been exceeded.', 'QuotaExceededError');

describe('a write that browser storage refuses', () => {
  it('tells the person to export a backup and free space, and keeps what was saved before', async () => {
    const { saveWorkspace, loadWorkspaceSnapshot, StorageWriteError } = await fresh();
    const before = await saveWorkspace({ flags: ['kept'] });
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => { throw quota(); });
    const failure = await saveWorkspace({ flags: ['too big'] }, { expectedRevision: before }).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(StorageWriteError);
    expect((failure as InstanceType<typeof StorageWriteError>).full).toBe(true);
    expect((failure as Error).message).toBe(STORAGE_FULL_MESSAGE);
    expect(STORAGE_FULL_MESSAGE).toMatch(/Export flags\.json/);
    expect(STORAGE_FULL_MESSAGE).toMatch(/free some space/);
    vi.restoreAllMocks();
    expect((await loadWorkspaceSnapshot()).data).toEqual({ flags: ['kept'] });
  });

  it('gives the same advice when saving the data source fails', async () => {
    const { saveMode } = await fresh();
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => { throw quota(); });
    await expect(saveMode('workspace')).rejects.toThrow(STORAGE_FULL_MESSAGE);
  });

  it('words an aborted write that is not a full store without claiming it is full', async () => {
    const { saveWorkspace, StorageWriteError } = await fresh();
    const original = IDBObjectStore.prototype.put;
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args: Parameters<typeof original>) {
      const request = original.apply(this, args);
      this.transaction.abort();
      return request;
    });
    const failure = await saveWorkspace({ a: 1 }).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(StorageWriteError);
    expect((failure as InstanceType<typeof StorageWriteError>).full).toBe(false);
    expect((failure as Error).message).toBe(STORAGE_FAILED_MESSAGE);
  });

  it('keeps its own checks, such as a stale tab, apart from storage failures', async () => {
    const { saveWorkspace, StorageWriteError } = await fresh();
    const first = await saveWorkspace({ n: 1 });
    await saveWorkspace({ n: 2 }, { expectedRevision: first });
    const failure = await saveWorkspace({ n: 3 }, { expectedRevision: first }).catch((error: unknown) => error);
    expect(failure).not.toBeInstanceOf(StorageWriteError);
    expect((failure as Error).message).toMatch(/another tab/);
  });

  it('recognises a full store by name or legacy code', () => {
    expect(isQuotaError(quota())).toBe(true);
    expect(isQuotaError({ code: 22 })).toBe(true);
    expect(isQuotaError({ name: 'NS_ERROR_DOM_QUOTA_REACHED' })).toBe(true);
    expect(isQuotaError(new Error('other'))).toBe(false);
    expect(isQuotaError(null)).toBe(false);
  });
});

describe('connections between tabs', () => {
  it('closes its connection when another tab asks to upgrade, so the upgrade is not blocked', async () => {
    const { loadWorkspaceSnapshot } = await fresh();
    await loadWorkspaceSnapshot();
    const events: string[] = [];
    await new Promise<void>((resolve, reject) => {
      const upgrade = indexedDB.open('togglepulse-local', 2);
      upgrade.onblocked = () => events.push('blocked');
      upgrade.onsuccess = () => { events.push('upgraded'); upgrade.result.close(); resolve(); };
      upgrade.onerror = () => reject(upgrade.error);
    });
    expect(events).toEqual(['upgraded']);
  });

  it('shows a message that names the product when a stale tab blocks the upgrade', async () => {
    const { loadWorkspaceSnapshot, saveWorkspace, BLOCKED_MESSAGE } = await fresh();
    vi.spyOn(indexedDB, 'open').mockImplementation(() => {
      const request = {} as IDBOpenDBRequest;
      queueMicrotask(() => (request.onblocked as (() => void) | null)?.());
      return request;
    });
    await expect(loadWorkspaceSnapshot()).rejects.toThrow(BLOCKED_MESSAGE);
    await expect(saveWorkspace({})).rejects.toThrow('Close other TogglePulse tabs');
  });
});

describe('asking the browser to keep the data', () => {
  const storage = (persisted: boolean, grants: boolean) => ({ persisted: vi.fn(async () => persisted), persist: vi.fn(async () => grants) });

  it('asks once and reports the answer', async () => {
    const manager = storage(false, true);
    const ask = createPersistenceRequest(() => manager);
    expect(await ask()).toBe('persistent');
    expect(await ask()).toBe('persistent');
    expect(manager.persist).toHaveBeenCalledTimes(1);
  });

  it('does not ask again when the data is already persistent', async () => {
    const manager = storage(true, false);
    expect(await createPersistenceRequest(() => manager)()).toBe('persistent');
    expect(manager.persist).not.toHaveBeenCalled();
  });

  it('reports a refusal, a failure and a browser without the API in plain words', async () => {
    expect(await createPersistenceRequest(() => storage(false, false))()).toBe('not-persistent');
    expect(await createPersistenceRequest(() => ({ persist: async () => { throw new Error('no'); } }))()).toBe('not-persistent');
    expect(await createPersistenceRequest(() => undefined)()).toBe('unsupported');
    expect(await createPersistenceRequest(() => ({}))()).toBe('unsupported');
    expect(persistenceNote('persistent')).toBe('This browser has agreed to keep your workspace until you clear site data.');
    expect(persistenceNote('not-persistent')).toMatch(/may remove your workspace.*Export flags\.json/);
    expect(persistenceNote('unsupported')).toMatch(/does not say whether.*Export flags\.json/);
  });
});
