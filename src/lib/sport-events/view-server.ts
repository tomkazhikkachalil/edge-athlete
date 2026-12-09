/**
 * The event GET — the I/O half (Events program, PR 4). One reader for the
 * event place and every tab: the gate, then the rows, then the pure
 * projection (./view). Names come through publicDisplayName; nothing
 * private leaves.
 */
import type { SupabaseClient } from '@supabase/supabase-js';

import { readSportEventAccess } from './access-server';
import { ROUND_COLUMNS } from './rounds-server';
import type { SportEventGroupMemberRow, SportEventGroupRow, SportEventParticipantRow, SportEventRoundRow } from './types';
import { projectEvent, projectParticipant, projectViewer, roundCounts, visibleParticipants, type CountsTowardView, type GroupView, type HostOrgView, type ProfileForView, type RoundView, type SportEventViewPayload } from './view';
import { eventOrg } from './contest-link';
import { readCountsTowardAll, readEventCompetition, readMatchLinks } from './contest-link-server';
import { readRoster } from './join-server';
import { eventBackupStatus } from '@/lib/authority/backup';
import { holdsAuthority } from '@/lib/moderation/state';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = SupabaseClient<any, 'public', any>;

export async function fetchSportEventView(admin: Admin, eventId: string, viewerId: string | null, presentedToken: string | null): Promise<SportEventViewPayload | null> {
  const read = await readSportEventAccess(admin, eventId, viewerId, presentedToken);
  if (!read) return null;
  const { event, access, participant } = read;

  const [roster, roundsRes] = await Promise.all([
    readRoster(admin, eventId),
    admin.from('sport_event_rounds').select(ROUND_COLUMNS).eq('sport_event_id', eventId).order('sequence', { ascending: true }),
  ]);
  const rounds = (roundsRes.data ?? []) as SportEventRoundRow[];
  const roundIds = rounds.map(r => r.id);

  const [profilesRes, groupsRes, membersRes, groupPostsRes] = await Promise.all([
    roster.length > 0
      ? admin.from('profiles').select('id, first_name, last_name, full_name, visibility, email, supervision_state, departed_at, handle, avatar_url, moderation_state, moderation_until').in('id', roster.map(r => r.profile_id))
      : Promise.resolve({ data: [] as ProfileForView[] }),
    roundIds.length > 0
      ? admin.from('sport_event_groups').select('id, sport_event_round_id, sequence, name, tee_time, starting_hole, created_at, updated_at').in('sport_event_round_id', roundIds).order('sequence', { ascending: true })
      : Promise.resolve({ data: [] as SportEventGroupRow[] }),
    roundIds.length > 0
      ? admin.from('sport_event_group_members').select('id, group_id, sport_event_round_id, participant_id, position, side, created_at').in('sport_event_round_id', roundIds).order('position', { ascending: true })
      : Promise.resolve({ data: [] as SportEventGroupMemberRow[] }),
    roundIds.length > 0
      ? admin.from('group_posts').select('id, sport_event_round_id').in('sport_event_round_id', roundIds)
      : Promise.resolve({ data: [] as Array<{ id: string; sport_event_round_id: string }> }),
  ]);

  const profileById = new Map<string, ProfileForView>();
  for (const p of (profilesRes.data ?? []) as ProfileForView[]) profileById.set(p.id, p);
  const viewer = { profileId: viewerId, canManage: access.canManage };
  let participants = visibleParticipants(roster, viewer).map(r => projectParticipant(r, profileById.get(r.profile_id) ?? null, viewer));
  // Family console, live limits (any sport): while the event is live, a
  // managed athlete whose guardians limited who can watch is left out of the
  // field for a viewer the setting does not allow. The event itself stays as
  // it is. The people running it, and everyone in it, see the whole field.
  const leftOut = new Set<string>();
  if (event.status === 'live' && roster.length > 0 && !access.canManage) {
    const { liveLimitsFor } = await import('@/lib/family/safety-server');
    const players = (roster as SportEventParticipantRow[]).filter(r => r.status === 'accepted').map(r => r.profile_id);
    const limits = await liveLimitsFor(admin, roster.map(r => r.profile_id), viewerId, players);
    for (const [id, limit] of limits) if (!limit.mayWatch) leftOut.add(id);
    if (leftOut.size > 0) participants = participants.filter(p => !leftOut.has(p.profile_id));
  }
  const leftOutRows = new Set((roster as SportEventParticipantRow[]).filter(r => leftOut.has(r.profile_id)).map(r => r.id));

  const groupPostByRound = new Map<string, string>();
  for (const gp of (groupPostsRes.data ?? []) as Array<{ id: string; sport_event_round_id: string }>) groupPostByRound.set(gp.sport_event_round_id, gp.id);
  const roundViews: RoundView[] = rounds.map(r => ({ ...r, group_post_id: groupPostByRound.get(r.id) ?? null }));

  // Phase 2b: the host org by name and what the event counts toward (tolerant pre-211).
  const org = eventOrg(event);
  const [orgRes, countsToward, bracketComp, matchLinks] = await Promise.all([
    org ? admin.from('organizations').select('id, name').eq('id', org.id).maybeSingle() : Promise.resolve({ data: null }),
    org && roundIds.length > 0 ? readCountsTowardAll(admin, roundIds) : Promise.resolve(null),
    // Leftovers PR 11 (221): a bracketed match event's bracket — the intent before go-live, the stamped matches after.
    org && event.competition_id ? readEventCompetition(admin, event) : Promise.resolve(null),
    org && event.competition_id && roundIds.length > 0 ? readMatchLinks(admin, roundIds) : Promise.resolve(null),
  ]);
  const host_org: HostOrgView | null = org && orgRes.data ? { side: org.side, id: org.id, name: (orgRes.data as { name: string }).name } : null;
  let counts_toward: CountsTowardView | null = null;
  if (bracketComp) {
    // The bracket path lists PER MATCH (a round holds k stamped contests) — `readCountsTowardAll` folds match links one per round (the 2b shape), so it must not answer first here (prod probe, Sep 17).
    const stamped = matchLinks ? [...matchLinks.values()].filter(l => l.competitionId === bracketComp.id) : [];
    counts_toward = { competition_id: bracketComp.id, competition_name: bracketComp.name, contests: stamped.map(l => ({ round_id: l.roundId, contest_id: l.contestId })) };
  } else if (countsToward && countsToward.size > 0) {
    const first = [...countsToward.values()][0];
    counts_toward = { competition_id: first.competitionId, competition_name: first.competitionName, contests: [...countsToward.entries()].map(([round_id, c]) => ({ round_id, contest_id: c.contestId })) };
  }

  const members = (membersRes.data ?? []) as SportEventGroupMemberRow[];
  const groups: GroupView[] = ((groupsRes.data ?? []) as SportEventGroupRow[]).map(g => ({
    ...g,
    members: members.filter(m => m.group_id === g.id && !leftOutRows.has(m.participant_id)).map(m => ({ id: m.id, participant_id: m.participant_id, position: m.position, side: m.side === 1 || m.side === 2 ? m.side : null })),
  }));

  return {
    event: projectEvent(event, access),
    rounds: roundViews,
    participants,
    groups,
    counts: roundCounts(roster as SportEventParticipantRow[]),
    viewer: {
      ...projectViewer(viewerId, access, participant, roster as SportEventParticipantRow[]),
      // Authority PR 2: the backup warning, for the people who can act on it.
      backup: access.canManage
        ? eventBackupStatus({
            status: event.status,
            hostProfileId: event.host_profile_id,
            rows: (roster as SportEventParticipantRow[]).map(r => ({ profileId: r.profile_id, role: r.role, status: r.status })),
            holdsAuthority: id => holdsAuthority(profileById.get(id) as Parameters<typeof holdsAuthority>[0]),
          })
        : null,
    },
    host_org,
    counts_toward,
  };
}
