import React, { useEffect, useRef, useState } from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  CheckCircle2,
  ClipboardList,
  Download,
  Eye,
  FileSpreadsheet,
  FolderOpen,
  HardDrive,
  KeyRound,
  Lock,
  RefreshCw,
  RotateCcw,
  Search,
  Shield,
  ShieldAlert,
  SlidersHorizontal,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  ActivityLogCategory,
  AppState,
  InternalBackupSnapshot,
  OutputMode,
  OutputPeriodFontSize,
  OutputPeriodPosition,
  OutputPeriodWeight,
  OutputTableStyleConfig,
  OutputTableTextSize,
  OutputTextAlign,
  OutputTextCase,
} from '../types/schedule';
import { ACTIVITY_CATEGORY_LABELS, appendActivityLog } from '../utils/activityLogger';
import {
  createSecretVerifier,
  decryptBackupPayload,
  encryptBackupPayload,
  generateCryptographicRecoveryKey,
  generateDek,
  isEncryptedBackupFile,
  verifySecret,
  wrapDekWithSecret,
} from '../utils/crypto';
import {
  createDefaultState,
  DEFAULT_OUTPUT_STYLE_CONFIG,
  DEFAULT_OUTPUT_TITLE,
  normalizeOutputStyleConfig,
  normalizeStateData,
} from '../utils/defaults';
import { formatDateID, getLocalDateStr } from '../utils/dates';
import { exportActivityLogsToExcel, triggerBlobDownload } from '../utils/exportUtils';
import { getInternalBackups, saveInternalBackups } from '../utils/storage';
import { GeneralNoteBlock } from './GeneralNoteBlock';
import { Modal } from './Modal';
import { OutputHeaderBanner } from './OutputHeaderBanner';
import { OutputTable } from './OutputTable';
import { PaginationBar, type PageSizeOption } from './PaginationBar';
import { WeekNavigator } from './WeekNavigator';

const MAX_JSON_BACKUP_BYTES = 15 * 1024 * 1024;

function buildSettingsSyncSignature(s: AppState): string {
  return JSON.stringify({
    defaultOutputMode: s.defaultOutputMode,
    outputStyleConfig: normalizeOutputStyleConfig(s.outputStyleConfig),
    appLock: {
      enabled: s.appLock.enabled,
      idleMinutes: s.appLock.idleMinutes,
      lockOnLeave: s.appLock.lockOnLeave,
      recoveryQuestion: s.appLock.recoveryQuestion,
    },
    backupConfig: {
      enabled: s.backupConfig.enabled,
      intervalMinutes: s.backupConfig.intervalMinutes,
      maxInternalSnapshots: s.backupConfig.maxInternalSnapshots,
      filePrefix: s.backupConfig.filePrefix,
      overwriteSingle: s.backupConfig.overwriteSingle,
      autoDownloadFallback: s.backupConfig.autoDownloadFallback,
      encryptBackups: s.backupConfig.encryptBackups,
    },
  });
}

interface SettingsTabProps {
  state: AppState;
  dashboardWeek: number;
  dashboardYear: number;
  activeDek: CryptoKey | null;
  dirHandle: FileSystemDirectoryHandle | null;
  onSaveState: (
    next: AppState,
    nextDek?: CryptoKey | null,
    opts?: { syncDashboard?: boolean }
  ) => Promise<void>;
  onLockNow: () => void;
  onPickBackupDir: () => Promise<void>;
  onVerifyBackupDir: () => Promise<void>;
  onDisconnectBackupDir: () => Promise<void>;
  onRunBackupNow: (type: 'Manual' | 'Otomatis', silent?: boolean) => Promise<void>;
  onNotify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export const SettingsTab: React.FC<SettingsTabProps> = ({
  state,
  dashboardWeek,
  dashboardYear,
  activeDek,
  dirHandle,
  onSaveState,
  onLockNow,
  onPickBackupDir,
  onVerifyBackupDir,
  onDisconnectBackupDir,
  onRunBackupNow,
  onNotify,
}) => {
  const [snapNav, setSnapNav] = useState({ week: dashboardWeek, year: dashboardYear });
  const [defOut, setDefOut] = useState<OutputMode>(state.defaultOutputMode);
  const [draftStyle, setDraftStyle] = useState<OutputTableStyleConfig>(() =>
    normalizeOutputStyleConfig(state.outputStyleConfig)
  );
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewMode, setPreviewMode] = useState<OutputMode>(state.defaultOutputMode);
  const [previewCompact, setPreviewCompact] = useState(false);

  // Lock setup / update form
  const [pinInput, setPinInput] = useState('');
  const [pinConfirm, setPinConfirm] = useState('');
  const [idleMin, setIdleMin] = useState(state.appLock.idleMinutes);
  const [lockOnLeave, setLockOnLeave] = useState(state.appLock.lockOnLeave);
  const [recQuestion, setRecQuestion] = useState(state.appLock.recoveryQuestion);
  const [recAnswer, setRecAnswer] = useState('');
  const [lockBusy, setLockBusy] = useState(false);

  // Modals
  const [oneTimeRecoveryKey, setOneTimeRecoveryKey] = useState<string | null>(null);
  const [disableLockModal, setDisableLockModal] = useState(false);
  const [disablePinCheck, setDisablePinCheck] = useState('');

  // Backup settings state
  const [bkEnabled, setBkEnabled] = useState(state.backupConfig.enabled);
  const [bkInterval, setBkInterval] = useState(state.backupConfig.intervalMinutes);
  const [bkMaxSnap, setBkMaxSnap] = useState(state.backupConfig.maxInternalSnapshots);
  const [bkPrefix, setBkPrefix] = useState(state.backupConfig.filePrefix);
  const [bkOverwrite, setBkOverwrite] = useState(state.backupConfig.overwriteSingle);
  const [bkAutoDl, setBkAutoDl] = useState(state.backupConfig.autoDownloadFallback);
  const [bkEncrypt, setBkEncrypt] = useState(state.backupConfig.encryptBackups);

  const [snapshots, setSnapshots] = useState<InternalBackupSnapshot[]>([]);

  // Encrypted download & restore passphrase modals
  const [encDownloadModal, setEncDownloadModal] = useState(false);
  const [encDownloadPass, setEncDownloadPass] = useState('');
  const [pendingEncryptedRestore, setPendingEncryptedRestore] = useState<unknown>(null);
  const [restorePass, setRestorePass] = useState('');
  const [restoreBusy, setRestoreBusy] = useState(false);
  const [resetConfirmOpen, setResetConfirmOpen] = useState(false);

  // Activity Log Filters & Pagination
  const [logCatFilter, setLogCatFilter] = useState<'all' | ActivityLogCategory>('all');
  const [logSearch, setLogSearch] = useState('');
  const [logPage, setLogPage] = useState(1);
  const [logPageSize, setLogPageSize] = useState<PageSizeOption>(10);
  const [clearLogsConfirmOpen, setClearLogsConfirmOpen] = useState(false);

  const lastSyncedSigRef = useRef<string>(buildSettingsSyncSignature(state));

