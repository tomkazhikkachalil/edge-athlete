// Who may be put into a group conversation (Dec 2026). ONE rule for the two
// doors: creating a group (POST /api/messages) and adding people to one
// (POST /api/messages/[conversationId]/participants). Before this file the
// second door had no check at all: a group admin could add a blocked account,
// an account that accepts no messages, or a supervised child nobody had
// approved. Pure — the server half (group-gates-server.ts) supplies the facts.

import { decideFirstContact } from '../first-contact';
import { outboundAllowed, type MessagingPermission } from '../supervised-gates';

export type GroupGateRefusal =
  | 'blocked'            // a block either way between the adder and this person
  | 'departed'           // the account has left Edge Athlete
  | 'not_accepting'      // this person's own "who can message" refuses the adder
  | 'guardian_setting'   // the ADDER is a supervised child whose setting refuses this person
  | 'needs_guardian_ok'  // this person is a supervised child and the adder is unknown to them
  | 'blocked_by_member'; // a block between this person and a supervised child already in the group

export interface GroupAdder {
  supervised: boolean;
  permission: MessagingPermission;
}

export interface GroupCandidate {
  departed: boolean;
  permission: MessagingPermission;
  /** The adder follows this person (accepted). */
  adderFollowsThem: boolean;
  /** This person follows the adder (accepted). */
  theyFollowAdder: boolean;
  blockedWithAdder: boolean;
  /** This person is a supervised child. */
  supervised: boolean;
  /** The adder is a guardian of this (supervised) person. */
  adderIsGuardian: boolean;
  /** The child's ledger row for the adder, if any. */
  contactStatus: 'approved' | 'denied' | null;
  /** A block either way between this person and a supervised child already in the group. */
  blockedWithSupervisedMember: boolean;
}

/** Why this person may not be put into the group by this adder; null = may. */
export function groupMemberRefusal(adder: GroupAdder, c: GroupCandidate): GroupGateRefusal | null {
  if (c.blockedWithAdder) return 'blocked';
  if (c.departed) return 'departed';
  if (c.blockedWithSupervisedMember) return 'blocked_by_member';
  // The person's own inbound setting — the DM rule, unchanged.
  if (
    c.permission === 'nobody' ||
    (c.permission === 'fans_only' && !c.adderFollowsThem) ||
    (c.permission === 'mutual_fans' && !(c.adderFollowsThem && c.theyFollowAdder))
  ) {
    return 'not_accepting';
  }
  // A supervised adder's setting is symmetric (who they may talk WITH).
  if (adder.supervised && !outboundAllowed(adder.permission, c.adderFollowsThem, c.theyFollowAdder)) {
    return 'guardian_setting';
  }
  // First contact: a group must not be the way round the hold a direct
  // message gets. A group has no "held" seat, so an unknown adder is refused.
  if (c.supervised) {
    const action = decideFirstContact({
      childIsSender: false,
      senderIsGuardianOfChild: c.adderIsGuardian,
      contactStatus: c.contactStatus,
      followEitherDirection: c.adderFollowsThem || c.theyFollowAdder,
    });
    if (action === 'hold') return 'needs_guardian_ok';
  }
  return null;
}

/** The first refusal across the people being added, with who it was about. */
export function firstGroupRefusal<T extends GroupCandidate>(
  adder: GroupAdder,
  candidates: readonly T[]
): { refusal: GroupGateRefusal; candidate: T } | null {
  for (const candidate of candidates) {
    const refusal = groupMemberRefusal(adder, candidate);
    if (refusal) return { refusal, candidate };
  }
  return null;
}
