export type ConversationType = 'direct' | 'group';
export type MessageType = 'text' | 'image' | 'video' | 'shared_post' | 'shared_profile' | 'gif_reaction';
export type ParticipantRole = 'admin' | 'member';
export type MessagingPermission = 'everyone' | 'fans_only' | 'mutual_fans' | 'nobody';

export interface ParticipantProfile {
  id: string;
  first_name: string | null;
  last_name: string | null;
  full_name: string | null;
  avatar_url: string | null;
  handle: string | null;
}

export interface ConversationParticipant {
  id: string;
  conversation_id: string;
  profile_id: string;
  role: ParticipantRole;
  last_read_at: string | null;
  is_muted: boolean;
  joined_at: string;
  left_at: string | null;
  /** First-contact hold (131): non-null on a supervised child's row while a
   *  guardian decision is pending — the SENDER reads this for the chip. */
  held_at?: string | null;
  /** Co-chat (326): on a guardian's row, the athlete they sit in the chat for. */
  seat_for?: string | null;
  /** 328: a club-verified adult in a co-chat (the thread read only). */
  club_verified?: boolean;
  profile: ParticipantProfile;
}

export interface SharedPostPreviewData {
  id: string;
  caption: string | null;
  created_at: string;
  profile: ParticipantProfile;
  media: { media_url: string; media_type: string; thumbnail_url?: string | null }[];
  /** What the post says about its stats, in two lines of words made on the server (Dec 19 2026); null when it has none. */
  summary?: { primaryLine: string; secondaryLine: string | null } | null;
}

export interface SharedProfilePreviewData {
  id: string;
  first_name: string | null;
  last_name: string | null;
  full_name: string | null;
  avatar_url: string | null;
  handle: string | null;
  bio: string | null;
  sport: string | null;
}

export interface AggregatedReaction {
  emoji: string;
  count: number;
  reacted: boolean; // whether current user reacted with this emoji
  // Reactor profiles for this emoji. Optional so older payloads / responses
  // that don't embed reactor info still type-check; UI degrades gracefully.
  reactors?: ParticipantProfile[];
}

export interface ReplyPreview {
  id: string;
  sender_id: string;
  sender_name: string;
  type: MessageType;
  content: string | null;
  media_url: string | null;
  deleted_at: string | null;
  // Rich preview data (populated for specific types)
  shared_post?: SharedPostPreviewData | null;
  shared_profile?: SharedProfilePreviewData | null;
}

export interface Message {
  id: string;
  conversation_id: string;
  sender_id: string;
  type: MessageType;
  content: string | null;
  media_url: string | null;
  media_type: 'image' | 'video' | null;
  shared_post_id: string | null;
  shared_profile_id: string | null;
  parent_message_id: string | null;
  deleted_at: string | null;
  edited_at?: string | null;
  created_at: string;
  updated_at: string;
  sender: ParticipantProfile;
  shared_post?: SharedPostPreviewData | null;
  shared_profile?: SharedProfilePreviewData | null;
  reactions?: AggregatedReaction[];
  gif_reactions?: Message[];
  reply_to?: ReplyPreview | null;
  /** The sender's own screen only (Dec 18 2026): on screen before the server answered, or its send failed. Never stored, never sent. */
  pending?: 'sending' | 'failed';
}

export interface Conversation {
  id: string;
  type: ConversationType;
  name: string | null;
  avatar_url: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
  /** Co-chat (326): the managed athlete this chat with an adult is for. */
  cochat_for?: string | null;
  /** Co-chat: nobody can send until a guardian joins. */
  paused_at?: string | null;
  /** Co-chat: read-only for good (the athlete took over the account). */
  closed_at?: string | null;
  participants: ConversationParticipant[];
  last_message: Message | null;
  unread_count: number;
  my_participant: ConversationParticipant;
}
