// What the person sees when the browser refuses or limits what the workspace saves.
export const STORAGE_FULL_MESSAGE = 'Browser storage is full, so your last change is not saved in this browser. Export flags.json to keep a backup, free some space, then save again.';
export const STORAGE_FAILED_MESSAGE = 'Browser storage could not save your last change. Export flags.json to keep a backup, free some space, then save again.';

/** Browsers name a full store QuotaExceededError (code 22), and older Firefox NS_ERROR_DOM_QUOTA_REACHED (code 1014). */
export function isQuotaError(error: unknown): boolean {
  const failure = error as { name?: unknown; code?: unknown } | null;
  return failure?.name === 'QuotaExceededError' || failure?.name === 'NS_ERROR_DOM_QUOTA_REACHED' || failure?.code === 22 || failure?.code === 1014;
}

/** A write to browser storage failed. The workspace in memory is untouched, so it can still be exported. */
export class StorageWriteError extends Error {
  readonly full: boolean;

  constructor(cause: unknown) {
    const full = isQuotaError(cause);
    super(full ? STORAGE_FULL_MESSAGE : STORAGE_FAILED_MESSAGE, { cause });
    this.name = 'StorageWriteError';
    this.full = full;
  }
}

export type Persistence = 'persistent' | 'not-persistent' | 'unsupported';

interface StorageManagerLike {
  persist?: () => Promise<boolean>;
  persisted?: () => Promise<boolean>;
}

async function askForPersistence(storage: StorageManagerLike | undefined): Promise<Persistence> {
  if (!storage?.persist) return 'unsupported';
  try {
    if (storage.persisted && await storage.persisted()) return 'persistent';
    return (await storage.persist()) ? 'persistent' : 'not-persistent';
  } catch {
    return 'not-persistent';
  }
}

/** Asks the browser to keep the data. The question is put once per page; later calls return the same answer. */
export function createPersistenceRequest(storage: () => StorageManagerLike | undefined = () => (typeof navigator === 'undefined' ? undefined : navigator.storage)): () => Promise<Persistence> {
  let answer: Promise<Persistence> | undefined;
  return () => (answer ??= askForPersistence(storage()));
}

export const requestPersistence = createPersistenceRequest();

export function persistenceNote(state: Persistence): string {
  if (state === 'persistent') return 'This browser has agreed to keep your workspace until you clear site data.';
  if (state === 'not-persistent') return 'This browser may remove your workspace when it runs low on space. Export flags.json to keep a copy.';
  return 'This browser does not say whether it keeps your workspace. Export flags.json to keep a copy.';
}
