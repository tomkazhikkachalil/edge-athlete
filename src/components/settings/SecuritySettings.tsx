'use client';

import { useState } from 'react';
import SectionInfo from '@/components/SectionInfo';
import { useAuth } from '@/lib/auth';
import { passwordProblem, PASSWORD_RULE } from '@/lib/auth/password-rule';
import { useToast } from '@/components/Toast';
import { supabase } from '@/lib/supabase';
import FaIcon from '@/components/FaIcon';
import { faSpinner } from '@/lib/icons/fa/spinner';

// Password change: verifies the CURRENT password first, then updates via
// POST /api/auth/change-password (Round I — server-side so the rotation
// revokes other sessions and a supervised athlete's change bells their
// guardians). A hijacked open session can't silently change the password
// without knowing it. After success we re-sign-in with the NEW password:
// the rotation killed every refresh token, including this session's.
export default function SecuritySettings() {
  const { user, profile } = useAuth();
  const { showError, showNotice } = useToast();
  const supervised = profile?.supervision_state === 'supervised';

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || !user?.email) return;

    // A managed athlete's login is a short password or a PIN (the server
    // stores it its own way); everyone else meets the full rule.
    const problem = supervised ? (newPassword.length < 6 && !/^\d{4,6}$/.test(newPassword) ? 'Use at least 6 characters, or a 4 to 6 digit PIN.' : null) : passwordProblem(newPassword);
    if (problem) {
      showError('Weak password', problem);
      return;
    }
    if (newPassword !== confirmPassword) {
      showError('Mismatch', 'New passwords do not match.');
      return;
    }
    if (newPassword === currentPassword) {
      showError('No change', 'New password must be different from your current one.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/auth/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showError('Update failed', data.error || 'Could not update your password.');
        return;
      }

      // The rotation revoked every session, including this one — mint a
      // fresh session with the new password so the user stays signed in.
      const { error: signInError } = await supabase.auth.signInWithPassword({
        email: user.email,
        password: newPassword,
      });
      if (signInError) {
        showError('Signed out', 'Your password changed — please log in again with the new one.');
        return;
      }

      showNotice('Password updated', 'Your other devices were signed out.');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
    } catch (err) {
      console.error('Password change failed:', err);
      showError('Update failed', 'Could not update your password. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const inputClass =
    'w-full px-3 py-2 min-h-[44px] border border-border-strong rounded-md text-sm text-primary focus:outline-none focus:ring-2 focus:ring-violet-500';

  return (
    <div>
      {supervised ? (
        <SectionInfo heading="Change password" className="mb-1">
          <p>
            Your guardian is notified when you change your password. If you sign
            in with a PIN, ask your guardian to change it for you.
          </p>
        </SectionInfo>
      ) : (
        <h2 className="text-lg font-semibold text-primary mb-1">Change password</h2>
      )}
      <p className="text-sm text-muted mb-6">
        Forgot your current password? Log out and use{' '}
        <span className="font-medium">Forgot password</span> on the login screen instead.
      </p>

      <form onSubmit={handleSubmit} className="max-w-md space-y-4">
        <div>
          <label htmlFor="current-password" className="block text-sm font-medium text-secondary mb-1">
            Current password
          </label>
          <input
            id="current-password"
            type="password"
            value={currentPassword}
            onChange={e => setCurrentPassword(e.target.value)}
            className={inputClass}
            autoComplete="current-password"
            required
          />
        </div>
        <div>
          <label htmlFor="new-password" className="block text-sm font-medium text-secondary mb-1">
            New password
          </label>
          <input
            id="new-password"
            type="password"
            value={newPassword}
            onChange={e => setNewPassword(e.target.value)}
            className={inputClass}
            autoComplete="new-password"
            aria-describedby="password-rule"
            minLength={supervised ? 4 : 8}
            required
          />
          <p id="password-rule" className="mt-1 text-xs text-muted" data-password-rule="">
            {supervised ? 'At least 6 characters, or a 4 to 6 digit PIN.' : PASSWORD_RULE}
          </p>
        </div>
        <div>
          <label htmlFor="confirm-new-password" className="block text-sm font-medium text-secondary mb-1">
            Confirm new password
          </label>
          <input
            id="confirm-new-password"
            type="password"
            value={confirmPassword}
            onChange={e => setConfirmPassword(e.target.value)}
            className={inputClass}
            autoComplete="new-password"
            minLength={supervised ? 4 : 8}
            required
          />
        </div>
        <button
          type="submit"
          disabled={submitting}
          className="bg-brand text-white py-2.5 px-6 rounded-md hover:bg-brand-hover transition font-medium min-h-[44px] disabled:opacity-50"
        >
          {submitting ? (
            <><FaIcon icon={faSpinner} spin className="mr-2" />Updating…</>
          ) : (
            'Update password'
          )}
        </button>
      </form>
    </div>
  );
}
