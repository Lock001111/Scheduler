import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FolderOpen,
  HardDrive,
  KeyRound,
  Lock,
  RefreshCw,
  RotateCcw,
  Shield,
  ShieldAlert,
  Trash2,
  Upload,
} from 'lucide-react';
import type { AppState, InternalBackupSnapshot, OutputMode, RotationDirection } from '../types/schedule';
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
import { createDefaultState, normalizeStateData } from '../utils/defaults';
import { formatDateID } from '../utils/dates';
import { getInternalBackups, saveInternalBackups } from '../utils/storage';
import { Modal } from './Modal';
import { WeekNavigator } from './WeekNavigator';

interface SettingsTabProps {
  state: AppState;
  dashboardWeek: number;
  dashboardYear: number;
  activeDek: CryptoKey | null;
  dirHandle: FileSystemDirectoryHandle | null;
  onSaveState: (next: AppState, nextDek?: CryptoKey | null) => Promise<void>;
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
  const [rotDir, setRotDir] = useState<RotationDirection>(state.rotationDirection);
  const [defOut, setDefOut] = useState<OutputMode>(state.defaultOutputMode);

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

  useEffect(() => {
    setRotDir(state.rotationDirection);
    setDefOut(state.defaultOutputMode);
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
    await onSaveState({
      ...state,
      rotationDirection: rotDir,
      defaultOutputMode: defOut,
    });
    onNotify('Pengaturan umum disimpan.', 'success');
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
    if (!state.appLock.enabled && !recAnswer.trim()) {
      onNotify('Isi jawaban pemulihan agar akses dapat dipulihkan jika lupa sandi.', 'error');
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

      await onSaveState({ ...state, appLock: nextLock }, dek);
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
      {
        ...state,
        appLock: {
          ...state.appLock,
          recoverySalt: recAuth.salt,
          recoveryVerifier: recAuth.verifier,
          wrappedDekByRecovery: wrapped,
        },
      },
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
    await onSaveState({ ...state, appLock: nextLock }, null);
    setDisablePinCheck('');
    setDisableLockModal(false);
    onNotify('Kunci aplikasi dinonaktifkan dan penyimpanan dibuka.', 'info');
  };

  const handleSaveBackupConfig = async () => {
    await onSaveState({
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
    });
    onNotify('Konfigurasi backup disimpan.', 'success');
  };

  const downloadJsonObject = (obj: unknown, filename: string) => {
    const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1500);
  };

  const handleDownloadBackupClick = () => {
    if (bkEncrypt) {
      setEncDownloadPass('');
      setEncDownloadModal(true);
      return;
    }
    const d = new Date().toISOString().slice(0, 10);
    downloadJsonObject(state, `${bkPrefix || 'JadwalTeknisi_Backup'}_${d}.json`);
    onNotify('File backup JSON standar berhasil diunduh.', 'success');
  };

  const handleConfirmEncryptedDownload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (encDownloadPass.length < 6) {
      onNotify('Kata sandi file backup minimal 6 karakter.', 'error');
      return;
    }
    const envelope = await encryptBackupPayload(state, encDownloadPass);
    const d = new Date().toISOString().slice(0, 10);
    downloadJsonObject(envelope, `${bkPrefix || 'JadwalTeknisi_Backup'}_${d}.enc.json`);
    setEncDownloadModal(false);
    setEncDownloadPass('');
    onNotify('File backup terenkripsi (.enc.json) berhasil diunduh.', 'success');
  };

  const applyRestoredPayload = async (rawPayload: unknown) => {
    const normalized = normalizeStateData(rawPayload);
    // Preserve current device lock configuration unless restored file had none
    const preservedLock = state.appLock.enabled ? state.appLock : normalized.appLock;
    await onSaveState({ ...normalized, appLock: preservedLock }, activeDek);
    onNotify('Data berhasil dipulihkan dari file backup.', 'success');
  };

