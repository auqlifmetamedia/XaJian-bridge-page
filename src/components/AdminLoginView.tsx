import { useEffect, useState } from 'react';
import { ArrowLeft, Eye, EyeOff, KeyRound, Lock, ShieldCheck } from 'lucide-react';
import { safeFetchJson } from '../utils/api';
import { XaJianLogo } from './XaJianLogo';

interface AdminLoginViewProps {
  onAuthenticated: (token: string, adminEmail: string) => void;
  onBackToStorefront: () => void;
  sessionNotice?: string | null;
}

interface AuthStatusResponse {
  needsInitialSetup: boolean;
  envConfigured: boolean;
  authenticated: boolean;
  adminEmail: string | null;
}

export function AdminLoginView({
  onAuthenticated,
  onBackToStorefront,
  sessionNotice,
}: AdminLoginViewProps) {
  const [checkingStatus, setCheckingStatus] = useState(true);
  const [needsInitialSetup, setNeedsInitialSetup] = useState(false);

  const [email, setEmail] = useState('admin@xajian.id');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    safeFetchJson<AuthStatusResponse>('/api/admin/auth-status')
      .then(({ data }) => {
        if (!active) return;
        setNeedsInitialSetup(Boolean(data.needsInitialSetup));
      })
      .catch((err) => {
        if (!active) return;
        setError(
          err instanceof Error
            ? err.message
            : 'Tidak dapat memeriksa status autentikasi server.'
        );
      })
      .finally(() => {
        if (active) setCheckingStatus(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (needsInitialSetup) {
      if (password.length < 6) {
        setError('Kata sandi admin minimal 6 karakter.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Konfirmasi kata sandi tidak cocok.');
        return;
      }
    }

    setSubmitting(true);
    try {
      const endpoint = needsInitialSetup ? '/api/admin/setup' : '/api/admin/login';
      const { ok, status, data } = await safeFetchJson<{
        token?: string;
        adminEmail?: string;
        error?: string;
      }>(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim(), password }),
      });
      if (!ok || !data.token) {
        if (status === 409) {
          setNeedsInitialSetup(false);
        }
        throw new Error(data.error || 'Gagal masuk ke dasbor admin.');
      }
      onAuthenticated(data.token, data.adminEmail || email.trim());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Terjadi kendala saat autentikasi.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto max-w-md py-8 sm:py-14">
      <div className="rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 shadow-sm space-y-6">
        <div className="flex items-center justify-between gap-4">
          <XaJianLogo />
          <button
            type="button"
            onClick={onBackToStorefront}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-[#EE4D2D] transition-colors whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Halaman Depan</span>
          </button>
        </div>

        {checkingStatus ? (
          <div className="space-y-4 py-4">
            <div className="h-6 w-48 rounded bg-slate-200/70 animate-pulse" />
            <div className="h-10 rounded-lg bg-slate-200/70 animate-pulse" />
            <div className="h-10 rounded-lg bg-slate-200/70 animate-pulse" />
            <div className="h-11 rounded-xl bg-slate-200/70 animate-pulse" />
          </div>
        ) : (
          <>
            <div className="space-y-1.5 border-t border-slate-100 pt-5">
              <div className="flex items-center gap-2 text-xs font-bold text-[#EE4D2D]">
                {needsInitialSetup ? (
                  <>
                    <KeyRound className="h-4 w-4" />
                    <span>Pengaturan Awal Keamanan</span>
                  </>
                ) : (
                  <>
                    <ShieldCheck className="h-4 w-4" />
                    <span>Akses Pengelola Xa Jian</span>
                  </>
                )}
              </div>
              <h1 className="text-xl font-extrabold tracking-tight text-slate-900">
                {needsInitialSetup ? 'Buat Kata Sandi Admin' : 'Masuk Dasbor Admin'}
              </h1>
              <p className="text-xs leading-relaxed text-slate-600">
                {needsInitialSetup
                  ? 'Atur kata sandi pengelola untuk pertama kali guna melindungi data komisi, pelacakan cookie 7 hari, iklan, dan CRM.'
                  : 'Masukkan kredensial pengelola untuk membuka laporan komisi, performa iklan lintas platform, dan studio konten.'}
              </p>
            </div>

            {sessionNotice && !error && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
                {sessionNotice}
              </div>
            )}

            {error && (
              <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-800">
                {error}
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4 text-xs">
              <label className="block space-y-1.5">
                <span className="font-semibold text-slate-700">Email Admin</span>
                <input
                  type="email"
                  required
                  autoComplete="username"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#EE4D2D] focus:bg-white focus:outline-none"
                  placeholder="admin@xajian.id"
                />
              </label>

              <label className="block space-y-1.5">
                <span className="font-semibold text-slate-700">
                  {needsInitialSetup ? 'Kata Sandi Admin Baru (Min. 6 Karakter)' : 'Kata Sandi Admin'}
                </span>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={needsInitialSetup ? 6 : 1}
                    autoComplete={needsInitialSetup ? 'new-password' : 'current-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 pl-3.5 pr-11 py-2.5 text-sm text-slate-900 focus:border-[#EE4D2D] focus:bg-white focus:outline-none"
                    placeholder="Masukkan kata sandi"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-slate-400 hover:text-slate-700"
                    aria-label={showPassword ? 'Sembunyikan kata sandi' : 'Lihat kata sandi'}
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </label>

              {needsInitialSetup && (
                <label className="block space-y-1.5">
                  <span className="font-semibold text-slate-700">Konfirmasi Kata Sandi</span>
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={6}
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#EE4D2D] focus:bg-white focus:outline-none"
                    placeholder="Ulangi kata sandi"
                  />
                </label>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#EE4D2D] px-5 py-3 text-sm font-bold text-white hover:bg-[#D73E1F] disabled:opacity-60 transition-colors"
              >
                <Lock className="h-4 w-4" />
                <span>
                  {submitting
                    ? 'Memverifikasi...'
                    : needsInitialSetup
                    ? 'Simpan & Masuk Dasbor'
                    : 'Masuk ke Dasbor Admin'}
                </span>
              </button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
