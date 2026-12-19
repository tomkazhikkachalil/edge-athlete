'use client';

import { useState, useCallback, useMemo, useRef, type ChangeEvent } from 'react';
import GroupFaces from './GroupFaces';
import { removeGroupPicture, uploadGroupPicture } from '@/lib/messages/group-picture-client';
import LazyImage from '@/components/LazyImage';
import { formatDisplayName, getInitials } from '@/lib/formatters';
import ConfirmModal from '@/components/ConfirmModal';
import type { Conversation, ConversationParticipant } from '@/types/messages';
import { useBodyScrollLock } from '@/hooks/useBodyScrollLock';
import { useTypeahead } from '@/hooks/useTypeahead';
import { rankPeople, type PersonSuggestion } from '@/lib/search/people';
import FaIcon from '@/components/FaIcon';
import { faMagnifyingGlass } from '@/lib/icons/fa/magnifying-glass';
import { faPlus } from '@/lib/icons/fa/plus';
import { faRightFromBracket } from '@/lib/icons/fa/right-from-bracket';
import { faSpinner } from '@/lib/icons/fa/spinner';
import { faXmark } from '@/lib/icons/fa/xmark';

interface Props {
  conversation: Conversation;
  currentUserId: string;
  onClose: () => void;
  onUpdated: (updated: Partial<Conversation>) => void;
  onLeft: () => void;
}

