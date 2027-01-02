import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  CalendarDays,
  CheckCircle2,
  Database,
  Download,
  History,
  Lock,
  Settings,
  ShieldAlert,
  TrendingUp,
  WifiOff,
  X,
} from 'lucide-react';
import { AppLockScreen } from './components/AppLockScreen';
import { HistoryTab } from './components/HistoryTab';
import { MasterRotationTab, type MasterSubTab } from './components/MasterRotationTab';
import { Modal } from './components/Modal';
import { ScheduleTab, type DashboardDraft } from './components/ScheduleTab';
import { SettingsTab } from './components/SettingsTab';
import { TransitionsTab, type TransitionsSubTab } from './components/TransitionsTab';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import { usePWAInstall } from './hooks/usePWAInstall';
import type {
  ActivityLogCategory,
  AppLockConfig,
  AppState,
  InternalBackupSnapshot,
  OutputMode,
  ScheduleRecord,
} from './types/schedule';
import { appendActivityLog } from './utils/activityLogger';
import {
  createSecretVerifier,
  encryptJsonWithDek,
  isEncryptedEnvelope,
  unwrapDekWithSecret,
  verifySecret,
  wrapDekWithSecret,
} from './utils/crypto';
import { computeSpanDatesForWeek, getActualWeekInfo, getLocalDateStr, stepWeekPair, uid } from './utils/dates';
import { createDefaultState, normalizeStateData } from './utils/defaults';
import { triggerBlobDownload } from './utils/exportUtils';
import {
  decryptStoredState,
  deleteDirHandleFromIDB,
  getInternalBackups,
  loadDirHandleFromIDB,
  loadLockMetadata,
  loadUnencryptedOrLegacyState,
  LOCK_META_KEY,
  saveAppStateToStorage,
  saveDirHandleToIDB,
  saveInternalBackups,
  STORAGE_KEY,
} from './utils/storage';

const LOCK_SYNC_CHANNEL = 'shiftteknisi_lock_sync';

type MainTab = 'schedule' | 'transitions' | 'history' | 'master' | 'settings';

interface ToastItem {
  id: string;
  message: string;
  type: 'success' | 'error' | 'info';
}

function buildDraftFromSchedule(sch: ScheduleRecord): DashboardDraft {
  return {
    isReadOnly: true,
    replaceScheduleId: null,
    weekNumber: sch.weekNumber,
    year: sch.year,
    isCustomPeriod: Boolean(sch.isCustomPeriod),
    customStartDate: sch.startDate,
    customStartTime: sch.startTime,
    customEndDate: sch.endDate,
    customEndTime: sch.endTime,
    customPeriodNote: sch.customPeriodNote || '',
    useCustomShifts: Boolean(sch.useCustomShifts),
    customShifts: JSON.parse(JSON.stringify(sch.customShifts || [])),
    deptSelections: JSON.parse(JSON.stringify(sch.deptSelections || {})),
    specialAssignments: JSON.parse(JSON.stringify(sch.specialAssignments || [])),
  };
}

function buildEmptyDraftForWeek(st: AppState, week: number, year: number): DashboardDraft {
  const sp = computeSpanDatesForWeek(week, year, st.scheduleSpanConfig, st.shifts);
  return {
    isReadOnly: false,
    replaceScheduleId: null,
    weekNumber: week,
    year,
    isCustomPeriod: false,
    customStartDate: sp.startDate,
    customStartTime: sp.startTime,
    customEndDate: sp.endDate,
    customEndTime: sp.endTime,
    customPeriodNote: '',
    useCustomShifts: false,
    customShifts: [],
    deptSelections: {},
    specialAssignments: [],
  };
}

function resolveInitialDraft(st: AppState): DashboardDraft {
  const active = st.activeScheduleId
    ? st.history.find((h) => h.id === st.activeScheduleId) || null
    : st.history[st.history.length - 1] || null;
  if (active) {
    return buildDraftFromSchedule(active);
  }
  const actual = getActualWeekInfo();
  return buildEmptyDraftForWeek(st, actual.week, actual.year);
}

