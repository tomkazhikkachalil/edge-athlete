// Family console: what ends when an athlete takes over their own account
// (SPEC 2.8: "Controls, quiet hours and share cards are removed; Lock now no
// longer applies"). Called by executeTransfer (src/lib/transfers.ts) next to
// the co-chat close. Server only.
//
// NOT behind the redesign switch: rows written while it was on must not
// outlive the guardians who could change them, whatever the build says
// today. A lock is the one that matters most: left in place, the athlete's
// profile would stay closed with nobody able to open it.
//
// Best-effort and idempotent: each step stands alone and can run twice.

import type { SupabaseClient } from '@supabase/supabase-js';
import { parseSnapshot } from './safety';

export async function endFamilyAtHandover(admin: SupabaseClient, profileId: string): Promise<void> {
  const now = new Date().toISOString();
  const step = async (name: string, run: () => Promise<{ error: { message: string } | null }>) => {
    try {
      const { error } = await run();
      if (error) console.error(`[handover] ${name} failed (continuing):`, error.message);
    } catch (e) {
      console.error(`[handover] ${name} failed (continuing):`, e);
    }
  };

  // Lock now: put back what the lock changed, then lift it.
  await step('lock', async () => {
    const { data: lock, error } = await admin.from('athlete_locks').select('snapshot').eq('profile_id', profileId).maybeSingle();
    if (error || !lock) return { error };
    const snapshot = parseSnapshot(lock.snapshot);
    const back: Record<string, string> = {};
    if (snapshot.visibility) back.visibility = snapshot.visibility;
    if (snapshot.messaging_permission) back.messaging_permission = snapshot.messaging_permission;
    if (Object.keys(back).length > 0) {
      const restored = await admin.from('profiles').update(back).eq('id', profileId);
      if (restored.error) return restored; // keep the row: the snapshot is the only record of what to restore
    }
    return admin.from('athlete_locks').delete().eq('profile_id', profileId);
  });
  // Quiet hours: nothing waits any longer.
  await step('waiting messages', async () => admin.from('messages').update({ deliver_after: now }).eq('quiet_for', profileId).gt('deliver_after', now));
  await step('waiting group messages', async () => admin.from('message_holds').delete().eq('profile_id', profileId));
  // Quiet hours, club-verified, live and emergency settings, "both must agree".
  await step('settings', async () => admin.from('athlete_family_settings').delete().eq('profile_id', profileId));
  // Controls, and anything still waiting on a guardian.
  await step('controls', async () => admin.from('athlete_controls').delete().eq('profile_id', profileId));
  await step('asks', async () => admin.from('control_asks').update({ status: 'withdrawn', decided_at: now }).eq('profile_id', profileId).eq('status', 'pending'));
  await step('agreements', async () => admin.from('control_agreements').update({ status: 'withdrawn', decided_at: now }).eq('profile_id', profileId).eq('status', 'pending'));
  // The seats that stay (a former guardian is a viewer now; a helper stays a
  // viewer) are plain follow-level seats: no abilities, no family label.
  await step('seats', async () => admin.from('profile_access').update({ can_schedule: false, can_approvals: false, can_chats: false, label: null }).eq('profile_id', profileId).eq('role', 'viewer'));
  // Share card links.
  await step('share cards', async () => admin.from('athlete_share_cards').update({ revoked_at: now }).eq('profile_id', profileId).is('revoked_at', null));
  // Who's taking them.
  await step('rides', async () => admin.from('event_takers').delete().eq('profile_id', profileId));
}
