'use client';

import { useState, useEffect, useRef } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { useAuth } from '@/lib/auth';
import BrandBar from '@/components/BrandBar';
import { FEATURE_FLAGS } from '@/lib/features';
import SetupSteps, { SETUP_QUERY } from '@/components/family/SetupSteps';
import { consentStatementFor, type ConsentMethod } from '@/lib/consent';
import {
  renderSignatureCard,
  SIGNATURE_CARD_HEIGHT,
  SIGNATURE_CARD_WIDTH,
  type SignatureStroke,
} from '@/lib/consent-signature';
import SignatureCanvas from '@/components/guardian/SignatureCanvas';
import FaIcon from '@/components/FaIcon';
import { faCamera } from '@/lib/icons/fa/camera';
import { faChevronLeft } from '@/lib/icons/fa/chevron-left';
import { faCircleCheck } from '@/lib/icons/fa/circle-check';
import { faHourglassHalf } from '@/lib/icons/fa/hourglass-half';
import { faRotateRight } from '@/lib/icons/fa/rotate-right';
import { faSpinner } from '@/lib/icons/fa/spinner';
import { faFileArrowUp } from '@/lib/icons/fa/file-arrow-up';
import { faKeyboard } from '@/lib/icons/fa/keyboard';
import { faSignature } from '@/lib/icons/fa/signature';
import type { FaIconDef } from '@/lib/icons/fa-icon';

// Guardian consent capture (Phase 3b + Wave 3): read the statement, then
// sign it — on screen (drawn), by typing your legal name, or the original
// paper path (sign + photograph + upload). Typed/drawn render a signature
// card PNG client-side that travels the same evidence path, so the audit
// record is identical for every method. Since Wave 6 consent auto-approves
// at submission (admin dashboard is the after-the-fact audit surface); the
// profile stays locked (private, unpublishable) until consent is recorded.

const METHOD_CARDS: Array<{ key: ConsentMethod; label: string; hint: string; icon: FaIconDef }> = [
  { key: 'drawn_signature', label: 'Sign on screen', hint: 'Sign with your finger or mouse', icon: faSignature },
  { key: 'typed_signature', label: 'Type your name', hint: 'Your typed legal name is your signature', icon: faKeyboard },
  { key: 'signed_form', label: 'Upload a signed form', hint: 'Print, sign, photograph, upload', icon: faFileArrowUp },
];

