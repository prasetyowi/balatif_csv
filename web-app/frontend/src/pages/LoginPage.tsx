import React, { useState } from 'react';
import { Lock, Moon, ShieldCheck, Sun, UserCheck } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';

const DEMO_ACCOUNTS = [
  { username: 'budi.qc', label: 'Operator QC' },
  { username: 'siti.lab', label: 'Analis Lab' },
  { username: 'andi.prod', label: 'Operator Produksi' },
  { username: 'hendro.spv', label: 'Supervisor (Lv.1)' },
  { username: 'ratna.mgr', label: 'Plant Manager (Lv.2)' },
  { username: 'agus.it', label: 'IT Admin' },
];

export const LoginPage: React.FC = () => {
  const { login } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      await login(username.trim(), password);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-4 transition-colors duration-150">
      <div className="w-full max-w-md tremor-card overflow-hidden">
        <div className="px-6 pt-6 pb-4 border-b border-gray-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-blue-600 flex items-center justify-center text-white">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-lg font-semibold tracking-tight text-gray-900 dark:text-slate-50">
                Balatif CSV
              </h1>
              <p className="text-xs text-gray-500 dark:text-slate-400">
                PT Balatif Malang — Traceability & Audit BPOM
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={toggleTheme}
            aria-label="Ubah tema tampilan"
            title={theme === 'dark' ? 'Beralih ke Mode Terang' : 'Beralih ke Mode Gelap'}
            className="p-2 rounded-lg border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-gray-600 dark:text-slate-300 hover:bg-gray-50 dark:hover:bg-slate-800 transition-colors duration-150"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2">
            <UserCheck className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <span>
              <strong>Akun Personal (ALCOA+):</strong> Gunakan identitas pribadi. Akun generik{' '}
              <code>Administrator</code> tidak diizinkan.
            </span>
          </div>

          {error && (
            <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs font-medium text-rose-700">
              {error}
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-gray-700 mb-1">Username</label>
            <input
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="budi.qc"
              required
              className="tremor-input"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-gray-700 mb-1">Kata Sandi</label>
            <div className="relative">
              <Lock className="w-4 h-4 text-gray-400 absolute left-3 top-2.5" />
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                required
                className="tremor-input pl-9"
              />
            </div>
          </div>

          <button type="submit" disabled={submitting} className="tremor-btn-primary w-full py-2.5">
            {submitting ? 'Memverifikasi...' : 'Masuk'}
          </button>

          <div className="pt-4 border-t border-gray-200">
            <div className="text-xs font-medium text-gray-500 mb-2">
              Akun Uji (Sandi: Balatif#2026)
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {DEMO_ACCOUNTS.map((acc) => (
                <button
                  key={acc.username}
                  type="button"
                  onClick={() => {
                    setUsername(acc.username);
                    setPassword('Balatif#2026');
                  }}
                  className="text-left px-2.5 py-1.5 rounded-lg border border-gray-200 hover:border-blue-600 hover:bg-blue-50/50 text-xs text-gray-700 transition-colors"
                >
                  <div className="font-medium text-gray-900 truncate">{acc.username}</div>
                  <div className="text-[11px] text-gray-500 truncate">{acc.label}</div>
                </button>
              ))}
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