  useEffect(() => {
    const nextSig = buildSettingsSyncSignature(state);
    if (nextSig === lastSyncedSigRef.current) return;
    lastSyncedSigRef.current = nextSig;
    setDefOut(state.defaultOutputMode);
    setDraftStyle(normalizeOutputStyleConfig(state.outputStyleConfig));
    setIdleMin(state.appLock.idleMinutes);
    setLockOnLeave(state.appLock.lockOnLeave);
    setRecQuestion(state.appLock.recoveryQuestion);
    setBkEnabled(state.backupConfig.enabled);
    setBkInterval(state.backupConfig.intervalMinutes);
    setBkMaxSnap(state.backupConfig.maxInternalSnapshots);
    setBkPrefix(state.backupConfig.filePrefix);
    setBkOverwrite(state.backupConfig.overwriteSingle);
    setBkAutoDl(state.backupConfig.autoDownloadFallback);
    setBkEncrypt(state.backupConfig.encryptBackups);
  }, [state]);

  const refreshSnapshots = async () => {
    const list = await getInternalBackups(activeDek);
    setSnapshots(list);
  };

  useEffect(() => {
    void refreshSnapshots();
  }, [state.backupConfig.lastBackupAt, activeDek]);

  const handleSaveGeneral = async () => {
    const cleanStyle: OutputTableStyleConfig = {
      ...draftStyle,
      outputTitle: draftStyle.outputTitle.trim() || DEFAULT_OUTPUT_TITLE,
    };
    setDraftStyle(cleanStyle);
    await onSaveState(
      appendActivityLog(
        {
          ...state,
          defaultOutputMode: defOut,
          outputStyleConfig: cleanStyle,
        },
        'pengaturan',
        'Simpan Pengaturan Umum & Output',
        `Judul "${cleanStyle.outputTitle}" · Periode (${cleanStyle.periodFontSize}/${cleanStyle.periodPosition})`
      )
    );
    onNotify('Pengaturan umum & tampilan output disimpan.', 'success');
  };

  const handleResetGeneralDefault = () => {
    setDefOut('matrix');
    setDraftStyle({ ...DEFAULT_OUTPUT_STYLE_CONFIG });
    onNotify('Pengaturan dikembalikan ke default awal. Klik Preview atau Simpan untuk menerapkan.', 'info');
  };

