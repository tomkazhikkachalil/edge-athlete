'use client';

import { useState, useEffect } from 'react';
import SectionInfo, { InfoButton, InfoPanel, useInfoDisclosure } from '@/components/SectionInfo';
import { useToast } from '@/components/Toast';
import Toggle from '@/components/settings/Toggle';
import PhoneNotificationsSection from '@/components/push/PhoneNotificationsSection';
import QuietHoursSection, { type QuietValues } from '@/components/settings/QuietHoursSection';
import { quietPrefsFrom } from '@/lib/push/quiet-hours';
import FaIcon from '@/components/FaIcon';
import { faUserShield } from '@/lib/icons/fa/user-shield';

// In-app notification type preferences. Enforced at creation time inside
// create_notification's preference gate — turning one off means the row is
// never created, so it reaches neither the bell nor a phone. Delivery has two
// channels on top: phone notifications (248 — per DEVICE, the section below
// owns it) and email.
interface Preferences {
  follow_requests_enabled: boolean;
  follow_accepted_enabled: boolean;
  new_followers_enabled: boolean;
  likes_enabled: boolean;
  comments_enabled: boolean;
  mentions_enabled: boolean;
  tags_enabled: boolean;
  achievements_enabled: boolean;
  challenges_enabled: boolean;
  system_announcements_enabled: boolean;
  club_updates_enabled: boolean;
  email_enabled: boolean;
  urgent_email_enabled: boolean;
  // Quiet hours (348). Absent from a row read before the migration: the defaults then.
  quiet_hours_enabled?: boolean | null;
  quiet_start_min?: number | null;
  quiet_end_min?: number | null;
}

type PrefKey = Exclude<keyof Preferences, 'quiet_hours_enabled' | 'quiet_start_min' | 'quiet_end_min'>;

function quietPrefsRow(prefs: Preferences): QuietValues {
  const q = quietPrefsFrom(prefs);
  return { quiet_hours_enabled: q.enabled, quiet_start_min: q.startMin, quiet_end_min: q.endMin };
}

const GROUPS: Array<{ title: string; items: Array<{ key: PrefKey; label: string; description: string }> }> = [
  {
    title: 'Fans & follows',
    items: [
      { key: 'follow_requests_enabled', label: 'Fan requests', description: 'Someone wants to become your fan' },
      { key: 'follow_accepted_enabled', label: 'Request accepted', description: 'A private athlete accepted your fan request' },
      { key: 'new_followers_enabled', label: 'New fans', description: 'Someone became your fan' },
    ],
  },
  {
    title: 'Activity on your posts',
    items: [
      { key: 'likes_enabled', label: 'Likes', description: 'Someone liked your post or comment' },
      { key: 'comments_enabled', label: 'Comments', description: 'Someone commented on your post' },
      { key: 'mentions_enabled', label: 'Mentions', description: 'Someone mentioned you' },
      { key: 'tags_enabled', label: 'Tags', description: 'Someone tagged you in a post' },
    ],
  },
  {
    title: 'Platform',
    items: [
      { key: 'achievements_enabled', label: 'Achievements', description: 'Milestones and badges you earn' },
      { key: 'challenges_enabled', label: 'Friend challenges', description: 'Friends can challenge you — off means nobody can send you one' },
      { key: 'system_announcements_enabled', label: 'Announcements', description: 'Updates from Edge Athlete' },
      { key: 'club_updates_enabled', label: 'Club updates', description: 'News from clubs you belong to' },
    ],
  },
];

