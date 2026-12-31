import React, { useEffect, useState } from 'react';
import { KeyRound, Lock, ShieldCheck } from 'lucide-react';
import type { AppLockConfig } from '../types/schedule';

const LOCK_THROTTLE_KEY = 'shift_teknisi_lock_throttle_v1';

interface LockThrottleState {
  fails: number;
  until: number;
}

function readLockThrottle(): LockThrottleState {
  try {
    const raw = sessionStorage.getItem(LOCK_THROTTLE_KEY);
    if (!raw) return { fails: 0, until: 0 };
    const parsed = JSON.parse(raw) as Partial<LockThrottleState>;
    return {
      fails: typeof parsed.fails === 'number' && Number.isFinite(parsed.fails) ? parsed.fails : 0,
      until: typeof parsed.until === 'number' && Number.isFinite(parsed.until) ? parsed.until : 0,
    };
  } catch {
    return { fails: 0, until: 0 };
  }
}

function writeLockThrottle(next: LockThrottleState): void {
  try {
    sessionStorage.setItem(LOCK_THROTTLE_KEY, JSON.stringify(next));
  } catch {
    // ignore sessionStorage errors
  }
}

function clearLockThrottle(): void {
  try {
    sessionStorage.removeItem(LOCK_THROTTLE_KEY);
  } catch {
    // ignore
  }
}

function getCooldownSecondsForFails(fails: number): number {
  if (fails < 3) return 0;
  if (fails === 3) return 5;
  if (fails === 4) return 15;
  if (fails === 5) return 30;
  return 60;
}

interface AppLockScreenProps {
  lockMeta: AppLockConfig | null;
  reasonMessage?: string;
  onUnlockWithPin: (pin: string) => Promise<boolean>;
  onRecoverWithAnswerOrKey: (answerOrKey: string, newPin: string) => Promise<boolean>;
}