  const handleEnableOrUpdateLock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!state.appLock.enabled && pinInput.length < 6) {
      onNotify('Sandi/PIN minimal 6 karakter untuk enkripsi yang aman.', 'error');
      return;
    }
    if (pinInput && pinInput !== pinConfirm) {
      onNotify('Konfirmasi sandi tidak cocok.', 'error');
      return;
    }
    if (pinInput && pinInput.length < 6) {
      onNotify('Sandi/PIN minimal 6 karakter.', 'error');
      return;
    }
    if (!state.appLock.enabled && recAnswer.trim().length < 4) {
      onNotify('Jawaban pemulihan minimal 4 karakter agar akses tetap aman.', 'error');
      return;
    }
    if (recAnswer.trim() && recAnswer.trim().length < 4) {
      onNotify('Jawaban pemulihan baru minimal 4 karakter.', 'error');
      return;
    }

    setLockBusy(true);
    try {
      const dek = activeDek || (await generateDek());
      let nextLock = {
        ...state.appLock,
        enabled: true,
        idleMinutes: Math.max(1, Number(idleMin) || 5),
        lockOnLeave,
        recoveryQuestion: recQuestion.trim() || 'Kode pabrik atau nama supervisor?',
      };

      if (pinInput) {
        const pinAuth = await createSecretVerifier(pinInput);
        nextLock.pinSalt = pinAuth.salt;
        nextLock.pinVerifier = pinAuth.verifier;
        nextLock.wrappedDekByPin = await wrapDekWithSecret(dek, pinInput, pinAuth.salt);
      }

      if (recAnswer.trim()) {
        const cleanAns = recAnswer.trim().toLowerCase();
        const ansAuth = await createSecretVerifier(cleanAns);
        nextLock.answerSalt = ansAuth.salt;
        nextLock.answerVerifier = ansAuth.verifier;
        nextLock.wrappedDekByAnswer = await wrapDekWithSecret(dek, cleanAns, ansAuth.salt);
      }

      let generatedRecKey: string | null = null;
      if (!nextLock.recoveryVerifier || !nextLock.wrappedDekByRecovery) {
        generatedRecKey = generateCryptographicRecoveryKey();
        const recAuth = await createSecretVerifier(generatedRecKey.toUpperCase());
        nextLock.recoverySalt = recAuth.salt;
        nextLock.recoveryVerifier = recAuth.verifier;
        nextLock.wrappedDekByRecovery = await wrapDekWithSecret(dek, generatedRecKey.toUpperCase(), recAuth.salt);
      }

      await onSaveState(
        appendActivityLog(
          { ...state, appLock: nextLock },
          'keamanan',
          state.appLock.enabled ? 'Perbarui Keamanan & Sandi' : 'Aktifkan Enkripsi & Kunci',
          `Idle ${Math.max(1, Number(idleMin) || 5)} menit${lockOnLeave ? ', kunci saat tab ditinggalkan' : ''}`
        ),
        dek
      );
      setPinInput('');
      setPinConfirm('');
      setRecAnswer('');
      if (generatedRecKey) {
        setOneTimeRecoveryKey(generatedRecKey);
      }
      onNotify('Enkripsi AES-GCM-256 & kunci aplikasi aktif.', 'success');
    } catch {
      onNotify('Gagal mengkonfigurasi enkripsi perangkat.', 'error');
    } finally {
      setLockBusy(false);
    }
  };

  const handleRegenerateRecoveryKey = async () => {
    if (!activeDek || !state.appLock.enabled) {
      onNotify('Aktifkan enkripsi terlebih dahulu.', 'error');
      return;
    }
    const newRecKey = generateCryptographicRecoveryKey();
    const recAuth = await createSecretVerifier(newRecKey.toUpperCase());
    const wrapped = await wrapDekWithSecret(activeDek, newRecKey.toUpperCase(), recAuth.salt);
    await onSaveState(
      appendActivityLog(
        {
          ...state,
          appLock: {
            ...state.appLock,
            recoverySalt: recAuth.salt,
            recoveryVerifier: recAuth.verifier,
            wrappedDekByRecovery: wrapped,
          },
        },
        'keamanan',
        'Buat Kode Darurat Baru',
        'Kode pemulihan darurat diperbarui.'
      ),
      activeDek
    );
    setOneTimeRecoveryKey(newRecKey);
    onNotify('Kode darurat baru dibuat. Simpan sekarang — tidak ditampilkan lagi.', 'info');
  };

  const handleConfirmDisableLock = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = await verifySecret(disablePinCheck, state.appLock.pinSalt, state.appLock.pinVerifier);
    if (!ok) {
      onNotify('Sandi saat ini salah.', 'error');
      return;
    }
    const nextLock = {
      ...state.appLock,
      enabled: false,
      pinSalt: '',
      pinVerifier: '',
      wrappedDekByPin: '',
      answerSalt: '',
      answerVerifier: '',
      wrappedDekByAnswer: '',
      recoverySalt: '',
      recoveryVerifier: '',
      wrappedDekByRecovery: '',
    };
    await onSaveState(
      appendActivityLog(
        { ...state, appLock: nextLock },
        'keamanan',
        'Nonaktifkan Kunci Aplikasi',
        'Enkripsi lokal & layar kunci dinonaktifkan.'
      ),
      null
    );
    setDisablePinCheck('');
    setDisableLockModal(false);
    onNotify('Kunci aplikasi dinonaktifkan dan penyimpanan dibuka.', 'info');
  };

  const handleSaveBackupConfig = async () => {
    await onSaveState(
      appendActivityLog(
        {
          ...state,
          backupConfig: {
            ...state.backupConfig,
            enabled: bkEnabled,
            intervalMinutes: Math.max(5, Number(bkInterval) || 30),
            maxInternalSnapshots: Math.min(25, Math.max(2, Number(bkMaxSnap) || 8)),
            filePrefix: bkPrefix.trim() || 'JadwalTeknisi_Backup',
            overwriteSingle: bkOverwrite,
            autoDownloadFallback: bkAutoDl,
            encryptBackups: bkEncrypt,
          },
        },
        'backup',
        'Simpan Konfigurasi Backup',
        bkEnabled ? `Auto-backup tiap ${Math.max(5, Number(bkInterval) || 30)} menit` : 'Auto-backup nonaktif'
      )
    );
    onNotify('Konfigurasi backup disimpan.', 'success');
  };

  const downloadJsonObject = (obj: unknown, filename: string) => {
    const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
    triggerBlobDownload(blob, filename);
  };

  const handleDownloadBackupClick = () => {
    if (bkEncrypt) {
      setEncDownloadPass('');
      setEncDownloadModal(true);
      return;
    }
    const d = getLocalDateStr();
    const fn = `${bkPrefix || 'JadwalTeknisi_Backup'}_${d}.json`;
    downloadJsonObject(state, fn);
    void onSaveState(
      appendActivityLog(state, 'backup', 'Ekspor Backup (.json)', `Mengunduh file backup ${fn}`)
    );
    onNotify('File backup JSON standar berhasil diunduh.', 'success');
  };

  const handleConfirmEncryptedDownload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (encDownloadPass.length < 6) {
      onNotify('Kata sandi file backup minimal 6 karakter.', 'error');
      return;
    }
    const envelope = await encryptBackupPayload(state, encDownloadPass);
    const d = getLocalDateStr();
    const fn = `${bkPrefix || 'JadwalTeknisi_Backup'}_${d}.enc.json`;
    downloadJsonObject(envelope, fn);
    setEncDownloadModal(false);
    setEncDownloadPass('');
    await onSaveState(
      appendActivityLog(state, 'backup', 'Ekspor Backup Terenkripsi', `Mengunduh file ${fn}`)
    );
    onNotify('File backup terenkripsi (.enc.json) berhasil diunduh.', 'success');
  };

  const applyRestoredPayload = async (rawPayload: unknown) => {
    const normalized = normalizeStateData(rawPayload);
    // Preserve current device lock configuration unless restored file had none
    const preservedLock = state.appLock.enabled ? state.appLock : normalized.appLock;
    const nextState = appendActivityLog(
      { ...normalized, appLock: preservedLock },
      'backup',
      'Restore Data dari File Backup',
      `Memulihkan ${normalized.history.length} minggu, ${normalized.technicians.length} teknisi.`
    );
    await onSaveState(nextState, activeDek, { syncDashboard: true });
    onNotify('Data berhasil dipulihkan dari file backup.', 'success');
  };

  const handleRestoreFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > MAX_JSON_BACKUP_BYTES) {
      onNotify('Ukuran file backup melebihi batas aman (maks. 15 MB).', 'error');
      e.target.value = '';
      return;
    }
    try {
      const txt = await file.text();
      const parsed = JSON.parse(txt);
      if (isEncryptedBackupFile(parsed)) {
        setPendingEncryptedRestore(parsed);
        setRestorePass('');
      } else {
        await applyRestoredPayload(parsed);
      }
    } catch {
      onNotify('File backup JSON tidak valid atau rusak.', 'error');
    } finally {
      e.target.value = '';
    }
  };

  const handleDecryptAndRestore = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingEncryptedRestore || !isEncryptedBackupFile(pendingEncryptedRestore)) return;
    setRestoreBusy(true);
    try {
      const decrypted = await decryptBackupPayload<unknown>(pendingEncryptedRestore, restorePass);
      await applyRestoredPayload(decrypted);
      setPendingEncryptedRestore(null);
      setRestorePass('');
    } catch {
      onNotify('Kata sandi dekripsi backup salah.', 'error');
    } finally {
      setRestoreBusy(false);
    }
  };

  const handleRestoreSnapshot = async (snap: InternalBackupSnapshot) => {
    const normalized = normalizeStateData(snap.payload);
    const nextState = appendActivityLog(
      { ...normalized, appLock: state.appLock },
      'backup',
      'Pulihkan Snapshot Internal',
      `Snapshot ${snap.type} (${new Date(snap.timestamp).toLocaleString('id-ID')})`
    );
    await onSaveState(nextState, activeDek, { syncDashboard: true });
    onNotify(`Snapshot ${formatDateID(getLocalDateStr(new Date(snap.timestamp)))} berhasil dipulihkan.`, 'success');
  };

  const handleDeleteSnapshot = async (id: string) => {
    const targetSnap = snapshots.find((s) => s.id === id);
    const nextList = snapshots.filter((s) => s.id !== id);
    await saveInternalBackups(nextList, activeDek, Boolean(state.appLock.enabled && activeDek));
    setSnapshots(nextList);
    await onSaveState(
      appendActivityLog(
        state,
        'backup',
        'Hapus Snapshot Internal',
        targetSnap ? `Snapshot ${targetSnap.type} (${targetSnap.summary})` : id
      )
    );
    onNotify('Snapshot internal dihapus.', 'info');
  };

  const handleResetFactoryDefault = async () => {
    const fresh = createDefaultState();
    await onSaveState(
      appendActivityLog(
        { ...fresh, appLock: state.appLock },
        'pengaturan',
        'Reset Data Awal Pabrik',
        'Seluruh data dikembalikan ke konfigurasi standar awal.'
      ),
      activeDek,
      { syncDashboard: true }
    );
    setResetConfirmOpen(false);
    onNotify('Data dikembalikan ke konfigurasi standar (10 Teknisi, 3 Gedung + 1 Leader).', 'success');
  };

  const handleClearActivityLogs = async () => {
    await onSaveState({ ...state, activityLogs: [] });
    setClearLogsConfirmOpen(false);
    setLogPage(1);
    onNotify('Log histori aktivitas berhasil dibersihkan.', 'info');
  };

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* General Settings */}
      <div className="rounded-xl border border-slate-200 bg-white p-3.5 sm:p-5 shadow-xs space-y-5">
        <div className="flex items-start gap-3 border-b border-slate-100 pb-4">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-700">
            <SlidersHorizontal className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-sm sm:text-base font-bold text-slate-900">Pengaturan Umum Penjadwalan &amp; Output</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Atur tampilan default, ukuran teks, perataan nama teknisi, dan format huruf tabel jadwal. (Arah rotasi diatur di menu Master &amp; Rotasi → Urutan Rotasi).
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
          <div className="md:col-span-2 lg:col-span-1">
            <label className="mb-1.5 block text-xs font-semibold text-slate-600">Judul Output Jadwal</label>
            <input
              type="text"
              value={draftStyle.outputTitle}
              onChange={(e) =>
                setDraftStyle((prev) => ({ ...prev, outputTitle: e.target.value }))
              }
              placeholder={DEFAULT_OUTPUT_TITLE}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-900"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-600">Tampilan Output Default</label>
            <select
              value={defOut}
              onChange={(e) => setDefOut(e.target.value as OutputMode)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              <option value="matrix">Matriks Utama (Bagian x Shift)</option>
              <option value="dept">Ringkasan per Bagian</option>
              <option value="shift">Ringkasan per Shift</option>
            </select>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-600">
              Ukuran Teks Tabel Output
            </label>
            <select
              value={draftStyle.fontSize}
              onChange={(e) =>
                setDraftStyle((prev) => ({ ...prev, fontSize: e.target.value as OutputTableTextSize }))
              }
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              <option value="sm">Kecil / Padat</option>
              <option value="md">Normal (Default)</option>
              <option value="lg">Besar</option>
            </select>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-600">
              Alignment Nama Teknisi pada Cell
            </label>
            <div className="grid grid-cols-3 gap-1 rounded-lg border border-slate-300 bg-slate-50 p-1">
              {(
                [
                  ['left', 'Kiri', AlignLeft],
                  ['center', 'Tengah', AlignCenter],
                  ['right', 'Kanan', AlignRight],
                ] as const
              ).map(([val, lbl, Icon]) => (
                <button
                  key={val}
                  type="button"
                  onClick={() =>
                    setDraftStyle((prev) => ({ ...prev, techNameAlign: val as OutputTextAlign }))
                  }
                  className={`inline-flex items-center justify-center gap-1 rounded-md px-2 py-1.5 text-xs font-semibold transition-colors ${
                    draftStyle.techNameAlign === val
                      ? 'bg-blue-800 text-white shadow-xs'
                      : 'text-slate-600 hover:bg-white hover:text-slate-900'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" />
                  <span>{lbl}</span>
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 space-y-3">
          <div>
            <div className="text-xs font-bold text-slate-800">
              Pengaturan Periode pada Output Jadwal
            </div>
            <p className="text-[11px] text-slate-500">
              Sesuaikan ukuran font, posisi teks periode, ketebalan huruf, format kapitalisasi, dan komponen tanggal/jam yang ditampilkan.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600">Ukuran Font Periode</label>
              <select
                value={draftStyle.periodFontSize}
                onChange={(e) =>
                  setDraftStyle((prev) => ({
                    ...prev,
                    periodFontSize: e.target.value as OutputPeriodFontSize,
                  }))
                }
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs sm:text-sm"
              >
                <option value="sm">Kecil</option>
                <option value="md">Normal (Default)</option>
                <option value="lg">Besar</option>
                <option value="xl">Sangat Besar</option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600">Posisi Teks Periode</label>
              <select
                value={draftStyle.periodPosition}
                onChange={(e) =>
                  setDraftStyle((prev) => ({
                    ...prev,
                    periodPosition: e.target.value as OutputPeriodPosition,
                  }))
                }
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs sm:text-sm"
              >
                <option value="left">Kiri (Bawah Judul)</option>
                <option value="center">Tengah (Baris Penuh)</option>
                <option value="right">Kanan (Bawah Week #)</option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600">Ketebalan Font Periode</label>
              <select
                value={draftStyle.periodWeight}
                onChange={(e) =>
                  setDraftStyle((prev) => ({
                    ...prev,
                    periodWeight: e.target.value as OutputPeriodWeight,
                  }))
                }
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs sm:text-sm"
              >
                <option value="normal">Normal</option>
                <option value="semibold">Sedang (Semibold)</option>
                <option value="bold">Tebal (Bold)</option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600">Format Huruf Periode</label>
              <select
                value={draftStyle.periodTextCase}
                onChange={(e) =>
                  setDraftStyle((prev) => ({
                    ...prev,
                    periodTextCase: e.target.value as OutputTextCase,
                  }))
                }
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs sm:text-sm"
              >
                <option value="normal">Normal (Default)</option>
                <option value="capitalize">Capitalized (Awal Kata)</option>
                <option value="uppercase">KAPITAL (Huruf Besar)</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4 pt-1">
            <label className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 cursor-pointer hover:border-slate-300">
              <input
                type="checkbox"
                checked={draftStyle.periodIncludeTime}
                onChange={(e) =>
                  setDraftStyle((prev) => ({ ...prev, periodIncludeTime: e.target.checked }))
                }
                className="h-4 w-4 accent-blue-700 shrink-0"
              />
              <span>Tampilkan Jam (Mulai–Selesai)</span>
            </label>
            <label className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 cursor-pointer hover:border-slate-300">
              <input
                type="checkbox"
                checked={draftStyle.periodIncludeDayName}
                onChange={(e) =>
                  setDraftStyle((prev) => ({ ...prev, periodIncludeDayName: e.target.checked }))
                }
                className="h-4 w-4 accent-blue-700 shrink-0"
              />
              <span>Tampilkan Nama Hari</span>
            </label>
            <label className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 cursor-pointer hover:border-slate-300">
              <input
                type="checkbox"
                checked={draftStyle.periodIncludeCustomNote}
                onChange={(e) =>
                  setDraftStyle((prev) => ({ ...prev, periodIncludeCustomNote: e.target.checked }))
                }
                className="h-4 w-4 accent-blue-700 shrink-0"
              />
              <span>Tampilkan Catatan Periode</span>
            </label>
            <label className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 cursor-pointer hover:border-slate-300">
              <input
                type="checkbox"
                checked={draftStyle.periodShowBox}
                onChange={(e) =>
                  setDraftStyle((prev) => ({ ...prev, periodShowBox: e.target.checked }))
                }
                className="h-4 w-4 accent-blue-700 shrink-0"
              />
              <span>Tampilkan Kotak Latar</span>
            </label>
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 space-y-3">
          <div>
            <div className="text-xs font-bold text-slate-800">
              Format Teks Output (Normal / Capitalized — Pengaturan Independen)
            </div>
            <p className="text-[11px] text-slate-500">
              Atur huruf besar secara terpisah untuk header kolom, label baris (jam kerja/lokasi), dan isian sel teknisi.
            </p>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600">
                1. Kolom (Header Tabel &amp; Bagian)
              </label>
              <select
                value={draftStyle.textTransformCols}
                onChange={(e) =>
                  setDraftStyle((prev) => ({
                    ...prev,
                    textTransformCols: e.target.value as OutputTextCase,
                  }))
                }
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs sm:text-sm"
              >
                <option value="normal">Normal (Default)</option>
                <option value="capitalize">Capitalized (Awal Kata)</option>
                <option value="uppercase">CAPITALIZED (Huruf Besar Semua)</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600">
                2. Baris (Jam Kerja &amp; Pengelompokan)
              </label>
              <select
                value={draftStyle.textTransformRows}
                onChange={(e) =>
                  setDraftStyle((prev) => ({
                    ...prev,
                    textTransformRows: e.target.value as OutputTextCase,
                  }))
                }
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs sm:text-sm"
              >
                <option value="normal">Normal (Default)</option>
                <option value="capitalize">Capitalized (Awal Kata)</option>
                <option value="uppercase">CAPITALIZED (Huruf Besar Semua)</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600">
                3. Isian (Nama Teknisi &amp; Keterangan)
              </label>
              <select
                value={draftStyle.textTransformCells}
                onChange={(e) =>
                  setDraftStyle((prev) => ({
                    ...prev,
                    textTransformCells: e.target.value as OutputTextCase,
                  }))
                }
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs sm:text-sm"
              >
                <option value="normal">Normal (Default)</option>
                <option value="capitalize">Capitalized (Awal Kata)</option>
                <option value="uppercase">CAPITALIZED (Huruf Besar Semua)</option>
              </select>
            </div>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 pt-1">
          <button
            type="button"
            onClick={handleResetGeneralDefault}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset ke Default
          </button>

          <div className="flex flex-col sm:flex-row gap-2 w-full sm:w-auto">
            <button
              type="button"
              onClick={() => {
                setPreviewMode(defOut);
                setPreviewOpen(true);
              }}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 rounded-lg border border-blue-300 bg-blue-50 px-4 py-2 text-xs font-semibold text-blue-900 hover:bg-blue-100"
            >
              <Eye className="h-3.5 w-3.5" />
              Preview Output
            </button>
            <button
              type="button"
              onClick={handleSaveGeneral}
              className="w-full sm:w-auto inline-flex items-center justify-center rounded-lg bg-blue-800 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-900"
            >
              Simpan Pengaturan Umum
            </button>
          </div>
        </div>
      </div>

      {/* Security & AES-GCM Encryption */}
      <div className="rounded-xl border border-slate-200 bg-white p-3.5 sm:p-5 shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
          <div className="flex items-start gap-3">
            <div
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
                state.appLock.enabled ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700'
              }`}
            >
              {state.appLock.enabled ? <Shield className="h-5 w-5" /> : <ShieldAlert className="h-5 w-5" />}
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-bold text-slate-900">Keamanan Brankas &amp; Enkripsi Lokal</h2>
              <p className="text-xs text-slate-500">
                Melindungi data jadwal &amp; identitas teknisi di browser dengan enkripsi AES-GCM-256 &amp; PBKDF2-SHA256.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {state.appLock.enabled ? (
              <>
                <span className="inline-flex items-center gap-1.5 rounded-md bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700 border border-emerald-200">
                  <CheckCircle2 className="h-3.5 w-3.5" /> Terenkripsi Aktif
                </span>
                <button
                  type="button"
                  onClick={onLockNow}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <Lock className="h-3.5 w-3.5" /> Kunci Sekarang
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setDisablePinCheck('');
                    setDisableLockModal(true);
                  }}
                  className="rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-100"
                >
                  Nonaktifkan Kunci
                </button>
              </>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-md bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-800 border border-amber-200">
                Belum Terkunci
              </span>
            )}
          </div>
        </div>

        <form onSubmit={handleEnableOrUpdateLock} className="mt-4 space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600">
                {state.appLock.enabled ? 'Sandi Baru (Kosongkan jika tetap)' : 'Buat Sandi Admin (Min. 6 Karakter)'}
              </label>
              <input
                type="password"
                value={pinInput}
                onChange={(e) => setPinInput(e.target.value)}
                placeholder="Minimal 6 karakter..."
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600">Konfirmasi Sandi Admin</label>
              <input
                type="password"
                value={pinConfirm}
                onChange={(e) => setPinConfirm(e.target.value)}
                placeholder="Ulangi sandi..."
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600">Kunci Otomatis Idle (Menit)</label>
              <input
                type="number"
                min={1}
                max={120}
                value={idleMin}
                onChange={(e) => setIdleMin(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div className="flex items-end pb-1.5">
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={lockOnLeave}
                  onChange={(e) => setLockOnLeave(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 accent-blue-700"
                />
                Kunci otomatis saat tab ditinggalkan
              </label>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600">Pertanyaan Pemulihan</label>
              <input
                type="text"
                value={recQuestion}
                onChange={(e) => setRecQuestion(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600">
                {state.appLock.enabled ? 'Jawaban Pemulihan Baru (Opsional)' : 'Jawaban Pemulihan (Wajib)'}
              </label>
              <input
                type="text"
                value={recAnswer}
                onChange={(e) => setRecAnswer(e.target.value)}
                placeholder="Disimpan dalam bentuk hash + pembungkus kunci..."
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            {state.appLock.enabled ? (
              <button
                type="button"
                onClick={handleRegenerateRecoveryKey}
                className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800 hover:bg-amber-100"
              >
                <KeyRound className="h-3.5 w-3.5" /> Buat Kode Darurat Baru
              </button>
            ) : (
              <p className="text-xs text-slate-500">
                Setelah diaktifkan, Kode Darurat sekali-tampil akan dihasilkan untuk pemulihan darurat.
              </p>
            )}
            <button
              type="submit"
              disabled={lockBusy}
              className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
            >
              {lockBusy
                ? 'Menyimpan...'
                : state.appLock.enabled
                  ? 'Perbarui Keamanan & Sandi'
                  : 'Aktifkan Enkripsi & Kunci'}
            </button>
          </div>
        </form>
      </div>

      {/* Auto Backup & Local Directory */}
      <div className="rounded-xl border border-slate-200 bg-white p-3.5 sm:p-5 shadow-xs space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-slate-100 pb-4">
          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-700">
              <HardDrive className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-bold text-slate-900">Backup Otomatis &amp; Folder Lokal</h2>
              <p className="text-xs text-slate-500">
                Simpan snapshot lokal otomatis ke browser dan folder komputer agar aman saat penggunaan offline penuh.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void onRunBackupNow('Manual')}
            className="w-full sm:w-auto justify-center inline-flex items-center gap-1.5 rounded-lg bg-blue-800 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-900 shrink-0"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Backup Sekarang
          </button>
        </div>

        {/* Sub-section 1: Konfigurasi Auto-Backup */}
        <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 sm:p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600">
              1. Konfigurasi Auto-Backup &amp; Format File
            </h3>
            {state.backupConfig.lastBackupAt && (
              <span className="text-[11px] text-slate-500 font-mono-data">
                Backup terakhir: {new Date(state.backupConfig.lastBackupAt).toLocaleString('id-ID')}
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600">Interval Auto-Backup (Menit)</label>
              <input
                type="number"
                min={5}
                max={1440}
                value={bkInterval}
                onChange={(e) => setBkInterval(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm tabular-nums"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600">Maks. Snapshot Internal</label>
              <input
                type="number"
                min={2}
                max={25}
                value={bkMaxSnap}
                onChange={(e) => setBkMaxSnap(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm tabular-nums"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600">Prefix Nama File Backup</label>
              <input
                type="text"
                value={bkPrefix}
                onChange={(e) => setBkPrefix(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <label className="flex items-center gap-2.5 rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-xs font-medium text-slate-700 cursor-pointer hover:border-slate-300">
              <input
                type="checkbox"
                checked={bkEnabled}
                onChange={(e) => setBkEnabled(e.target.checked)}
                className="h-4 w-4 rounded accent-blue-700 shrink-0"
              />
              <span>Aktifkan Auto-Backup Berkala</span>
            </label>
            <label className="flex items-start gap-2.5 rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-xs font-medium text-slate-700 cursor-pointer hover:border-slate-300">
              <input
                type="checkbox"
                checked={bkEncrypt}
                onChange={(e) => setBkEncrypt(e.target.checked)}
                className="h-4 w-4 mt-0.5 rounded accent-blue-700 shrink-0"
              />
              <span>
                <span className="block">Enkripsi file backup ekspor (.enc.json)</span>
                {bkEncrypt && !state.appLock.enabled && (
                  <span className="block text-[11px] font-normal text-amber-700 mt-0.5">
                    Auto-backup ke folder membutuhkan Kunci Aplikasi (PIN) aktif agar tidak tersimpan plaintext.
                  </span>
                )}
              </span>
            </label>
            <label className="flex items-center gap-2.5 rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-xs font-medium text-slate-700 cursor-pointer hover:border-slate-300">
              <input
                type="checkbox"
                checked={bkOverwrite}
                onChange={(e) => setBkOverwrite(e.target.checked)}
                className="h-4 w-4 rounded accent-blue-700 shrink-0"
              />
              <span>Timpa 1 file backup utama di folder</span>
            </label>
            <label className="flex items-center gap-2.5 rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-xs font-medium text-slate-700 cursor-pointer hover:border-slate-300">
              <input
                type="checkbox"
                checked={bkAutoDl}
                onChange={(e) => setBkAutoDl(e.target.checked)}
                className="h-4 w-4 rounded accent-blue-700 shrink-0"
              />
              <span>Fallback unduh otomatis jika folder belum dipilih</span>
            </label>
          </div>

          {bkEncrypt && !state.appLock.enabled && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
              <strong>Catatan Enkripsi Backup:</strong> Kunci Aplikasi belum diaktifkan, sehingga auto-backup folder dan snapshot internal tersimpan sebagai JSON standar. Unduhan manual tetap menghasilkan file <span className="font-mono-data font-semibold">.enc.json</span> terenkripsi dengan kata sandi tersendiri.
            </div>
          )}

          <div className="flex justify-end pt-1">
            <button
              type="button"
              onClick={handleSaveBackupConfig}
              className="w-full sm:w-auto rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
            >
              Simpan Config Backup
            </button>
          </div>
        </div>

        {/* Sub-section 2: Koneksi Folder Lokal & Ekspor/Restore */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 sm:p-4 flex flex-col justify-between gap-3">
            <div className="space-y-1">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600">
                2. Folder Target Lokal
              </h3>
              <div className="text-xs text-slate-600">
                <span className="font-semibold text-slate-800">Status Folder:</span>{' '}
                {dirHandle ? (
                  <span className="font-mono-data font-bold text-emerald-700">{dirHandle.name} (Terhubung)</span>
                ) : (
                  <span className="text-slate-500">Belum terhubung (Browser Storage saja)</span>
                )}
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void onPickBackupDir()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
              >
                <FolderOpen className="h-3.5 w-3.5" /> Pilih Folder
              </button>
              {dirHandle && (
                <>
                  <button
                    type="button"
                    onClick={() => void onVerifyBackupDir()}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                  >
                    Izinkan Ulang
                  </button>
                  <button
                    type="button"
                    onClick={() => void onDisconnectBackupDir()}
                    className="rounded-lg border border-red-200 bg-white px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-50"
                  >
                    Putus Folder
                  </button>
                </>
              )}
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 sm:p-4 flex flex-col justify-between gap-3">
            <div className="space-y-1">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600">
                3. Ekspor Manual, Restore &amp; Reset
              </h3>
              <p className="text-[11px] text-slate-500">
                Unduh salinan data jadwal atau pulihkan dari file JSON cadangan Anda.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleDownloadBackupClick}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
              >
                <Download className="h-3.5 w-3.5" />
                {bkEncrypt ? 'Unduh Backup (.enc.json)' : 'Unduh Backup (.json)'}
              </button>

              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-blue-300 bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-800 hover:bg-blue-100">
                <Upload className="h-3.5 w-3.5" />
                Restore dari File
                <input
                  type="file"
                  accept=".json"
                  onChange={handleRestoreFileChange}
                  className="hidden"
                />
              </label>

              <button
                type="button"
                onClick={() => setResetConfirmOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-100 sm:ml-auto"
              >
                <RotateCcw className="h-3.5 w-3.5" /> Reset Data Awal
              </button>
            </div>
          </div>
        </div>

        {/* Snapshot History */}
        <div className="mt-5">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Snapshot Internal ({snapshots.length})
            </h3>
            <WeekNavigator
              week={snapNav.week}
              year={snapNav.year}
              onChange={setSnapNav}
              dashboardWeek={dashboardWeek}
              dashboardYear={dashboardYear}
              availableYears={[...new Set([...state.history.map((h) => h.year), dashboardYear])].sort((a, b) => a - b)}
              hasSavedSchedule={state.history.some((h) => h.weekNumber === snapNav.week && h.year === snapNav.year)}
              label="Cek Status Jadwal"
            />
          </div>
          {snapshots.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-200 py-5 text-center text-xs text-slate-400">
              Belum ada snapshot internal tersimpan.
            </div>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-slate-200">
              <table className="w-full min-w-[600px] lg:min-w-0 border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 text-left text-slate-600 border-b border-slate-200">
                    <th className="px-3 py-2 font-semibold">Waktu</th>
                    <th className="px-3 py-2 font-semibold">Tipe</th>
                    <th className="px-3 py-2 font-semibold">Ringkasan</th>
                    <th className="px-3 py-2 font-semibold">Status Folder</th>
                    <th className="px-3 py-2 font-semibold text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody>
                  {snapshots.map((snap) => (
                    <tr key={snap.id} className="border-b border-slate-100 last:border-none hover:bg-slate-50/70">
                      <td className="px-3 py-2 font-mono-data text-slate-700 whitespace-nowrap">
                        {new Date(snap.timestamp).toLocaleString('id-ID')}
                      </td>
                      <td className="px-3 py-2">
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 font-semibold text-slate-700">
                          {snap.type}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-slate-600">{snap.summary}</td>
                      <td className="px-3 py-2 text-slate-500">{snap.dirResult}</td>
                      <td className="px-3 py-2 text-right whitespace-nowrap space-x-1.5">
                        <button
                          type="button"
                          onClick={() => void handleRestoreSnapshot(snap)}
                          className="rounded border border-blue-200 bg-blue-50 px-2 py-1 text-[11px] font-semibold text-blue-800 hover:bg-blue-100"
                        >
                          Pulihkan
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteSnapshot(snap.id)}
                          className="rounded border border-red-200 bg-white px-2 py-1 text-[11px] font-semibold text-red-600 hover:bg-red-50"
                        >
                          <Trash2 className="inline h-3 w-3" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Application Usage & Activity Log */}
      {(() => {
        const allLogs = state.activityLogs || [];
        const q = logSearch.trim().toLowerCase();
        const filteredLogs = allLogs.filter((entry) => {
          if (logCatFilter !== 'all' && entry.category !== logCatFilter) return false;
          if (q) {
            const hay = `${entry.action} ${entry.detail} ${ACTIVITY_CATEGORY_LABELS[entry.category] || entry.category}`.toLowerCase();
            if (!hay.includes(q)) return false;
          }
          return true;
        });
        const totalPages = Math.max(1, Math.ceil(filteredLogs.length / logPageSize));
        const safePage = Math.min(logPage, totalPages);
        const pageSlice = filteredLogs.slice((safePage - 1) * logPageSize, safePage * logPageSize);

        return (
          <div className="rounded-xl border border-slate-200 bg-white p-3.5 sm:p-5 shadow-xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-slate-100 pb-4">
              <div className="flex items-start gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-700">
                  <ClipboardList className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="text-sm sm:text-base font-bold text-slate-900">
                    Log Histori Penggunaan &amp; Aktivitas Aplikasi
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Mencatat penambahan/perubahan data, pengelolaan jadwal, rotasi, penguncian/pembukaan aplikasi, backup, dan export (maks. 500 entri terbaru).
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={filteredLogs.length === 0}
                  onClick={async () => {
                    try {
                      await exportActivityLogsToExcel(filteredLogs);
                      onNotify('Log aktivitas berhasil diekspor ke Excel (.xlsx).', 'success');
                    } catch (err) {
                      const msg = err instanceof Error ? err.message : 'Gagal membuat file Excel.';
                      onNotify(`Gagal mengekspor log aktivitas: ${msg}`, 'error');
                    }
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-40 whitespace-nowrap"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5" />
                  Export Log (.xlsx)
                </button>
                <button
                  type="button"
                  disabled={allLogs.length === 0}
                  onClick={() => setClearLogsConfirmOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-100 disabled:opacity-40 whitespace-nowrap"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Bersihkan Log
                </button>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="flex flex-col sm:flex-row sm:items-center gap-2 flex-1">
                <select
                  value={logCatFilter}
                  onChange={(e) => {
                    setLogCatFilter(e.target.value as 'all' | ActivityLogCategory);
                    setLogPage(1);
                  }}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700"
                >
                  <option value="all">Semua Kategori ({allLogs.length})</option>
                  {(Object.entries(ACTIVITY_CATEGORY_LABELS) as [ActivityLogCategory, string][]).map(([k, lbl]) => (
                    <option key={k} value={k}>
                      {lbl}
                    </option>
                  ))}
                </select>
                <div className="relative flex-1 max-w-sm">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={logSearch}
                    onChange={(e) => {
                      setLogSearch(e.target.value);
                      setLogPage(1);
                    }}
                    placeholder="Cari aktivitas atau detail..."
                    className="w-full rounded-lg border border-slate-300 bg-white pl-8 pr-3 py-1.5 text-xs"
                  />
                </div>
              </div>
              <div className="text-[11px] font-medium text-slate-500 font-mono-data tabular-nums">
                Menampilkan {filteredLogs.length} dari {allLogs.length} entri
              </div>
            </div>

            {pageSlice.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-200 py-6 text-center text-xs text-slate-400">
                Belum ada catatan aktivitas yang sesuai dengan filter.
              </div>
            ) : (
              <div className="overflow-x-auto rounded-lg border border-slate-200">
                <table className="w-full min-w-[640px] lg:min-w-0 border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-900 text-white text-left">
                      <th className="border border-slate-700 px-3 py-2 font-semibold w-40">Waktu</th>
                      <th className="border border-slate-700 px-3 py-2 font-semibold w-32">Kategori</th>
                      <th className="border border-slate-700 px-3 py-2 font-semibold w-52">Aktivitas</th>
                      <th className="border border-slate-700 px-3 py-2 font-semibold">Keterangan / Detail</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pageSlice.map((entry) => (
                      <tr key={entry.id} className="border-b border-slate-100 last:border-none hover:bg-slate-50/80">
                        <td className="px-3 py-2 font-mono-data tabular-nums text-[11px] text-slate-600 whitespace-nowrap">
                          {new Date(entry.timestamp).toLocaleString('id-ID')}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap">
                          <span className="inline-block rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                            {ACTIVITY_CATEGORY_LABELS[entry.category] || entry.category}
                          </span>
                        </td>
                        <td className="px-3 py-2 font-semibold text-slate-900">{entry.action}</td>
                        <td className="px-3 py-2 text-slate-600">{entry.detail || '-'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <PaginationBar
              totalItems={filteredLogs.length}
              currentPage={safePage}
              pageSize={logPageSize}
              onPageChange={setLogPage}
              onPageSizeChange={(sz) => {
                setLogPageSize(sz);
                setLogPage(1);
              }}
            />
          </div>
        );
      })()}

      {/* One-time Emergency Recovery Key Modal */}
      <Modal
        open={Boolean(oneTimeRecoveryKey)}
        onClose={() => setOneTimeRecoveryKey(null)}
        title="Simpan Kode Darurat Pemulihan (Sekali Tampil)"
        size="sm"
      >
        <div className="space-y-4">
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
            Catat dan simpan kode ini di tempat aman yang terpisah. Aplikasi tidak menyimpan kode ini dalam teks biasa,
            sehingga kode tidak dapat dilihat lagi setelah jendela ini ditutup.
          </div>
          <div className="rounded-lg border border-slate-300 bg-slate-900 px-4 py-3 text-center font-mono-data text-lg font-bold tracking-wider text-emerald-400 select-all">
            {oneTimeRecoveryKey}
          </div>
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => setOneTimeRecoveryKey(null)}
              className="rounded-lg bg-blue-800 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-900"
            >
              Sudah Saya Catat
            </button>
          </div>
        </div>
      </Modal>

      {/* Disable Lock Confirmation Modal */}
      <Modal
        open={disableLockModal}
        onClose={() => setDisableLockModal(false)}
        title="Konfirmasi Nonaktifkan Kunci Enkripsi"
        size="sm"
      >
        <form onSubmit={handleConfirmDisableLock} className="space-y-4">
          <p className="text-xs text-slate-600">
            Masukkan sandi admin saat ini untuk mendekripsi penyimpanan lokal dan menonaktifkan layar kunci.
          </p>
          <input
            type="password"
            autoFocus
            value={disablePinCheck}
            onChange={(e) => setDisablePinCheck(e.target.value)}
            placeholder="Sandi admin saat ini..."
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setDisableLockModal(false)}
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-600"
            >
              Batal
            </button>
            <button
              type="submit"
              className="rounded-lg bg-red-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-red-700"
            >
              Nonaktifkan
            </button>
          </div>
        </form>
      </Modal>

      {/* Encrypted Backup Download Passphrase Modal */}
      <Modal
        open={encDownloadModal}
        onClose={() => setEncDownloadModal(false)}
        title="Buat Sandi File Backup Terenkripsi"
        size="sm"
      >
        <form onSubmit={handleConfirmEncryptedDownload} className="space-y-4">
          <p className="text-xs text-slate-600">
            File <span className="font-mono-data font-semibold">.enc.json</span> akan dienkripsi dengan kata sandi ini.
            Pastikan Anda mengingat sandi ini saat ingin melakukan restore di perangkat lain.
          </p>
          <input
            type="password"
            autoFocus
            value={encDownloadPass}
            onChange={(e) => setEncDownloadPass(e.target.value)}
            placeholder="Sandi backup (min. 6 karakter)..."
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setEncDownloadModal(false)}
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-600"
            >
              Batal
            </button>
            <button
              type="submit"
              className="rounded-lg bg-blue-800 px-4 py-1.5 text-xs font-semibold text-white hover:bg-blue-900"
            >
              Enkripsi &amp; Unduh
            </button>
          </div>
        </form>
      </Modal>

      {/* Decrypt Uploaded .enc.json Restore Modal */}
      <Modal
        open={Boolean(pendingEncryptedRestore)}
        onClose={() => setPendingEncryptedRestore(null)}
        title="Dekripsi File Backup (.enc.json)"
        size="sm"
      >
        <form onSubmit={handleDecryptAndRestore} className="space-y-4">
          <p className="text-xs text-slate-600">
            File backup ini terenkripsi. Masukkan kata sandi yang digunakan saat membuat file backup ini.
          </p>
          <input
            type="password"
            autoFocus
            value={restorePass}
            onChange={(e) => setRestorePass(e.target.value)}
            placeholder="Kata sandi dekripsi..."
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setPendingEncryptedRestore(null)}
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-600"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={restoreBusy}
              className="rounded-lg bg-blue-800 px-4 py-1.5 text-xs font-semibold text-white hover:bg-blue-900 disabled:opacity-50"
            >
              {restoreBusy ? 'Mendekripsi...' : 'Dekripsi & Pulihkan'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Output Style Preview Modal */}
      {(() => {
        const previewSchedule =
          (state.activeScheduleId && state.history.find((h) => h.id === state.activeScheduleId)) ||
          (state.history.length > 0
            ? [...state.history].sort((a, b) => b.year - a.year || b.weekNumber - a.weekNumber)[0]
            : null);
        const previewState: AppState = {
          ...state,
          defaultOutputMode: defOut,
          outputStyleConfig: draftStyle,
        };
        const sizeLabel =
          draftStyle.fontSize === 'sm' ? 'Kecil' : draftStyle.fontSize === 'lg' ? 'Besar' : 'Normal';
        const alignLabel =
          draftStyle.techNameAlign === 'center'
            ? 'Tengah'
            : draftStyle.techNameAlign === 'right'
              ? 'Kanan'
              : 'Kiri';
        const caseLabel = (c: OutputTextCase) =>
          c === 'uppercase' ? 'KAPITAL' : c === 'capitalize' ? 'Capitalized' : 'Normal';

        return (
          <Modal
            open={previewOpen}
            onClose={() => setPreviewOpen(false)}
            title="Preview Tampilan Output Jadwal (Sebelum Disimpan)"
            size="xl"
            footer={
              <>
                <button
                  type="button"
                  onClick={() => setPreviewOpen(false)}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                >
                  Tutup
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await handleSaveGeneral();
                    setPreviewOpen(false);
                  }}
                  className="rounded-lg bg-blue-800 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-900"
                >
                  Simpan Pengaturan Ini
                </button>
              </>
            }
          >
            <div className="space-y-3">
              <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
                <div className="text-[11px] text-slate-600">
                  <span className="font-bold text-slate-800">Pengaturan Preview:</span> Ukuran{' '}
                  <strong className="text-blue-900">{sizeLabel}</strong> · Align{' '}
                  <strong className="text-blue-900">{alignLabel}</strong> · Kolom{' '}
                  <strong className="text-blue-900">{caseLabel(draftStyle.textTransformCols)}</strong> · Baris{' '}
                  <strong className="text-blue-900">{caseLabel(draftStyle.textTransformRows)}</strong> · Isian{' '}
                  <strong className="text-blue-900">{caseLabel(draftStyle.textTransformCells)}</strong>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setPreviewCompact((c) => !c)}
                    className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-semibold transition-colors ${
                      previewCompact
                        ? 'border-blue-800 bg-blue-800 text-white'
                        : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    <span>{previewCompact ? 'Compact' : 'Standar'}</span>
                  </button>
                  <div className="inline-flex rounded-lg bg-slate-200/70 p-0.5">
                    {(['matrix', 'dept', 'shift'] as OutputMode[]).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setPreviewMode(m)}
                        className={`rounded-md px-2.5 py-1 text-[11px] font-semibold ${
                          previewMode === m ? 'bg-white text-blue-950 shadow-xs' : 'text-slate-600'
                        }`}
                      >
                        {m === 'matrix' ? 'Matriks' : m === 'dept' ? 'Per Bagian' : 'Per Jam Kerja'}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {previewSchedule ? (() => {
                const isFitContainer = draftStyle.tableFitMode === 'fit_container';
                const isNoteRight = previewSchedule.generalNotePosition === 'right';
                return (
                  <div className="rounded-lg border border-slate-200 bg-white p-2.5 sm:p-4 overflow-x-auto">
                    <OutputHeaderBanner
                      schedule={previewSchedule}
                      state={previewState}
                      fallbackWeek={previewSchedule.weekNumber}
                      fallbackYear={previewSchedule.year}
                      titleClassName="text-sm sm:text-base font-extrabold text-slate-900"
                      borderClassName="border-b-2 border-slate-800 pb-2.5 mb-3"
                    />
                    <div className={isFitContainer ? 'w-fit max-w-full mx-auto' : 'w-full'}>
                      {isNoteRight ? (
                        <div className="flex flex-col md:flex-row items-stretch justify-center gap-3">
                          <div className={isFitContainer ? 'min-w-0 max-w-full' : 'flex-1 min-w-0'}>
                            <OutputTable
                              schedule={previewSchedule}
                              state={previewState}
                              outputMode={previewMode}
                              isCompact={previewCompact}
                              styleConfigOverride={draftStyle}
                            />
                          </div>
                          <GeneralNoteBlock schedule={previewSchedule} position="right" />
                        </div>
                      ) : (
                        <OutputTable
                          schedule={previewSchedule}
                          state={previewState}
                          outputMode={previewMode}
                          isCompact={previewCompact}
                          styleConfigOverride={draftStyle}
                        />
                      )}

                      {previewSchedule.swaps.length > 0 && (
                        <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950">
                          <div className="font-bold mb-1">Keterangan Tukar Shift (⇄):</div>
                          <ul className="list-disc pl-5 space-y-0.5">
                            {previewSchedule.swaps.map((sw) => (
                              <li key={sw.id}>
                                <strong>
                                  {sw.participants
                                    .map((id) => `⇄ ${state.technicians.find((t) => t.uid === id)?.name || '-'}`)
                                    .join(' → ')}
                                </strong>
                                {sw.note ? ` — ${sw.note}` : ''}
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}

                      {!isNoteRight && <GeneralNoteBlock schedule={previewSchedule} position="bottom" />}
                    </div>
                  </div>
                );
              })() : (
                <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 p-6 text-center text-xs text-slate-500">
                  Belum ada jadwal tersimpan untuk ditampilkan pada preview. Buat atau simpan minimal 1 jadwal mingguan terlebih dahulu.
                </div>
              )}
            </div>
          </Modal>
        );
      })()}

      {/* Clear Activity Logs Confirmation */}
      <Modal
        open={clearLogsConfirmOpen}
        onClose={() => setClearLogsConfirmOpen(false)}
        title="Konfirmasi Bersihkan Log Aktivitas"
        size="sm"
      >
        <div className="space-y-4">
          <p className="text-xs text-slate-600 leading-relaxed">
            Seluruh catatan log aktivitas aplikasi yang tersimpan saat ini akan dihapus secara permanen. Jadwal dan data master Anda tetap aman.
          </p>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setClearLogsConfirmOpen(false)}
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-600"
            >
              Batal
            </button>
            <button
              type="button"
              onClick={() => void handleClearActivityLogs()}
              className="rounded-lg bg-red-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-red-700"
            >
              Ya, Bersihkan Log
            </button>
          </div>
        </div>
      </Modal>

      {/* Reset Factory Confirmation */}
      <Modal
        open={resetConfirmOpen}
        onClose={() => setResetConfirmOpen(false)}
        title="Konfirmasi Reset Data Awal"
        size="sm"
      >
        <div className="space-y-4">
          <p className="text-xs text-slate-600 leading-relaxed">
            Seluruh histori jadwal, penyesuaian teknisi, dan log pergeseran akan dikembalikan ke template standar pabrik
            (10 personel: 3 Gedung A, 4 Gedung B termasuk Filling Prioritas, 2 Gedung C, dan 1 Leader Fleksibel).
          </p>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setResetConfirmOpen(false)}
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-600"
            >
              Batal
            </button>
            <button
              type="button"
              onClick={() => void handleResetFactoryDefault()}
              className="rounded-lg bg-red-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-red-700"
            >
              Ya, Reset Data
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