/** Local yyyy-mm-dd — never toISOString for a local date (house TZ rule). */
function localDateIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export default function ConsentPage() {
  const params = useParams();
  const router = useRouter();
  const { user, loading, initialAuthCheckComplete } = useAuth();
  const profileId = params.profileId as string;

  const [state, setState] = useState<'loading' | 'none' | 'pending_review' | 'approved' | 'rejected' | 'forbidden' | 'load_error'>('loading');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [retryKey, setRetryKey] = useState(0);
  const fileRef = useRef<HTMLInputElement>(null);
  const [method, setMethod] = useState<ConsentMethod>('drawn_signature');
  const [typedName, setTypedName] = useState('');
  const [strokes, setStrokes] = useState<SignatureStroke[]>([]);

  useEffect(() => {
    if (!loading && initialAuthCheckComplete && !user) router.replace('/');
  }, [user, loading, initialAuthCheckComplete, router]);

  useEffect(() => {
    if (!user) return;
    (async () => {
      // Round D: an unhandled fetch rejection used to leave the spinner
      // spinning forever — a network blip needs an exit, not a hang.
      try {
        const res = await fetch(`/api/guardian/athletes/${profileId}/consent`);
        if (res.status === 403) { setState('forbidden'); return; }
        if (!res.ok) { setState('load_error'); return; }
        const data = await res.json();
        setState(data.state ?? 'none');
      } catch {
        setState('load_error');
      }
    })();
  }, [user, profileId, retryKey]);

  if (!FEATURE_FLAGS.FEATURE_GUARDIAN_PROFILES || loading || !initialAuthCheckComplete || !user || state === 'loading') {
    return (
      <div className="min-h-screen bg-brand-soft flex items-center justify-center">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-brand"></div>
      </div>
    );
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    const fd = new FormData();
    fd.append('method', method);
    if (method === 'signed_form') {
      const file = fileRef.current?.files?.[0];
      if (!file) { setError('Please attach the signed form.'); return; }
      fd.append('evidence', file);
    } else {
      if (method === 'typed_signature') {
        const name = typedName.trim();
        if (name.length < 2 || name.length > 120) {
          setError('Please type your full legal name.');
          return;
        }
      } else if (strokes.length === 0) {
        setError('Please sign in the box.');
        return;
      }
      // Render the signature card — same evidence path as a photographed form.
      const canvas = document.createElement('canvas');
      canvas.width = SIGNATURE_CARD_WIDTH;
      canvas.height = SIGNATURE_CARD_HEIGHT;
      const ctx = canvas.getContext('2d');
      if (!ctx) { setError('Your browser could not render the signature.'); return; }
      renderSignatureCard(ctx, {
        meta: { guardianEmail: user?.email ?? '', dateIso: localDateIso() },
        ...(method === 'typed_signature' ? { typedName: typedName.trim() } : { strokes }),
      });
      const blob = await new Promise<Blob | null>(r => canvas.toBlob(r, 'image/png'));
      canvas.width = canvas.height = 0; // release memory (CropStage pattern)
      if (!blob) { setError('Your browser could not render the signature.'); return; }
      fd.append('evidence', blob, 'signature.png');
    }

    setSubmitting(true);
    try {
      const res = await fetch(`/api/guardian/athletes/${profileId}/consent`, {
        method: 'POST',
        body: fd,
      });
      const data = await res.json();
      if (!res.ok) { setError(data.error || 'Upload failed. Please try again.'); return; }
      // Wave 6: consent auto-approves, so the server normally answers
      // 'approved'; 'pending_review' survives as the degraded path (the
      // approval row failed to write and an admin will review).
      setState(data.state === 'approved' ? 'approved' : 'pending_review');
    } catch {
      setError('Upload failed. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-brand-soft">
      <BrandBar />
      <div className="flex-grow flex flex-col items-center justify-center gap-3 p-4">
        <div className="w-full max-w-2xl">
        <Link
          href="/app/guardian"
          className="self-start inline-flex items-center gap-2 text-sm font-semibold text-brand-fg-strong hover:text-violet-800 dark:hover:text-violet-300 min-h-[44px]"
        >
          <FaIcon icon={faChevronLeft} className="text-xs" />
          Family console
        </Link>
        </div>
        <div className="w-full max-w-2xl bg-surface rounded-lg shadow-lg p-6 sm:p-8">
          <SetupSteps step={2} />
          {state === 'forbidden' && (
            <p className="text-sm text-tertiary text-center py-8">
              Only this athlete&apos;s guardian can manage consent.
            </p>
          )}

          {state === 'load_error' && (
            <div className="text-center py-8">
              <p role="alert" className="text-sm text-tertiary mb-4">
                We couldn&apos;t load the consent status. Nothing is wrong with
                your submission — please try again.
              </p>
              <button
                type="button"
                onClick={() => { setState('loading'); setRetryKey(k => k + 1); }}
                className="inline-flex items-center gap-2 px-4 py-2 min-h-[44px] bg-brand text-white rounded-lg text-sm font-semibold hover:bg-brand-hover transition"
              >
                <FaIcon icon={faRotateRight} className="text-xs" />
                Try again
              </button>
            </div>
          )}

          {(state === 'pending_review' || state === 'approved') && (
            <div className="text-center py-6">
              <FaIcon icon={state === 'approved' ? faCircleCheck : faHourglassHalf} className="text-brand-fg text-4xl mb-4" />
              <h2 className="text-xl sm:text-2xl font-bold text-violet-800 dark:text-violet-200 mb-2">
                {state === 'approved' ? 'Consent approved' : 'Consent under review'}
              </h2>
              <p className="text-sm text-tertiary max-w-md mx-auto mb-6">
                {state === 'approved'
                  ? "You're all set — you can now choose what to share from their profile."
                  : "We've received your consent and it's being confirmed. The profile stays private until then, and you'll get a notification either way."}
              </p>
              {state === 'approved' && (
                <button
                  type="button"
                  onClick={() => router.push(`/app/guardian/credentials/${profileId}${FEATURE_FLAGS.FEATURE_FAMILY_CONSOLE_V2 && new URLSearchParams(window.location.search).get('setup') === '1' ? SETUP_QUERY : ''}`)}
                  className="w-full max-w-xs mx-auto bg-brand text-white py-3 px-4 rounded-md hover:bg-brand-hover transition text-sm font-medium mb-3 block"
                >
                  Set up their login
                </button>
              )}
              <button type="button" onClick={() => router.push('/athlete')} className="inline-flex min-h-[44px] items-center text-sm text-brand-fg hover:underline active:underline">
                Back to my account
              </button>
            </div>
          )}

          {(state === 'none' || state === 'rejected') && (
            <>
              <h2 className="text-xl sm:text-2xl font-bold text-violet-800 dark:text-violet-200 mb-1">Parental consent</h2>
              <p className="text-sm text-tertiary mb-4">
                {state === 'rejected'
                  ? 'Your previous submission couldn’t be verified — please sign and submit again.'
                  : 'One last step to activate your athlete’s profile: read the statement below, then sign it.'}
              </p>

              {/* Method choice (Wave 3). Stacked — a chip row collapses at
                  375px (the Wave-2 lesson). */}
              <div className="flex flex-col gap-2 mb-4" role="radiogroup" aria-label="How would you like to sign?">
                {METHOD_CARDS.map(card => (
                  <button
                    key={card.key}
                    type="button"
                    role="radio"
                    aria-checked={method === card.key}
                    onClick={() => { setMethod(card.key); setError(''); }}
                    className={`flex items-center gap-3 px-4 py-3 min-h-[44px] rounded-lg border text-left transition-colors ${
                      method === card.key
                        ? 'border-brand bg-brand-soft'
                        : 'border-border-strong hover:bg-surface-muted'
                    }`}
                  >
                    <FaIcon icon={card.icon} className={`text-sm ${method === card.key ? 'text-brand-fg-strong' : 'text-muted'}`} />
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold text-primary">{card.label}</span>
                      <span className="block text-xs text-muted">{card.hint}</span>
                    </span>
                    {method === card.key && (
                      <FaIcon icon={faCircleCheck} className="text-brand-fg-strong ml-auto shrink-0" />
                    )}
                  </button>
                ))}
              </div>

              <pre className="whitespace-pre-wrap bg-surface-muted border border-border rounded-md p-4 text-xs text-secondary mb-4 max-h-64 overflow-y-auto">
                {consentStatementFor(method)}
              </pre>
              {error && (
                <div role="alert" className="bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-red-600 dark:text-red-400 px-4 py-3 rounded-md text-sm mb-4">
                  {error}
                </div>
              )}
              <form onSubmit={handleSubmit} className="flex flex-col gap-4">
                {method === 'drawn_signature' && (
                  <SignatureCanvas strokes={strokes} onChange={setStrokes} />
                )}

                {method === 'typed_signature' && (
                  <div>
                    <label htmlFor="consent-typed-name" className="block text-sm font-medium text-secondary mb-1">
                      Your full legal name
                    </label>
                    <input
                      type="text"
                      id="consent-typed-name"
                      value={typedName}
                      onChange={e => setTypedName(e.target.value.slice(0, 120))}
                      autoComplete="name"
                      className="w-full border border-border-strong rounded-lg px-3 py-2 text-sm text-primary bg-surface"
                      required
                    />
                    {typedName.trim().length >= 2 && (
                      <p className="mt-2 text-2xl text-primary italic font-serif" aria-hidden="true">
                        {typedName.trim()}
                      </p>
                    )}
                  </div>
                )}

                {method === 'signed_form' && (
                <div>
                  <label htmlFor="consent-file" className="block text-sm font-medium text-secondary mb-1">
                    Signed form (photo or PDF, 10 MB max)
                  </label>
                  <input
                    type="file"
                    id="consent-file"
                    ref={fileRef}
                    accept="image/jpeg,image/png,image/webp,application/pdf"
                    className="w-full text-sm text-secondary file:mr-3 file:py-2 file:px-4 file:rounded-md file:border-0 file:bg-brand file:text-white hover:file:bg-brand-hover"
                    required
                  />
                  {/* Capture sibling (capture-everywhere round): "a photo of
                      the signed statement" is literally the ask. The captured
                      file is handed INTO the visible input via DataTransfer so
                      `required`, the filename display and submit all keep
                      working unchanged. */}
                  <label className="mt-2 inline-flex items-center gap-1.5 text-xs font-semibold text-brand-fg cursor-pointer min-h-[32px] hover:underline">
                    <FaIcon icon={faCamera} className="text-[11px]" />
                    Take a photo of the signed form
                    <input
                      type="file"
                      accept="image/*"
                      capture="environment"
                      className="sr-only"
                      onChange={e => {
                        const f = e.target.files?.[0];
                        if (f && fileRef.current) {
                          const dt = new DataTransfer();
                          dt.items.add(f);
                          fileRef.current.files = dt.files;
                        }
                        e.target.value = '';
                      }}
                    />
                  </label>
                </div>
                )}
                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full bg-brand text-white py-3 px-4 rounded-md hover:bg-brand-hover transition duration-300 flex items-center justify-center text-sm font-medium disabled:opacity-50"
                >
                  {submitting ? (
                    <><FaIcon icon={faSpinner} spin className="mr-2" /> {method === 'signed_form' ? 'Uploading...' : 'Signing...'}</>
                  ) : (
                    'Submit signed consent'
                  )}
                </button>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