export default function GroupSettingsModal({ conversation, currentUserId, onClose, onUpdated, onLeft }: Props) {
  // Mounted only while open — lock the page behind the overlay.
  useBodyScrollLock(true);

  const [name, setName] = useState(conversation.name || '');
  const [saving, setSaving] = useState(false);
  const [savingName, setSavingName] = useState(false);
  const [error, setError] = useState('');
  const [addingMembers, setAddingMembers] = useState(false);
  // Removing someone is not a stray-tap decision (dummy-proofing round).
  const [removeTarget, setRemoveTarget] = useState<ConversationParticipant | null>(null);


  const myParticipant = conversation.my_participant;
  const isAdmin = myParticipant?.role === 'admin';
  // Memoized: this array is a dependency of the search-debounce effect below —
  // a fresh identity every render would re-trigger the effect in a loop.
  const activeParticipants = useMemo(
    () => conversation.participants.filter(p => !p.left_at),
    [conversation.participants]
  );

  // Mirrors a prop — synchronise during render so the old name never paints.
  const [syncedName, setSyncedName] = useState(conversation.name);
  if (syncedName !== conversation.name) {
    setSyncedName(conversation.name);
    setName(conversation.name || '');
  }

  const searchFetcher = useCallback(async (q: string, signal: AbortSignal) => {
    const res = await fetch(`/api/search?q=${encodeURIComponent(q)}&type=athletes`, { signal });
    if (!res.ok) throw new Error(`search failed: ${res.status}`);
    const data = await res.json();
    return (data.results?.athletes ?? []) as PersonSuggestion[];
  }, []);

  // Existing members are excluded as a POST-ranking filter, not inside the
  // fetch. Previously `activeParticipants` was an effect dependency, so adding
  // someone re-ran the whole search; now it only re-filters what is already on
  // screen.
  const memberFilter = useCallback(
    (rows: PersonSuggestion[]) => {
      const existing = new Set(activeParticipants.map(p => p.profile_id));
      return rows.filter(p => !existing.has(p.id));
    },
    [activeParticipants]
  );

  const {
    query: searchQuery,
    setQuery: setSearchQuery,
    items: searchResults,
    loading: searching,
    reset: resetSearch,
  } = useTypeahead<PersonSuggestion>({
    scope: 'people:public',
    fetcher: searchFetcher,
    narrow: rankPeople,
    filter: memberFilter,
  });

  const handleSaveName = async () => {
    if (!name.trim() || name.trim() === conversation.name) return;
    setSavingName(true);
    setError('');
    try {
      const res = await fetch(`/api/messages/${conversation.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name.trim() }),
      });
      if (!res.ok) {
        const d = await res.json();
        throw new Error(d.error || 'Failed to update');
      }
      onUpdated({ name: name.trim() });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to update name');
    } finally {
      setSavingName(false);
    }
  };

  // The picture: pick → one small square → saved. Remove asks first.
  const pictureInputRef = useRef<HTMLInputElement | null>(null);
  const [savingPicture, setSavingPicture] = useState(false);
  const [removePictureOpen, setRemovePictureOpen] = useState(false);
  const handlePickPicture = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setSavingPicture(true);
    setError('');
    const result = await uploadGroupPicture(conversation.id, file);
    if (result.ok) onUpdated({ avatar_url: result.avatarUrl });
    else setError(result.error);
    setSavingPicture(false);
  };
  const handleRemovePicture = async () => {
    setRemovePictureOpen(false);
    setSavingPicture(true);
    setError('');
    const result = await removeGroupPicture(conversation.id);
    if (result.ok) onUpdated({ avatar_url: null });
    else setError(result.error);
    setSavingPicture(false);
  };

  const handleRemoveMember = async (participant: ConversationParticipant) => {
    if (!isAdmin) return;
    try {
      const res = await fetch(`/api/messages/${conversation.id}/participants/${participant.profile_id}`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        const d = await res.json();
        throw new Error(d.error || 'Failed to remove');
      }
      onUpdated({
        participants: conversation.participants.map(p =>
          p.profile_id === participant.profile_id
            ? { ...p, left_at: new Date().toISOString() }
            : p
        ),
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to remove member');
    }
  };

  const handleAddMember = async (profileId: string) => {
    setAddingMembers(true);
    setError('');
    try {
      const res = await fetch(`/api/messages/${conversation.id}/participants`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ profileIds: [profileId] }),
      });
      if (!res.ok) {
        const d = await res.json();
        throw new Error(d.error || 'Failed to add member');
      }
      resetSearch();
      // Refresh conversation to get updated participants
      const convRes = await fetch(`/api/messages/${conversation.id}`);
      if (convRes.ok) {
        const d = await convRes.json();
        onUpdated({ participants: d.conversation?.participants });
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to add member');
    } finally {
      setAddingMembers(false);
    }
  };

  // C3 (Sep 2026): ConfirmModal like remove-member, not the native confirm.
  const [leaveConfirmOpen, setLeaveConfirmOpen] = useState(false);
  const handleLeave = async () => {
    setLeaveConfirmOpen(false);
    setSaving(true);
    try {
      const res = await fetch(`/api/messages/${conversation.id}/participants/${currentUserId}`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        const d = await res.json();
        throw new Error(d.error || 'Failed to leave');
      }
      onLeft();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to leave group');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4" onClick={onClose}>
      <div
        className="max-w-md w-full bg-surface-raised rounded-xl shadow-xl max-h-modal overflow-y-auto"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-border">
          <h2 className="text-lg font-bold text-primary">Group Settings</h2>
          <button onClick={onClose} aria-label="Close" className="ea-icon-btn inline-flex items-center justify-center shrink-0">
            <FaIcon icon={faXmark} />
          </button>
        </div>

        <div className="p-5 space-y-6">
          {error && (
            <p className="text-sm text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 rounded-lg px-3 py-2">{error}</p>
          )}

          {/* Group picture (Dec 18 2026): the admins set and remove it — the
              name's rule. With none, the members' photos stand in. A co-chat
              (326) keeps its own look. */}
          {!conversation.cochat_for && (
            <div className="flex flex-wrap items-center gap-3" data-group-picture="">
              {conversation.avatar_url ? (
                <LazyImage src={conversation.avatar_url} alt="Group picture" className="w-16 h-16 rounded-full object-cover shrink-0" width={64} height={64} />
              ) : (
                <GroupFaces
                  conversation={conversation}
                  viewerId={currentUserId}
                  className="w-16 h-16 text-base"
                  fallback={<div className="w-16 h-16 rounded-full bg-violet-500 flex items-center justify-center text-white font-semibold shrink-0">{getInitials(conversation.name || 'Group')}</div>}
                />
              )}
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-secondary">Group picture</p>
                {isAdmin ? (
                  <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1">
                    <input ref={pictureInputRef} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={handlePickPicture} data-group-picture-input="" />
                    <button type="button" onClick={() => pictureInputRef.current?.click()} disabled={savingPicture} className="min-h-[36px] text-sm font-semibold text-brand-fg hover:underline disabled:opacity-40" data-group-picture-change="">
                      {savingPicture ? <FaIcon icon={faSpinner} spin /> : conversation.avatar_url ? 'Change picture' : 'Add a picture'}
                    </button>
                    {conversation.avatar_url && (
                      <button type="button" onClick={() => setRemovePictureOpen(true)} disabled={savingPicture} className="min-h-[36px] text-sm font-semibold text-red-600 dark:text-red-400 hover:underline disabled:opacity-40" data-group-picture-remove="">
                        Remove
                      </button>
                    )}
                  </div>
                ) : (
                  <p className="text-xs text-muted mt-0.5">{conversation.avatar_url ? 'Set by a group admin.' : 'A group admin can add one.'}</p>
                )}
              </div>
            </div>
          )}

          {/* Group Name */}
          {isAdmin && (
            <div>
              <label className="block text-sm font-semibold text-secondary mb-2">Group Name</label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={name}
                  onChange={e => setName(e.target.value)}
                  className="flex-1 border border-border-strong rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-violet-500"
                  placeholder="Group name"
                  maxLength={100}
                />
                <button
                  onClick={handleSaveName}
                  disabled={savingName || !name.trim() || name.trim() === conversation.name}
                  className="px-4 py-2 bg-brand text-white rounded-lg text-sm font-semibold hover:bg-brand-hover disabled:opacity-40 transition-colors"
                >
                  {savingName ? <FaIcon icon={faSpinner} spin /> : 'Save'}
                </button>
              </div>
            </div>
          )}

          {/* Members */}
          <div>
            <h3 className="text-sm font-semibold text-secondary mb-3">
              Members ({activeParticipants.length})
            </h3>
            <div className="space-y-2">
              {activeParticipants.map(p => {
                const displayName = formatDisplayName(
                  p.profile?.first_name, null, p.profile?.last_name, p.profile?.full_name
                );
                const isMe = p.profile_id === currentUserId;
                return (
                  <div key={p.id} className="flex items-center gap-3 py-1">
                    {p.profile?.avatar_url ? (
                      <LazyImage
                        src={p.profile.avatar_url}
                        alt={displayName}
                        className="w-9 h-9 rounded-full object-cover shrink-0"
                        width={36}
                        height={36}
                      />
                    ) : (
                      <div className="w-9 h-9 rounded-full bg-violet-500 flex items-center justify-center text-white text-xs font-bold shrink-0">
                        {getInitials(displayName)}
                      </div>
                    )}
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium text-primary truncate">
                        {displayName} {isMe && <span className="text-faint font-normal">(you)</span>}
                      </p>
                      {p.profile?.handle && (
                        <p className="text-xs text-faint truncate">@{p.profile.handle}</p>
                      )}
                    </div>
                    {p.role === 'admin' && (
                      <span className="text-xs bg-violet-100 dark:bg-violet-950/60 text-brand-fg-strong px-2 py-0.5 rounded-full font-medium shrink-0">
                        Admin
                      </span>
                    )}
                    {/* Not .ea-icon-btn: its tertiary/brand colours would
                        override the destructive red (unlayered CSS beats
                        Tailwind's layered utilities). Extender instead. */}
                    {isAdmin && !isMe && (
                      <button
                        onClick={() => setRemoveTarget(p)}
                        className="relative after:absolute after:content-[''] after:-inset-2.5 text-red-400 hover:text-red-600 active:text-red-600 dark:hover:text-red-400 p-1 shrink-0"
                        title="Remove from group"
                      >
                        <FaIcon icon={faXmark} className="text-xs" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Add Members (admin only) */}
          {isAdmin && (
            <div>
              <label className="block text-sm font-semibold text-secondary mb-2">Add Members</label>
              <div className="relative">
                <FaIcon icon={faMagnifyingGlass} className="absolute left-3 top-1/2 -translate-y-1/2 text-decor text-xs" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={e => setSearchQuery(e.target.value)}
                  placeholder="Search athletes…"
                  className="w-full pl-8 pr-3 py-2 border border-border-strong rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-violet-500"
                />
              </div>
              {(searching || searchResults.length > 0) && (
                <div className="mt-2 border border-border rounded-lg overflow-hidden">
                  {searching ? (
                    <div className="px-3 py-3 text-center text-faint text-sm">
                      <FaIcon icon={faSpinner} spin className="mr-2" />Searching…
                    </div>
                  ) : (
                    searchResults.map(result => {
                      const rName = formatDisplayName(result.first_name, null, result.last_name, result.full_name);
                      return (
                        <button
                          key={result.id}
                          onClick={() => handleAddMember(result.id)}
                          disabled={addingMembers}
                          className="w-full flex items-center gap-3 px-3 py-2.5 hover:bg-surface-muted text-left disabled:opacity-50"
                        >
                          {result.avatar_url ? (
                            <LazyImage
                              src={result.avatar_url}
                              alt={rName}
                              className="w-8 h-8 rounded-full object-cover shrink-0"
                              width={32}
                              height={32}
                            />
                          ) : (
                            <div className="w-8 h-8 rounded-full bg-violet-500 flex items-center justify-center text-white text-xs font-bold shrink-0">
                              {getInitials(rName)}
                            </div>
                          )}
                          <div className="flex-1 min-w-0">
                            <p className="text-sm font-medium text-primary truncate">{rName}</p>
                            {result.handle && <p className="text-xs text-faint">@{result.handle}</p>}
                          </div>
                          <FaIcon icon={faPlus} className="text-brand-fg text-xs shrink-0" />
                        </button>
                      );
                    })
                  )}
                </div>
              )}
            </div>
          )}

          {/* Leave Group */}
          <div className="pt-2 border-t border-border">
            <button
              onClick={() => setLeaveConfirmOpen(true)}
              disabled={saving}
              className="w-full flex items-center justify-center gap-2 py-2.5 text-sm font-semibold text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-lg transition-colors disabled:opacity-40"
            >
              <FaIcon icon={faRightFromBracket} />
              {saving ? 'Leaving…' : 'Leave Group'}
            </button>
          </div>
        </div>
      </div>

      <ConfirmModal
        isOpen={removeTarget !== null}
        title="Remove from group?"
        message={`${removeTarget ? formatDisplayName(removeTarget.profile?.first_name, null, removeTarget.profile?.last_name, removeTarget.profile?.full_name) || 'This member' : 'This member'} will lose access to the conversation.`}
        confirmText="Remove"
        onConfirm={() => {
          if (removeTarget) void handleRemoveMember(removeTarget);
          setRemoveTarget(null);
        }}
        onCancel={() => setRemoveTarget(null)}
      />

      <ConfirmModal
        isOpen={leaveConfirmOpen}
        title="Leave this group?"
        message="You will stop receiving its messages. Someone can re-add you later."
        confirmText="Leave"
        onConfirm={() => void handleLeave()}
        onCancel={() => setLeaveConfirmOpen(false)}
      />

      <ConfirmModal
        isOpen={removePictureOpen}
        title="Remove the group picture?"
        message="The picture is deleted for everyone in the group. The members' photos show in its place."
        confirmText="Remove"
        onConfirm={() => void handleRemovePicture()}
        onCancel={() => setRemovePictureOpen(false)}
      />
    </div>
  );
}
