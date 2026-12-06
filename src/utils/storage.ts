import type { AppLockConfig, AppState, InternalBackupSnapshot } from '../types/schedule';
import {
  decryptJsonWithDek,
  encryptJsonWithDek,
  isEncryptedEnvelope,
  type EncryptedStorageEnvelope,
} from './crypto';
import { normalizeStateData } from './defaults';

export const STORAGE_KEY = 'teknisi_shift_app_v14';
export const LOCK_META_KEY = 'teknisi_shift_lock_meta_v1';
export const LEGACY_STORAGE_KEY = 'teknisi_shift_app_v13';
export const INTERNAL_BACKUP_KEY = 'teknisi_shift_internal_backups_v2';
export const IDB_NAME = 'TeknisiShiftBackupDB';
export const IDB_STORE = 'handles';

export interface StoredLockMetadata {
  appLock: AppLockConfig;
}

export function loadLockMetadata(): AppLockConfig | null {
  try {
    const raw = localStorage.getItem(LOCK_META_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredLockMetadata;
    return parsed?.appLock || null;
  } catch {
    return null;
  }
}

export function saveLockMetadata(appLock: AppLockConfig): void {
  localStorage.setItem(LOCK_META_KEY, JSON.stringify({ appLock }));
}

export function clearLockMetadata(): void {
  localStorage.removeItem(LOCK_META_KEY);
}

export function checkHasEncryptedStorage(): boolean {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw);
    return isEncryptedEnvelope(parsed);
  } catch {
    return false;
  }
}

export async function saveAppStateToStorage(state: AppState, activeDek: CryptoKey | null): Promise<void> {
  if (state.appLock?.enabled && activeDek) {
    saveLockMetadata(state.appLock);
    const envelope = await encryptJsonWithDek(state, activeDek);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(envelope));
  } else {
    clearLockMetadata();
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  }
}

export async function loadUnencryptedOrLegacyState(): Promise<{
  status: 'ok' | 'locked' | 'empty';
  state?: AppState;
  lockMeta?: AppLockConfig;
}> {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (isEncryptedEnvelope(parsed)) {
        const meta = loadLockMetadata();
        if (meta && meta.enabled) {
          return { status: 'locked', lockMeta: meta };
        }
        return { status: 'locked' };
      }
      return { status: 'ok', state: normalizeStateData(parsed) };
    } catch {
      return { status: 'empty' };
    }
  }

  // Migrate legacy v13 state if present
  const legacyRaw = localStorage.getItem(LEGACY_STORAGE_KEY);
  if (legacyRaw) {
    try {
      const parsed = JSON.parse(legacyRaw);
      return { status: 'ok', state: normalizeStateData(parsed) };
    } catch {
      return { status: 'empty' };
    }
  }

  return { status: 'empty' };
}

export async function decryptStoredState(dek: CryptoKey): Promise<AppState | null> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!isEncryptedEnvelope(parsed)) {
      return normalizeStateData(parsed);
    }
    const decrypted = await decryptJsonWithDek<AppState>(parsed, dek);
    return normalizeStateData(decrypted);
  } catch {
    return null;
  }
}

export async function getInternalBackups(activeDek: CryptoKey | null): Promise<InternalBackupSnapshot[]> {
  try {
    const raw = localStorage.getItem(INTERNAL_BACKUP_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (isEncryptedEnvelope(parsed)) {
      if (!activeDek) return [];
      const dec = await decryptJsonWithDek<InternalBackupSnapshot[]>(parsed, activeDek);
      return Array.isArray(dec) ? dec : [];
    }
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function saveInternalBackups(
  list: InternalBackupSnapshot[],
  activeDek: CryptoKey | null,
  encryptEnabled: boolean
): Promise<void> {
  if (encryptEnabled && activeDek) {
    const envelope: EncryptedStorageEnvelope = await encryptJsonWithDek(list, activeDek);
    localStorage.setItem(INTERNAL_BACKUP_KEY, JSON.stringify(envelope));
  } else {
    localStorage.setItem(INTERNAL_BACKUP_KEY, JSON.stringify(list));
  }
}

// IndexedDB for File System Access API local folder handle
function openBackupIDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !window.indexedDB) {
      reject(new Error('IndexedDB tidak tersedia'));
      return;
    }
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(IDB_STORE)) {
        req.result.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveDirHandleToIDB(handle: FileSystemDirectoryHandle): Promise<void> {
  try {
    const db = await openBackupIDB();
    db.transaction(IDB_STORE, 'readwrite').objectStore(IDB_STORE).put(handle, 'backupDir');
  } catch {
    // ignore
  }
}

export async function loadDirHandleFromIDB(): Promise<FileSystemDirectoryHandle | null> {
  try {
    const db = await openBackupIDB();
    return await new Promise((resolve) => {
      const req = db.transaction(IDB_STORE, 'readonly').objectStore(IDB_STORE).get('backupDir');
      req.onsuccess = () => resolve((req.result as FileSystemDirectoryHandle) || null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

export async function deleteDirHandleFromIDB(): Promise<void> {
  try {
    const db = await openBackupIDB();
    db.transaction(IDB_STORE, 'readwrite').objectStore(IDB_STORE).delete('backupDir');
  } catch {
    // ignore
  }
}
