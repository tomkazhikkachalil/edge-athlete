import Image from 'next/image';
import { GOLF_TAGLINE, parseHeroConfig, parseThemeTokens } from '@/lib/org-sites/validate';
import { orgMediaUrl } from '@/lib/media/org-site-media';
import type { PublicSite } from '@/lib/org-sites/server';
import type { TemplateSpec } from '@/lib/org-sites/templates';
import type { WidgetInstance } from '@/lib/site-builder/layout';
import { appBaseUrl } from '@/lib/org-sites/urls';
import { effectiveConfig } from '@/lib/site-builder/config';
import { displayString, instanceDisplay } from '@/lib/site-builder/display';

// The hero widget — Site Builder P3-B (Sep 9 2026). Extracted verbatim from
// SiteHomeBody so the published home, the preview and the editor canvas
// render it from one component. Props-only, server-safe (guardrail §4b).
// Program 3, D1b: the instance may override the theme's welcome shape
// (`variant` card | bleed; 'theme', the default, is exactly the old render)
// and centre its text (`align`).

export default function HeroSection({ site, w, spec, compact = false }: { site: PublicSite; w: WidgetInstance; spec: TemplateSpec; compact?: boolean }) {
  // Phase 5: content from the org object (hero_config) over the instance.
  const hero = parseHeroConfig(effectiveConfig(site, w));
  const heroImage = orgMediaUrl(site.id, hero.imagePath);
  const brandName = parseThemeTokens(site.theme_token_set).wordmark ?? site.orgName;
  const d = instanceDisplay(w);
  const variant = displayString(d, 'variant', 'theme');
  const shape: 'card' | 'bleed' = variant === 'card' || variant === 'bleed' ? variant : spec.hero;
  const centred = displayString(d, 'align', 'left') === 'center';
  return (
  // The bleed's overhang ends at 928px — the SiteShell column's max-w-4xl
  // + px-4 — not at Tailwind's lg (1024px); between the two the -mx-4 used
  // to draw a 16px overhang past the column (Site Builder residue, Sep 10).
  // The gradient rides the .org-scope accent vars (violet defaults; a
  // site's theme_token_set overrides via the layout's inline style).
  <section
    aria-label="Welcome"
    data-hero-shape={shape}
    className={`relative overflow-hidden ${centred ? 'text-center' : ''} ${
      compact
        ? 'rounded-xl px-5 py-4 text-white'
        : shape === 'bleed'
          ? '-mx-4 min-[928px]:mx-0 px-6 py-14 sm:py-20 text-white'
          : 'rounded-xl px-6 py-10 text-white'
    }${heroImage && !compact ? ' min-h-[240px] sm:min-h-[320px] flex flex-col justify-end' : ''}`}
    style={{
      backgroundImage:
        // The setup's second colour (`--org-cover`) fills the cover when the site sets one.
        'linear-gradient(to right, var(--org-cover, var(--org-accent)), var(--org-cover, var(--org-accent-strong)))',
    }}
  >
    {/* S1: the club's photo (a site asset through the tokenless
        streamer — /api/media/* is never optimizer-eligible, so
        unoptimized is mandatory) under a translucent accent wash
        that keeps the white text legible on any photo. */}
    {heroImage && (
      <>
        <Image
          src={heroImage}
          alt={hero.imageAlt ?? ''}
          fill
          unoptimized
          sizes="100vw"
          className="object-cover"
          priority
        />
        <div
          aria-hidden="true"
          className="absolute inset-0"
          style={{
            backgroundImage:
              'linear-gradient(to top, var(--org-cover, var(--org-accent-strong)) 0%, rgba(0,0,0,0.35) 60%, rgba(0,0,0,0.15) 100%)',
          }}
        />
      </>
    )}
    <div className="relative">
      <h1
        className={
          compact
            ? shape === 'bleed'
              ? 'text-xl font-extrabold uppercase tracking-tight'
              : 'text-xl font-bold'
            : shape === 'bleed'
              ? 'text-3xl sm:text-5xl font-extrabold uppercase tracking-tight'
              : 'text-2xl sm:text-3xl font-bold'
        }
      >
        {hero.headline || brandName}
      </h1>
      <p className={shape === 'bleed' ? 'mt-2 text-base opacity-90' : 'mt-1 text-sm opacity-90'}>
        {hero.tagline || (site.sportKey === 'golf' ? GOLF_TAGLINE : 'Schedules, standings, and teams — live.')}
      </p>
      {/* R5: the org's own description, written once at creation, finally
          reaches its public page. */}
      {site.orgDescription && (
        <p className={`mt-3 max-w-2xl text-sm opacity-90 whitespace-pre-wrap ${centred ? 'mx-auto' : ''}`}>{site.orgDescription}</p>
      )}
      <div className={`mt-4 flex flex-wrap gap-2 ${centred ? 'justify-center' : ''}`}>
        {hero.ctaLabel && hero.ctaUrl && (
          <a
            href={hero.ctaUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-block rounded-md bg-white/95 px-4 py-2 text-sm font-semibold shadow-sm"
            style={{ color: 'var(--org-accent-strong)' }}
          >
            {hero.ctaLabel}
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
        )}
        {/* Phase 9 V3 (leagues in program 11): the join door — the app's
            account-first join page (an absolute app URL: a custom
            domain must not swallow it). */}
        <a
          href={`${appBaseUrl()}/join/${site.side}/${site.orgId}`}
          className="inline-block rounded-md border border-white/80 px-4 py-2 text-sm font-semibold text-white"
          data-join-door="1"
        >
          {`Join ${brandName}`}
        </a>
      </div>
    </div>
  </section>
  );
}