export default function App() {
  const [booting, setBooting] = useState(true);
  const [isLocked, setIsLocked] = useState(false);
  const [lockMeta, setLockMeta] = useState<AppLockConfig | null>(null);
  const [lockReason, setLockReason] = useState<string>('');
  const [activeDek, setActiveDek] = useState<CryptoKey | null>(null);

  const [state, setState] = useState<AppState | null>(null);
  const [activeTab, setActiveTab] = useState<MainTab>('schedule');
  const [masterSubTab, setMasterSubTab] = useState<MasterSubTab>('rotation');
  const [transitionsSubTab, setTransitionsSubTab] = useState<TransitionsSubTab>('yearly');
  const [outputMode, setOutputMode] = useState<OutputMode>('matrix');
  const [dashboard, setDashboard] = useState<DashboardDraft | null>(null);
  const [dirHandle, setDirHandle] = useState<FileSystemDirectoryHandle | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [iosGuideOpen, setIosGuideOpen] = useState(false);

  const isOnline = useOnlineStatus();
  const pwa = usePWAInstall();
  const activeDekRef = useRef<CryptoKey | null>(null);
  const stateRef = useRef<AppState | null>(null);
  const syncChannelRef = useRef<BroadcastChannel | null>(null);
  const dirPermWarnedRef = useRef(false);
  const menuScrollMapRef = useRef<Record<string, number>>({});
  const isRestoringScrollRef = useRef(false);

  const currentScrollKey =
    activeTab === 'master'
      ? `master:${masterSubTab}`
      : activeTab === 'transitions'
        ? `transitions:${transitionsSubTab}`
        : activeTab;
  const currentScrollKeyRef = useRef(currentScrollKey);

  useEffect(() => {
    currentScrollKeyRef.current = currentScrollKey;
  }, [currentScrollKey]);

  useEffect(() => {
    const handleScroll = () => {
      if (isRestoringScrollRef.current) return;
      menuScrollMapRef.current[currentScrollKeyRef.current] = window.scrollY;
    };
    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  useEffect(() => {
    if (booting || isLocked) return;
    isRestoringScrollRef.current = true;
    const savedY = menuScrollMapRef.current[currentScrollKey] ?? 0;
    let raf1 = 0;
    let raf2 = 0;
    raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        window.scrollTo({ top: savedY, behavior: 'auto' });
        window.requestAnimationFrame(() => {
          isRestoringScrollRef.current = false;
        });
      });
    });
    return () => {
      window.cancelAnimationFrame(raf1);
      window.cancelAnimationFrame(raf2);
    };
  }, [currentScrollKey, booting, isLocked]);

  const switchMainTab = useCallback((nextTab: MainTab) => {
    menuScrollMapRef.current[currentScrollKeyRef.current] = window.scrollY;
    isRestoringScrollRef.current = true;
    setActiveTab(nextTab);
  }, []);

  const switchMasterSubTab = useCallback((nextSub: MasterSubTab) => {
    menuScrollMapRef.current[currentScrollKeyRef.current] = window.scrollY;
    isRestoringScrollRef.current = true;
    setMasterSubTab(nextSub);
  }, []);

  const switchTransitionsSubTab = useCallback((nextSub: TransitionsSubTab) => {
    menuScrollMapRef.current[currentScrollKeyRef.current] = window.scrollY;
    isRestoringScrollRef.current = true;
    setTransitionsSubTab(nextSub);
  }, []);

  useEffect(() => {
    activeDekRef.current = activeDek;
  }, [activeDek]);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  const notify = useCallback((message: string, type: 'success' | 'error' | 'info' = 'info') => {
    const id = uid();
    setToasts((prev) => [...prev.slice(-3), { id, message, type }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4200);
  }, []);

  // Bootstrap state from encrypted/legacy storage
  useEffect(() => {
    let mounted = true;
    const init = async () => {
      const res = await loadUnencryptedOrLegacyState();
      const handle = await loadDirHandleFromIDB();
      if (!mounted) return;
      setDirHandle(handle);

      if (res.status === 'locked') {
        setLockMeta(res.lockMeta || loadLockMetadata());
        setIsLocked(true);
        setBooting(false);
        return;
      }

      if (res.status === 'ok' && res.state) {
        setState(res.state);
        setOutputMode(res.state.defaultOutputMode || 'matrix');
        setDashboard(resolveInitialDraft(res.state));
        setBooting(false);
        return;
      }

      const fresh = createDefaultState();
      await saveAppStateToStorage(fresh, null);
      if (!mounted) return;
      setState(fresh);
      setOutputMode(fresh.defaultOutputMode || 'matrix');
      setDashboard(resolveInitialDraft(fresh));
      setBooting(false);
    };
    void init();
    return () => {
      mounted = false;
    };
  }, []);

  const persistState = useCallback(
    async (
      next: AppState,
      overrideDek?: CryptoKey | null,
      opts?: { syncDashboard?: boolean }
    ) => {
      const dekToUse = overrideDek !== undefined ? overrideDek : activeDekRef.current;
      try {
        await saveAppStateToStorage(next, dekToUse);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Gagal menyimpan data ke penyimpanan browser.';
        notify(msg, 'error');
        return;
      }
      setState(next);
      setActiveDek(dekToUse);
      activeDekRef.current = dekToUse;
      if (opts?.syncDashboard) {
        setOutputMode(next.defaultOutputMode || 'matrix');
        setDashboard(resolveInitialDraft(next));
      }
    },
    [notify]
  );

  const handleLogActivity = useCallback(
    async (category: ActivityLogCategory, action: string, detail: string) => {
      const current = stateRef.current;
      if (!current) return;
      const logged = appendActivityLog(current, category, action, detail);
      await persistState(logged);
    },
    [persistState]
  );

  const applyLocalLockState = useCallback((meta: AppLockConfig | null, reason: string) => {
    setLockMeta(meta);
    setActiveDek(null);
    activeDekRef.current = null;
    setState(null);
    setDashboard(null);
    setLockReason(reason);
    setIsLocked(true);
  }, []);

  const lockNow = useCallback(
    (reason = '') => {
      const curState = stateRef.current;
      const curDek = activeDekRef.current;
      if (!curState?.appLock?.enabled) return;
      const loggedState = appendActivityLog(
        curState,
        'keamanan',
        'Aplikasi Dikunci',
        reason || 'Aplikasi dikunci.'
      );
      void saveAppStateToStorage(loggedState, curDek).catch(() => {
        // Ignore storage error while locking UI
      });
      try {
        syncChannelRef.current?.postMessage({ type: 'lock', reason });
      } catch {
        // ignore BroadcastChannel errors
      }
      applyLocalLockState(loggedState.appLock, reason);
    },
    [applyLocalLockState]
  );

  // Sync lock/encryption state across browser tabs
  useEffect(() => {
    const bc = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(LOCK_SYNC_CHANNEL) : null;
    syncChannelRef.current = bc;

    if (bc) {
      bc.onmessage = (ev: MessageEvent<{ type?: string; reason?: string }>) => {
        if (ev.data?.type === 'lock') {
          const cur = stateRef.current;
          if (cur?.appLock?.enabled) {
            applyLocalLockState(cur.appLock, ev.data.reason || 'Aplikasi dikunci dari tab lain.');
          }
        }
      };
    }

    const onStorageSync = (e: StorageEvent) => {
      if (e.key === LOCK_META_KEY) {
        const cur = stateRef.current;
        if (e.newValue) {
          const newMeta = loadLockMetadata();
          if (
            cur &&
            newMeta?.enabled &&
            (!cur.appLock.enabled || cur.appLock.pinVerifier !== newMeta.pinVerifier)
          ) {
            applyLocalLockState(newMeta, 'Kunci keamanan diperbarui dari tab lain. Silakan buka kembali.');
          } else if (!cur && newMeta) {
            setLockMeta(newMeta);
          }
        } else if (!cur) {
          void loadUnencryptedOrLegacyState().then((res) => {
            if (res.status === 'ok' && res.state) {
              setState(res.state);
              setOutputMode(res.state.defaultOutputMode || 'matrix');
              setDashboard(resolveInitialDraft(res.state));
              setLockMeta(null);
              setLockReason('');
              setIsLocked(false);
            }
          });
        }
      } else if (e.key === STORAGE_KEY && e.newValue) {
        try {
          const parsed = JSON.parse(e.newValue);
          if (isEncryptedEnvelope(parsed)) {
            if (!stateRef.current) return;
            if (!stateRef.current.appLock.enabled || !activeDekRef.current) {
              applyLocalLockState(loadLockMetadata(), 'Brankas dienkripsi dari tab lain.');
              return;
            }
            void decryptStoredState(activeDekRef.current).then((decrypted) => {
              if (decrypted) {
                setState(decrypted);
                stateRef.current = decrypted;
              } else {
                applyLocalLockState(
                  loadLockMetadata(),
                  'Kunci keamanan berubah dari tab lain. Silakan buka kembali.'
                );
              }
            });
          } else if (parsed && typeof parsed === 'object') {
            const nextState = normalizeStateData(parsed);
            if (!stateRef.current) {
              if (loadLockMetadata()?.enabled) return;
              setState(nextState);
              stateRef.current = nextState;
              setOutputMode(nextState.defaultOutputMode || 'matrix');
              setDashboard(resolveInitialDraft(nextState));
              setLockMeta(null);
              setLockReason('');
              setIsLocked(false);
            } else {
              setState(nextState);
              stateRef.current = nextState;
            }
          }
        } catch {
          // ignore malformed storage event
        }
      }
    };

    window.addEventListener('storage', onStorageSync);
    return () => {
      window.removeEventListener('storage', onStorageSync);
      if (bc) {
        bc.close();
      }
      syncChannelRef.current = null;
    };
  }, [applyLocalLockState]);

  // Keep read-only or edit-target dashboard synchronized with history updates/deletions
  useEffect(() => {
    if (!state || !dashboard) return;
    if (dashboard.isReadOnly) {
      const match = state.history.find(
        (h) => h.weekNumber === dashboard.weekNumber && h.year === dashboard.year
      );
      if (!match) {
        setDashboard(resolveInitialDraft(state));
        return;
      }
      const nextDraft = buildDraftFromSchedule(match);
      const curSig = JSON.stringify({
        startDate: dashboard.customStartDate,
        startTime: dashboard.customStartTime,
        endDate: dashboard.customEndDate,
        endTime: dashboard.customEndTime,
        isCustomPeriod: dashboard.isCustomPeriod,
        customPeriodNote: dashboard.customPeriodNote,
        useCustomShifts: dashboard.useCustomShifts,
        customShifts: dashboard.customShifts,
        deptSelections: dashboard.deptSelections,
        specialAssignments: dashboard.specialAssignments,
      });
      const nextSig = JSON.stringify({
        startDate: nextDraft.customStartDate,
        startTime: nextDraft.customStartTime,
        endDate: nextDraft.customEndDate,
        endTime: nextDraft.customEndTime,
        isCustomPeriod: nextDraft.isCustomPeriod,
        customPeriodNote: nextDraft.customPeriodNote,
        useCustomShifts: nextDraft.useCustomShifts,
        customShifts: nextDraft.customShifts,
        deptSelections: nextDraft.deptSelections,
        specialAssignments: nextDraft.specialAssignments,
      });
      if (curSig !== nextSig) {
        setDashboard(nextDraft);
      }
    } else if (
      dashboard.replaceScheduleId &&
      !state.history.some((h) => h.id === dashboard.replaceScheduleId)
    ) {
      setDashboard((prev) => (prev ? { ...prev, replaceScheduleId: null } : prev));
    }
  }, [state, dashboard]);

  // Idle auto-lock & lock-on-leave
  useEffect(() => {
    if (isLocked || !state?.appLock?.enabled) return;

    const idleMs = Math.max(1, state.appLock.idleMinutes || 5) * 60 * 1000;
    let timer: ReturnType<typeof setTimeout>;
    const resetTimer = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        lockNow('Sesi dikunci otomatis karena tidak ada aktivitas.');
      }, idleMs);
    };

    const events = ['mousemove', 'keydown', 'click', 'touchstart'] as const;
    events.forEach((ev) => window.addEventListener(ev, resetTimer, { passive: true }));
    resetTimer();

    const onVisibility = () => {
      if (document.hidden && stateRef.current?.appLock?.lockOnLeave) {
        lockNow('Aplikasi dikunci otomatis saat jendela ditinggalkan.');
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      clearTimeout(timer);
      events.forEach((ev) => window.removeEventListener(ev, resetTimer));
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [isLocked, state?.appLock?.enabled, state?.appLock?.idleMinutes, state?.appLock?.lockOnLeave, lockNow]);

  const handleUnlockWithPin = async (pin: string): Promise<boolean> => {
    const meta = lockMeta || loadLockMetadata();
    if (!meta) return false;
    const ok = await verifySecret(pin, meta.pinSalt, meta.pinVerifier);
    if (!ok) return false;
    const dek = await unwrapDekWithSecret(meta.wrappedDekByPin, pin, meta.pinSalt);
    if (!dek) return false;
    const decrypted = await decryptStoredState(dek);
    if (!decrypted) return false;

    const logged = appendActivityLog(
      decrypted,
      'keamanan',
      'Aplikasi Dibuka (PIN)',
      'Sesi dibuka kembali menggunakan PIN/sandi akses.'
    );
    setActiveDek(dek);
    activeDekRef.current = dek;
    await persistState(logged, dek);
    setOutputMode(logged.defaultOutputMode || 'matrix');
    setDashboard(resolveInitialDraft(logged));
    setIsLocked(false);
    setLockReason('');
    return true;
  };

  const handleRecoverWithAnswerOrKey = async (answerOrKey: string, newPin: string): Promise<boolean> => {
    const meta = lockMeta || loadLockMetadata();
    if (!meta) return false;

    const cleanAns = answerOrKey.trim().toLowerCase();
    const cleanRec = answerOrKey.trim().toUpperCase();

    let dek: CryptoKey | null = null;
    if (await verifySecret(cleanAns, meta.answerSalt, meta.answerVerifier)) {
      dek = await unwrapDekWithSecret(meta.wrappedDekByAnswer, cleanAns, meta.answerSalt);
    } else if (await verifySecret(cleanRec, meta.recoverySalt, meta.recoveryVerifier)) {
      dek = await unwrapDekWithSecret(meta.wrappedDekByRecovery, cleanRec, meta.recoverySalt);
    }

    if (!dek) return false;
    const decrypted = await decryptStoredState(dek);
    if (!decrypted) return false;

    const pinAuth = await createSecretVerifier(newPin);
    const wrappedDekByPin = await wrapDekWithSecret(dek, newPin, pinAuth.salt);
    const nextState = appendActivityLog(
      {
        ...decrypted,
        appLock: {
          ...decrypted.appLock,
          enabled: true,
          pinSalt: pinAuth.salt,
          pinVerifier: pinAuth.verifier,
          wrappedDekByPin,
        },
      },
      'keamanan',
      'Pemulihan Akses & Reset PIN',
      'Akses dipulihkan melalui pertanyaan pemulihan/recovery key.'
    );

    await persistState(nextState, dek);
    setOutputMode(nextState.defaultOutputMode || 'matrix');
    setDashboard(resolveInitialDraft(nextState));
    setIsLocked(false);
    setLockReason('');
    notify('Akses dipulihkan & sandi baru diterapkan tanpa kehilangan data.', 'success');
    return true;
  };

  // Backup execution helper
  const runBackupNow = useCallback(
    async (type: 'Manual' | 'Otomatis', silent = false) => {
      const current = stateRef.current;
      if (!current) return;
      const dek = activeDekRef.current;
      if (current.backupConfig.encryptBackups && !dek) {
        if (!silent) {
          notify(
            'Backup terenkripsi membutuhkan Kunci Aplikasi (PIN) aktif. Aktifkan Kunci Aplikasi di Pengaturan → Keamanan, atau matikan enkripsi auto-backup / gunakan Unduh Backup Terenkripsi.',
            'error'
          );
        }
        return;
      }

      const now = new Date();
      const nowIso = now.toISOString();
      const prefix = current.backupConfig.filePrefix || 'JadwalTeknisi_Backup';
      const dateStamp = getLocalDateStr(now);
      const timeStamp = `${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}`;
      const isEnc = Boolean(current.backupConfig.encryptBackups && dek);
      const ext = isEnc ? '.enc.json' : '.json';
      const fileName = current.backupConfig.overwriteSingle
        ? `${prefix}_Latest${ext}`
        : `${prefix}_${dateStamp}_${timeStamp}${ext}`;

      let dirResult = 'Browser Storage';
      const serializeForDisk = async () => {
        if (isEnc && dek) {
          const env = await encryptJsonWithDek(current, dek);
          return JSON.stringify(env, null, 2);
        }
        return JSON.stringify(current, null, 2);
      };

      if (dirHandle) {
        try {
          const perm = await (dirHandle as unknown as {
            queryPermission: (opts: { mode: string }) => Promise<string>;
          }).queryPermission({ mode: 'readwrite' });
          if (perm === 'granted') {
            dirPermWarnedRef.current = false;
            const fileHandle = await dirHandle.getFileHandle(fileName, { create: true });
            const writable = await fileHandle.createWritable();
            await writable.write(await serializeForDisk());
            await writable.close();
            dirResult = `Folder: ${dirHandle.name}/${fileName}`;
          } else {
            dirResult = 'Folder perlu izin ulang';
            if (!dirPermWarnedRef.current) {
              dirPermWarnedRef.current = true;
              notify('Izin folder backup lokal perlu diverifikasi ulang di Pengaturan → Backup.', 'error');
            }
          }
        } catch {
          dirResult = 'Gagal tulis ke folder';
        }
      } else if (type === 'Manual' && current.backupConfig.autoDownloadFallback) {
        const blob = new Blob([await serializeForDisk()], { type: 'application/json' });
        triggerBlobDownload(blob, fileName);
        dirResult = 'Diunduh otomatis';
      }

      if (current.backupConfig.encryptBackups && !dek) {
        dirResult += ' (Plaintext — kunci nonaktif)';
      }

      const prevSnaps = await getInternalBackups(dek);
      const snap: InternalBackupSnapshot = {
        id: uid(),
        timestamp: nowIso,
        type,
        summary: `${current.history.length} minggu, ${current.technicians.length} teknisi`,
        dirResult,
        payload: current,
      };
      const maxSnap = Math.max(2, current.backupConfig.maxInternalSnapshots || 8);
      const nextSnaps = [snap, ...prevSnaps].slice(0, maxSnap);
      await saveInternalBackups(nextSnaps, dek, Boolean(current.appLock.enabled && dek));

      const updated = appendActivityLog(
        {
          ...current,
          backupConfig: {
            ...current.backupConfig,
            lastBackupAt: nowIso,
          },
        },
        'backup',
        `Backup ${type}`,
        `${snap.summary} (${dirResult})`
      );
      await persistState(updated, dek);
      if (!silent) {
        notify(`Backup ${type.toLowerCase()} tersimpan (${dirResult}).`, 'success');
      }
    },
    [dirHandle, persistState, notify]
  );

  // Automatic periodic backup timer
  useEffect(() => {
    if (isLocked || !state?.backupConfig?.enabled) return;
    const ms = Math.max(5, state.backupConfig.intervalMinutes || 30) * 60 * 1000;
    const id = setInterval(() => {
      void runBackupNow('Otomatis', true);
    }, ms);
    return () => clearInterval(id);
  }, [isLocked, state?.backupConfig?.enabled, state?.backupConfig?.intervalMinutes, runBackupNow]);

  const handlePickBackupDir = async () => {
    const picker = (window as unknown as { showDirectoryPicker?: () => Promise<FileSystemDirectoryHandle> })
      .showDirectoryPicker;
    if (!picker) {
      notify('Browser ini tidak mendukung pemilihan folder lokal langsung. Gunakan tombol Unduh Backup.', 'error');
      return;
    }
    try {
      const handle = await picker();
      setDirHandle(handle);
      await saveDirHandleToIDB(handle);
      if (state) {
        await persistState(
          appendActivityLog(
            {
              ...state,
              backupConfig: { ...state.backupConfig, dirName: handle.name },
            },
            'backup',
            'Hubungkan Folder Backup',
            `Folder tujuan: ${handle.name}`
          )
        );
      }
      notify(`Folder backup terhubung: ${handle.name}`, 'success');
    } catch {
      // User cancelled picker
    }
  };

  const handleVerifyBackupDir = async () => {
    if (!dirHandle) return;
    try {
      const req = await (dirHandle as unknown as {
        requestPermission: (opts: { mode: string }) => Promise<string>;
      }).requestPermission({ mode: 'readwrite' });
      notify(req === 'granted' ? 'Izin folder backup aktif.' : 'Izin folder ditolak.', req === 'granted' ? 'success' : 'error');
    } catch {
      notify('Gagal meminta ulang izin folder.', 'error');
    }
  };

  const handleDisconnectBackupDir = async () => {
    await deleteDirHandleFromIDB();
    setDirHandle(null);
    if (state) {
      await persistState(
        appendActivityLog(
          {
            ...state,
            backupConfig: { ...state.backupConfig, dirName: '' },
          },
          'backup',
          'Putuskan Folder Backup',
          'Koneksi folder backup lokal diputus.'
        )
      );
    }
    notify('Koneksi folder backup diputus.', 'info');
  };

  const handleSelectSchedule = async (sch: ScheduleRecord) => {
    if (!state) return;
    await persistState({ ...state, activeScheduleId: sch.id });
    setDashboard(buildDraftFromSchedule(sch));
    switchMainTab('schedule');
  };

  const handlePrepareNewWeekFromHistory = async () => {
    if (!state) return;
    const actual = getActualWeekInfo();
    let target = { week: actual.week, year: actual.year };
    while (state.history.some((h) => h.weekNumber === target.week && h.year === target.year)) {
      target = stepWeekPair(target.week, target.year, 1);
    }
    await persistState({ ...state, activeScheduleId: null });
    setDashboard(buildEmptyDraftForWeek(state, target.week, target.year));
    switchMainTab('schedule');
    notify(`Form jadwal baru dibuka untuk Minggu #${target.week}/${target.year}.`, 'success');
  };

  if (booting) {
    return (
      <div className="min-h-screen bg-slate-100 flex items-center justify-center text-sm font-medium text-slate-500">
        Memuat ruang kerja penjadwalan...
      </div>
    );
  }

  if (isLocked || !state || !dashboard) {
    return (
      <AppLockScreen
        lockMeta={lockMeta}
        reasonMessage={lockReason}
        onUnlockWithPin={handleUnlockWithPin}
        onRecoverWithAnswerOrKey={handleRecoverWithAnswerOrKey}
      />
    );
  }

  const navItems: { id: MainTab; label: string; icon: React.ReactNode }[] = [
    { id: 'schedule', label: 'Jadwal', icon: <CalendarDays className="h-4 w-4" /> },
    { id: 'transitions', label: 'Pergeseran', icon: <TrendingUp className="h-4 w-4" /> },
    { id: 'history', label: 'Histori', icon: <History className="h-4 w-4" /> },
    { id: 'master', label: 'Master & Rotasi', icon: <Database className="h-4 w-4" /> },
    { id: 'settings', label: 'Pengaturan', icon: <Settings className="h-4 w-4" /> },
  ];

  return (
    <div className="min-h-screen bg-slate-100 text-slate-900 flex flex-col">
      {/* Top Bar — Clean Responsive Zones */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-sm">
        <div className="mx-auto flex h-12 sm:h-14 max-w-[1440px] items-center justify-between gap-2 sm:gap-4 px-3 sm:px-6">
          {/* Brand Wordmark */}
          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0 min-w-0">
            <img src="./pwa-192x192.png" alt="ShiftTeknisi" className="h-6 w-6 sm:h-7 sm:w-7 rounded-md shrink-0" />
            <div className="leading-tight truncate">
              <span className="text-sm font-bold tracking-tight text-slate-900 whitespace-nowrap">
                ShiftTeknisi
              </span>
              <span className="hidden lg:inline-block ml-2 text-[11px] font-medium text-slate-400 whitespace-nowrap">
                Admin Console
              </span>
            </div>
          </div>

          {/* Desktop Navigation Links */}
          <nav className="hidden md:flex items-center gap-1 overflow-x-auto">
            {navItems.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => switchMainTab(item.id)}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                    active
                      ? 'bg-blue-50 text-blue-800 border border-blue-200'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 border border-transparent'
                  }`}
                >
                  {item.icon}
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>

          {/* Right Utility Zone */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {!isOnline && (
              <span
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-100 px-2 py-1 text-[11px] font-semibold text-slate-600 whitespace-nowrap"
                title="Mode Offline"
              >
                <WifiOff className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Offline</span>
              </span>
            )}

            {!pwa.isInstalled && pwa.isInstallable && (
              <button
                type="button"
                onClick={() => void pwa.install()}
                className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2 sm:px-2.5 py-1.5 text-[11px] sm:text-xs font-semibold text-blue-800 hover:bg-blue-100 whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Install App</span>
                <span className="sm:hidden">Install</span>
              </button>
            )}

            {!pwa.isInstalled && !pwa.isInstallable && pwa.isIOS && (
              <button
                type="button"
                onClick={() => setIosGuideOpen(true)}
                className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2 sm:px-2.5 py-1.5 text-[11px] sm:text-xs font-semibold text-blue-800 hover:bg-blue-100 whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Install iOS</span>
                <span className="sm:hidden">iOS</span>
              </button>
            )}

            {state.appLock.enabled ? (
              <button
                type="button"
                onClick={() => lockNow('Aplikasi dikunci manual oleh admin.')}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap"
              >
                <Lock className="h-3.5 w-3.5" /> Kunci
              </button>
            ) : (
              <button
                type="button"
                onClick={() => switchMainTab('settings')}
                className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2 sm:px-3 py-1.5 text-[11px] sm:text-xs font-semibold text-amber-800 hover:bg-amber-100 whitespace-nowrap"
              >
                <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                <span className="hidden sm:inline">Kunci Nonaktif</span>
                <span className="sm:hidden">Nonaktif</span>
              </button>
            )}
          </div>
        </div>

        {/* Mobile Navigation Strip (fits cleanly on 360px+ viewports) */}
        <nav className="md:hidden grid grid-cols-5 gap-1 border-t border-slate-200 bg-slate-50/90 px-1.5 py-1.5">
          {navItems.map((item) => {
            const active = activeTab === item.id;
            const mobileLabel =
              item.id === 'master' ? 'Master' : item.id === 'transitions' ? 'Geser' : item.label;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => switchMainTab(item.id)}
                className={`flex flex-col items-center justify-center gap-0.5 rounded-lg py-1 px-0.5 text-[10.5px] font-semibold transition-colors ${
                  active
                    ? 'bg-white text-blue-800 border border-blue-200 shadow-xs'
                    : 'text-slate-600 hover:bg-white/70 border border-transparent'
                }`}
              >
                {item.icon}
                <span className="truncate max-w-full leading-tight">{mobileLabel}</span>
              </button>
            );
          })}
        </nav>
      </header>

      {/* Main Content */}
      <main className="mx-auto w-full max-w-[1440px] flex-1 px-2.5 py-3.5 sm:px-6 sm:py-5">
        {activeTab === 'schedule' && (
          <ScheduleTab
            state={state}
            dashboard={dashboard}
            outputMode={outputMode}
            onChangeOutputMode={setOutputMode}
            onUpdateDashboard={setDashboard}
            onSelectSchedule={(sch) => void handleSelectSchedule(sch)}
            onSaveState={(next) => void persistState(next)}
            onLogActivity={(cat, act, det) => void handleLogActivity(cat, act, det)}
            onNotify={notify}
          />
        )}

        {activeTab === 'transitions' && (
          <TransitionsTab
            state={state}
            dashboardWeek={dashboard.weekNumber}
            dashboardYear={dashboard.year}
            activeSubTab={transitionsSubTab}
            onChangeSubTab={switchTransitionsSubTab}
            onSaveState={(next) => void persistState(next)}
            onOpenMasterLevels={() => {
              switchMasterSubTab('skills');
              switchMainTab('master');
            }}
            onOpenScheduleInTab={(sch) => void handleSelectSchedule(sch)}
            onLogActivity={(cat, act, det) => void handleLogActivity(cat, act, det)}
            onNotify={notify}
          />
        )}

        {activeTab === 'history' && (
          <HistoryTab
            state={state}
            outputMode={outputMode}
            dashboardWeek={dashboard.weekNumber}
            dashboardYear={dashboard.year}
            onViewSchedule={(sch) => void handleSelectSchedule(sch)}
            onPrepareNewWeek={() => void handlePrepareNewWeekFromHistory()}
            onOpenOvertimeAnalysis={() => {
              switchTransitionsSubTab('overtime');
              switchMainTab('transitions');
            }}
            onSaveState={(next) => void persistState(next)}
            onNotify={notify}
          />
        )}

        {activeTab === 'master' && (
          <MasterRotationTab
            state={state}
            dashboardWeek={dashboard.weekNumber}
            dashboardYear={dashboard.year}
            activeSubTab={masterSubTab}
            onChangeSubTab={switchMasterSubTab}
            onSaveState={(next) => void persistState(next)}
            onLogActivity={(cat, act, det) => void handleLogActivity(cat, act, det)}
            onNotify={notify}
          />
        )}

        {activeTab === 'settings' && (
          <SettingsTab
            state={state}
            dashboardWeek={dashboard.weekNumber}
            dashboardYear={dashboard.year}
            activeDek={activeDek}
            dirHandle={dirHandle}
            onSaveState={persistState}
            onLockNow={() => lockNow('Aplikasi dikunci manual oleh admin.')}
            onPickBackupDir={handlePickBackupDir}
            onVerifyBackupDir={handleVerifyBackupDir}
            onDisconnectBackupDir={handleDisconnectBackupDir}
            onRunBackupNow={runBackupNow}
            onNotify={notify}
          />
        )}
      </main>

      {/* iOS PWA Install Modal */}
      <Modal
        open={iosGuideOpen}
        onClose={() => setIosGuideOpen(false)}
        title="Pasang ShiftTeknisi di iOS"
        size="sm"
      >
        <div className="space-y-3 text-xs text-slate-600 leading-relaxed">
          <p>Untuk menggunakan aplikasi ini secara offline penuh di iPhone atau iPad:</p>
          <ol className="list-decimal pl-5 space-y-1.5 text-slate-700">
            <li>Ketuk tombol <strong>Bagikan (Share)</strong> di bilah bawah Safari.</li>
            <li>Pilih <strong>Tambah ke Layar Utama (Add to Home Screen)</strong>.</li>
            <li>Ketuk <strong>Tambah</strong> untuk membuat pintasan aplikasi.</li>
          </ol>
          <div className="flex justify-end pt-2">
            <button
              type="button"
              onClick={() => setIosGuideOpen(false)}
              className="rounded-lg bg-blue-800 px-4 py-1.5 text-xs font-semibold text-white"
            >
              Mengerti
            </button>
          </div>
        </div>
      </Modal>

      {/* Toast Stack */}
      <div className="fixed bottom-3 left-3 right-3 sm:left-auto sm:right-4 sm:bottom-4 z-50 flex flex-col gap-2 sm:max-w-sm">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`flex items-start justify-between gap-2.5 rounded-lg border px-3.5 py-2.5 text-xs font-medium shadow-md ${
              t.type === 'success'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                : t.type === 'error'
                  ? 'border-red-200 bg-red-50 text-red-900'
                  : 'border-slate-200 bg-white text-slate-800'
            }`}
          >
            <span className="flex items-center gap-2">
              {t.type === 'success' && <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />}
              {t.message}
            </span>
            <button
              type="button"
              onClick={() => setToasts((prev) => prev.filter((x) => x.id !== t.id))}
              className="text-slate-400 hover:text-slate-600"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