export default function NotificationSettings() {
  const { showError } = useToast();
  const [prefs, setPrefs] = useState<Preferences | null>(null);
  const [lockedFields, setLockedFields] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [savingKey, setSavingKey] = useState<PrefKey | null>(null);
  const [urgentRef, urgent] = useInfoDisclosure('Urgent safety emails');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const response = await fetch('/api/notifications/preferences');
        if (cancelled) return;
        if (response.ok) {
          const data = await response.json();
          if (!cancelled) {
            setPrefs(data.preferences);
            setLockedFields(Array.isArray(data.lockedFields) ? data.lockedFields : []);
          }
        } else {
          showError('Error', 'Could not load notification preferences.');
        }
      } catch (e) {
        console.error('Failed to load notification preferences:', e);
        if (!cancelled) showError('Error', 'Could not load notification preferences.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const toggle = async (key: PrefKey) => {
    if (!prefs || savingKey) return;
    const nextValue = !prefs[key];

    // Optimistic
    setPrefs({ ...prefs, [key]: nextValue });
    setSavingKey(key);
    try {
      const response = await fetch('/api/notifications/preferences', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ [key]: nextValue }),
      });
      if (!response.ok) {
        setPrefs({ ...prefs, [key]: !nextValue });
        showError('Save failed', 'Your preference was not saved. Please try again.');
      }
    } catch (e) {
      console.error('Failed to save preference:', e);
      setPrefs({ ...prefs, [key]: !nextValue });
      showError('Save failed', 'Your preference was not saved. Please try again.');
    } finally {
      setSavingKey(null);
    }
  };

  if (loading) {
    return (
      <div className="text-center py-12">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-brand mx-auto"></div>
        <p className="mt-3 text-sm text-tertiary">Loading preferences…</p>
      </div>
    );
  }

  if (!prefs) {
    return (
      <div className="text-center py-12 text-sm text-tertiary">
        Could not load your preferences. Refresh the page to try again.
      </div>
    );
  }

  return (
    <div>
      <SectionInfo heading="Notification preferences" className="mb-6">
        <p>
          Turn off any notification type you don&apos;t want. Changes apply to new notifications
          immediately.
        </p>
      </SectionInfo>

      {/* Phone notifications (248) — this device, the icon's number */}
      <PhoneNotificationsSection />

      {/* Quiet hours (348) — when the social ones may buzz a phone */}
      <QuietHoursSection
        values={quietPrefsRow(prefs)}
        onSaved={next => setPrefs(current => (current ? { ...current, ...next } : current))}
      />

      {/* Email delivery — a separate channel from the in-app toggles below */}
      <div className="mb-8">
        <h3 className="text-sm font-semibold text-secondary uppercase tracking-wide mb-3">
          Email
        </h3>
        <div className="divide-y divide-border-subtle border border-border rounded-lg">
          <div className="flex items-center justify-between gap-4 p-4">
            <div className="min-w-0">
              <p className="text-sm font-medium text-primary">Daily email digest</p>
              <p className="text-xs text-muted">
                {lockedFields.includes('email_enabled')
                  ? 'Your guardian receives a daily summary of your activity.'
                  : 'Once a day, get an email summary of your new notifications. Off by default.'}
              </p>
              {lockedFields.includes('email_enabled') && (
                <p className="mt-1.5 flex items-center gap-1.5 text-xs text-muted">
                  <FaIcon icon={faUserShield} />
                  <span>Managed by your guardian</span>
                </p>
              )}
            </div>
            {!lockedFields.includes('email_enabled') && (
              <Toggle
                on={prefs.email_enabled}
                disabled={savingKey === 'email_enabled'}
                onChange={() => toggle('email_enabled')}
                label="Daily email digest"
              />
            )}
          </div>
          {/* Urgent tier (135) — independent of the digest opt-in: safety
              alerts within ~10 minutes. ON by default, never locked
              (children are never urgent recipients). */}
          <div className="flex items-center justify-between gap-4 p-4">
            <div ref={urgentRef} className="min-w-0">
              <div className="flex items-center gap-1">
                <p className="text-sm font-medium text-primary">Urgent safety emails</p>
                <InfoButton d={urgent} dense />
              </div>
              <InfoPanel d={urgent}>
                Safety alerts and consent decisions about athletes you manage,
                within minutes instead of the nightly summary. Recommended on.
              </InfoPanel>
            </div>
            <Toggle
              on={prefs.urgent_email_enabled}
              disabled={savingKey === 'urgent_email_enabled'}
              onChange={() => toggle('urgent_email_enabled')}
              label="Urgent safety emails"
            />
          </div>
        </div>
      </div>

      <div className="space-y-8">
        {GROUPS.map(group => (
          <div key={group.title}>
            <h3 className="text-sm font-semibold text-secondary uppercase tracking-wide mb-3">
              {group.title}
            </h3>
            <div className="divide-y divide-border-subtle border border-border rounded-lg">
              {group.items.map(item => (
                <div key={item.key} className="flex items-center justify-between gap-4 p-4">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-primary">{item.label}</p>
                    <p className="text-xs text-muted">{item.description}</p>
                  </div>
                  <Toggle
                    on={prefs[item.key]}
                    disabled={savingKey === item.key}
                    onChange={() => toggle(item.key)}
                    label={`${item.label} notifications`}
                  />
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
