import React, { useState } from 'react';
import { Check, KeyRound, Lock, X } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { PasswordInput } from './PasswordInput';

interface ChangePasswordModalProps {
  open: boolean;
  forced?: boolean;
  username?: string;
  onClose?: () => void;
  onSuccess?: () => void;
}

export const ChangePasswordModal: React.FC<ChangePasswordModalProps> = ({
  open,
  forced = false,
  username,
  onClose,
  onSuccess,
}) => {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);

  if (!open) return null;

  const rules = [
    { label: 'Minimal 8 karakter', ok: newPassword.length >= 8 },
    { label: 'Minimal 1 huruf besar (A-Z)', ok: /[A-Z]/.test(newPassword) },
    { label: 'Minimal 1 huruf kecil (a-z)', ok: /[a-z]/.test(newPassword) },
    { label: 'Minimal 1 angka (0-9)', ok: /[0-9]/.test(newPassword) },
    { label: 'Minimal 1 karakter khusus (!@#$...)', ok: /[^A-Za-z0-9]/.test(newPassword) },
  ];
  const allRulesOk = rules.every((r) => r.ok);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setMessage('');
    if (!allRulesOk) {
      setError('Password baru belum memenuhi seluruh syarat kompleksitas.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('Konfirmasi password baru tidak cocok.');
      return;
    }
    setSubmitting(true);
    try {
      await apiFetch('/api/users/change-password', {
        method: 'POST',
        body: JSON.stringify({
          current_password: currentPassword,
          new_password: newPassword,
          confirm_password: confirmPassword,
        }),
      });
      setMessage('Password berhasil diperbarui.');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      onSuccess?.();
      if (!forced && onClose) {
        setTimeout(() => {
          setMessage('');
          onClose();
        }, 700);
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-gray-900/50 flex items-center justify-center p-4">
      <div className="tremor-card max-w-md w-full p-6 space-y-4">
        <div className="flex items-center justify-between border-b border-gray-200 dark:border-slate-800 pb-3">
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-blue-600" />
            <h2 className="text-base font-semibold text-gray-900 dark:text-slate-50">
              {forced ? 'Wajib Ganti Password' : 'Profil & Ganti Password'}
            </h2>
          </div>
          {!forced && onClose && (
            <button
              type="button"
              onClick={onClose}
              className="text-gray-400 hover:text-gray-700 dark:hover:text-slate-200"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {forced && (
          <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 text-xs text-amber-900 dark:text-amber-300">
            Akun <strong>{username}</strong> menggunakan password sementara. Ganti password sebelum
            melanjutkan.
          </div>
        )}

        {error && (
          <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 text-xs text-rose-700 dark:text-rose-300">
            {error}
          </div>
        )}
        {message && (
          <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 text-xs text-emerald-700 dark:text-emerald-300">
            {message}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3 text-xs">
          <div>
            <label className="block font-medium text-gray-700 dark:text-slate-300 mb-1">
              Password Saat Ini
            </label>
            <PasswordInput
              required
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              placeholder="••••••••"
            />
          </div>

          <div>
            <label className="block font-medium text-gray-700 dark:text-slate-300 mb-1">
              Password Baru
            </label>
            <PasswordInput
              required
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="Min. 8 karakter"
            />
          </div>

          <div className="p-2.5 rounded-lg bg-gray-50 dark:bg-slate-950 border border-gray-200 dark:border-slate-800 space-y-1">
            {rules.map((r) => (
              <div
                key={r.label}
                className={`flex items-center gap-1.5 text-[11px] ${
                  r.ok
                    ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                    : 'text-gray-500 dark:text-slate-400'
                }`}
              >
                <Check className={`w-3.5 h-3.5 ${r.ok ? 'opacity-100' : 'opacity-30'}`} />
                <span>{r.label}</span>
              </div>
            ))}
          </div>

          <div>
            <label className="block font-medium text-gray-700 dark:text-slate-300 mb-1">
              Konfirmasi Password Baru
            </label>
            <PasswordInput
              required
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Ulangi password baru"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            {!forced && onClose && (
              <button type="button" onClick={onClose} className="tremor-btn-secondary">
                Batal
              </button>
            )}
            <button type="submit" disabled={submitting} className="tremor-btn-primary">
              <Lock className="w-3.5 h-3.5" />
              {submitting ? 'Menyimpan...' : 'Simpan Password'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