export const AppLockScreen: React.FC<AppLockScreenProps> = ({
  lockMeta,
  reasonMessage,
  onUnlockWithPin,
  onRecoverWithAnswerOrKey,
}) => {
  const [mode, setMode] = useState<'login' | 'recover'>('login');
  const [pin, setPin] = useState('');
  const [recoveryInput, setRecoveryInput] = useState('');
  const [newPin, setNewPin] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [throttle, setThrottle] = useState<LockThrottleState>(() => readLockThrottle());
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const cooldownSec = Math.max(0, Math.ceil((throttle.until - nowMs) / 1000));

  useEffect(() => {
    if (throttle.until <= Date.now()) return;
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 500);
    return () => window.clearInterval(timer);
  }, [throttle.until]);

  const recordFailedAttempt = (): number => {
    const nextFails = throttle.fails + 1;
    const waitSec = getCooldownSecondsForFails(nextFails);
    const nextState: LockThrottleState = {
      fails: nextFails,
      until: waitSec > 0 ? Date.now() + waitSec * 1000 : 0,
    };
    writeLockThrottle(nextState);
    setThrottle(nextState);
    setNowMs(Date.now());
    return waitSec;
  };

  const resetThrottle = () => {
    clearLockThrottle();
    setThrottle({ fails: 0, until: 0 });
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (cooldownSec > 0) {
      setError(`Terlalu banyak percobaan gagal. Coba lagi dalam ${cooldownSec} detik.`);
      return;
    }
    if (!pin) {
      setError('Masukkan sandi admin.');
      return;
    }
    setBusy(true);
    setError('');
    const ok = await onUnlockWithPin(pin);
    setBusy(false);
    if (ok) {
      resetThrottle();
    } else {
      const waitSec = recordFailedAttempt();
      setError(
        waitSec > 0
          ? `Sandi salah. Tunggu ${waitSec} detik sebelum mencoba kembali.`
          : 'Sandi salah atau tidak cocok dengan kunci enkripsi.'
      );
    }
  };

  const handleRecover = async (e: React.FormEvent) => {
    e.preventDefault();
    if (cooldownSec > 0) {
      setError(`Terlalu banyak percobaan gagal. Coba lagi dalam ${cooldownSec} detik.`);
      return;
    }
    if (!recoveryInput.trim()) {
      setError('Masukkan jawaban keamanan atau kode darurat.');
      return;
    }
    if (newPin.length < 6) {
      setError('Sandi baru minimal 6 karakter agar enkripsi kuat.');
      return;
    }
    setBusy(true);
    setError('');
    const ok = await onRecoverWithAnswerOrKey(recoveryInput.trim(), newPin);
    setBusy(false);
    if (ok) {
      resetThrottle();
    } else {
      const waitSec = recordFailedAttempt();
      setError(
        waitSec > 0
          ? `Jawaban keamanan atau kode darurat tidak valid. Tunggu ${waitSec} detik sebelum mencoba kembali.`
          : 'Jawaban keamanan atau kode darurat tidak valid.'
      );
    }
  };

  return (
    <div className="min-h-screen bg-slate-100 flex items-center justify-center p-3 sm:p-4">
      <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-4 sm:p-6 shadow-sm">
        <div className="flex items-center gap-3 pb-4 border-b border-slate-200">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-blue-900 text-white">
            <Lock className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-lg font-bold text-slate-900">Brankas Jadwal Terkunci</h1>
            <p className="text-xs text-slate-500">Data jadwal &amp; teknisi terenkripsi AES-GCM-256</p>
          </div>
        </div>

        {reasonMessage && (
          <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
            {reasonMessage}
          </div>
        )}

        {error && (
          <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
            {error}
          </div>
        )}

        {mode === 'login' ? (
          <form onSubmit={handleLogin} className="mt-4 space-y-4">
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1.5">Sandi / PIN Admin</label>
              <input
                type="password"
                autoFocus
                value={pin}
                onChange={(e) => setPin(e.target.value)}
                placeholder="Masukkan sandi untuk mendekripsi data..."
                className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  setMode('recover');
                  setError('');
                }}
                className="text-xs font-semibold text-blue-700 hover:text-blue-900"
              >
                Lupa sandi? Pulihkan akses
              </button>
              <button
                type="submit"
                disabled={busy || cooldownSec > 0}
                className="inline-flex items-center justify-center gap-2 rounded-lg bg-blue-800 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-900 disabled:opacity-50 w-full sm:w-auto"
              >
                <ShieldCheck className="h-4 w-4" />
                {busy
                  ? 'Membuka...'
                  : cooldownSec > 0
                    ? `Tunggu (${cooldownSec}d)`
                    : 'Buka & Dekripsi'}
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={handleRecover} className="mt-4 space-y-3.5">
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Pertanyaan Keamanan</label>
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-800">
                {lockMeta?.recoveryQuestion || 'Gunakan Kode Darurat (REC-...)'}
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">
                Jawaban Pemulihan atau Kode Darurat
              </label>
              <input
                type="text"
                value={recoveryInput}
                onChange={(e) => setRecoveryInput(e.target.value)}
                placeholder="Jawaban atau REC-XXXX-XXXX-XXXX"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Sandi Baru (Min. 6 Karakter)</label>
              <input
                type="password"
                value={newPin}
                onChange={(e) => setNewPin(e.target.value)}
                placeholder="Buat sandi baru..."
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError('');
                }}
                className="text-xs font-semibold text-slate-600 hover:text-slate-900"
              >
                ← Kembali
              </button>
              <button
                type="submit"
                disabled={busy || cooldownSec > 0}
                className="inline-flex items-center justify-center gap-2 rounded-lg bg-amber-600 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-700 disabled:opacity-50 w-full sm:w-auto"
              >
                <KeyRound className="h-4 w-4" />
                {busy
                  ? 'Memulihkan...'
                  : cooldownSec > 0
                    ? `Tunggu (${cooldownSec}d)`
                    : 'Pulihkan & Setel Ulang'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