  const handleRestoreFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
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
    await onSaveState({ ...normalized, appLock: state.appLock }, activeDek);
    onNotify(`Snapshot ${formatDateID(snap.timestamp.slice(0, 10))} berhasil dipulihkan.`, 'success');
  };

  const handleDeleteSnapshot = async (id: string) => {
    const nextList = snapshots.filter((s) => s.id !== id);
    await saveInternalBackups(nextList, activeDek, Boolean(state.appLock.enabled && activeDek));
    setSnapshots(nextList);
    onNotify('Snapshot internal dihapus.', 'info');
  };

  const handleResetFactoryDefault = async () => {
    const fresh = createDefaultState();
    await onSaveState({ ...fresh, appLock: state.appLock }, activeDek);
    setResetConfirmOpen(false);
    onNotify('Data dikembalikan ke konfigurasi standar (10 Teknisi, 3 Gedung + 1 Leader).', 'success');
  };

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* General Settings */}
      <div className="rounded-xl border border-slate-200 bg-white p-3.5 sm:p-5 shadow-xs">
        <div className="mb-4">
          <h2 className="text-sm sm:text-base font-bold text-slate-900">Pengaturan Umum Penjadwalan</h2>
          <p className="text-xs text-slate-500">Atur arah rotasi shift default dan tampilan tabel hasil jadwal.</p>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-600">Arah Rotasi Shift Mingguan</label>
            <select
              value={rotDir}
              onChange={(e) => setRotDir(e.target.value as RotationDirection)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              <option value="forward">Rotasi Maju (Shift 1 → 2 → 3 → 1)</option>
              <option value="backward">Rotasi Mundur (Shift 3 → 2 → 1 → 3)</option>
            </select>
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
        </div>

        <div className="mt-4 flex justify-end">
          <button
            type="button"
            onClick={handleSaveGeneral}
            className="rounded-lg bg-blue-800 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-900"
          >
            Simpan Pengaturan Umum
          </button>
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
      <div className="rounded-xl border border-slate-200 bg-white p-3.5 sm:p-5 shadow-xs">
        <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-start sm:justify-between gap-3 border-b border-slate-100 pb-4">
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
            className="w-full sm:w-auto justify-center inline-flex items-center gap-1.5 rounded-lg bg-blue-800 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-900"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Backup Sekarang
          </button>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <label className="flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2.5 text-xs font-semibold text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={bkEnabled}
              onChange={(e) => setBkEnabled(e.target.checked)}
              className="h-4 w-4 rounded accent-blue-700"
            />
            Aktifkan Auto-Backup Berkala
          </label>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-600">Interval (Menit)</label>
            <input
              type="number"
              min={5}
              max={1440}
              value={bkInterval}
              onChange={(e) => setBkInterval(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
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
              className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-600">Prefix Nama File</label>
            <input
              type="text"
              value={bkPrefix}
              onChange={(e) => setBkPrefix(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
            />
          </div>
        </div>

        <div className="mt-3 flex flex-wrap gap-4">
          <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={bkEncrypt}
              onChange={(e) => setBkEncrypt(e.target.checked)}
              className="h-4 w-4 rounded accent-blue-700"
            />
            Enkripsi file backup ekspor (.enc.json)
          </label>
          <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={bkOverwrite}
              onChange={(e) => setBkOverwrite(e.target.checked)}
              className="h-4 w-4 rounded accent-blue-700"
            />
            Timpa 1 file backup utama di folder
          </label>
          <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={bkAutoDl}
              onChange={(e) => setBkAutoDl(e.target.checked)}
              className="h-4 w-4 rounded accent-blue-700"
            />
            Fallback unduh otomatis jika folder belum dipilih
          </label>
        </div>

        {/* Folder Status */}
        <div className="mt-4 flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3 sm:px-3.5 py-2.5">
          <div className="text-xs text-slate-600 flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>
              <span className="font-semibold text-slate-800">Folder Target:</span>{' '}
              {dirHandle ? (
                <span className="font-mono-data font-semibold text-emerald-700">{dirHandle.name}</span>
              ) : (
                <span>Belum terhubung (Browser Storage saja)</span>
              )}
            </span>
            {state.backupConfig.lastBackupAt && (
              <span className="text-slate-400">
                Terakhir: {new Date(state.backupConfig.lastBackupAt).toLocaleString('id-ID')}
              </span>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void onPickBackupDir()}
              className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
            >
              <FolderOpen className="h-3.5 w-3.5" /> Pilih Folder
            </button>
            {dirHandle && (
              <>
                <button
                  type="button"
                  onClick={() => void onVerifyBackupDir()}
                  className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                >
                  Izinkan Ulang
                </button>
                <button
                  type="button"
                  onClick={() => void onDisconnectBackupDir()}
                  className="rounded-md border border-red-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50"
                >
                  Putus Folder
                </button>
              </>
            )}
            <button
              type="button"
              onClick={handleSaveBackupConfig}
              className="rounded-md bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
            >
              Simpan Config Backup
            </button>
          </div>
        </div>

        {/* Manual Export & Restore */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={handleDownloadBackupClick}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <Download className="h-3.5 w-3.5" />
              {bkEncrypt ? 'Unduh Backup Terenkripsi (.enc.json)' : 'Unduh Backup (.json)'}
            </button>

            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-blue-300 bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-800 hover:bg-blue-100">
              <Upload className="h-3.5 w-3.5" />
              Restore dari File (.json / .enc.json)
              <input
                type="file"
                accept=".json"
                onChange={handleRestoreFileChange}
                className="hidden"
              />
            </label>
          </div>

          <button
            type="button"
            onClick={() => setResetConfirmOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-100"
          >
            <RotateCcw className="h-3.5 w-3.5" /> Reset Data Awal (10 Teknisi)
          </button>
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
