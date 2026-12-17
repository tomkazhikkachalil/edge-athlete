import type { Metadata, Viewport } from "next";
import { Suspense } from "react";
import { headers } from "next/headers";
import { Inter, JetBrains_Mono } from 'next/font/google';
import { AuthProvider } from "@/lib/auth";
import { NotificationsProvider } from "@/lib/notifications";
import { MessagesProvider } from "@/lib/messages";
import { GlobalToasts } from "@/components/Toast";
import ActingAsBanner from "@/components/ActingAsBanner";
import TransferBanner from "@/components/TransferBanner";
import DeletionScheduledBanner from "@/components/DeletionScheduledBanner";
import ModerationBanner from "@/components/ModerationBanner";
import ChatDockMount from "@/components/chat-dock/ChatDockMount";
import TabBar from '@/components/TabBar';
import PushHost from '@/components/push/PushHost';
import PulseHost from '@/lib/pulse/PulseHost';
import SeenBeacon from '@/components/seen/SeenBeacon';
import StaticCacheRegistrar from '@/components/sw/StaticCacheRegistrar';
import PageTimingBeacon from '@/components/observability/PageTimingBeacon';
import { EditProfileProvider } from '@/components/EditProfileHost';
import { InstallAppProvider } from '@/components/install/InstallAppProvider';
import ReopenPromptHost from '@/components/drafts/ReopenPromptHost';
import ResumePill from '@/components/sessions/ResumePill';
import { RecordingProvider } from '@/components/activities/record/RecordingProvider';
import OfflineBanner from '@/components/net/OfflineBanner';
import ThemeApplier from "@/components/ThemeApplier";
import UnitSystemApplier from "@/components/UnitSystemApplier";
import { THEME_INIT_SCRIPT } from "@/lib/theme-script";
import { FLOOR_POLYFILLS_SCRIPT } from "@/lib/floor-polyfills";
import { THEME_COLOR } from "@/lib/theme-colors";
import "../globals.css";

const inter = Inter({
  subsets: ['latin'],
  display: 'swap',
  variable: '--font-inter'
});

// The mechanical dialect's numbers and micro labels (.ea-mech-micro /
// .ea-mech-readout, Nov 23 2026). Not preloaded: only the sport picker and
// the golf round read it, and both open after a tap.
const mono = JetBrains_Mono({
  subsets: ['latin'],
  weight: ['500', '700'],
  display: 'swap',
  preload: false,
  variable: '--font-mono-ea'
});

export const metadata: Metadata = {
  title: "Edge Athlete",
  description: "Connect athletes, clubs, leagues, and fans",
  // Absolute base for og/twitter image URLs. Swap NEXT_PUBLIC_APP_URL in
  // Vercel when the custom domain (edgeathlete.ca) goes live.
  metadataBase: new URL(process.env.NEXT_PUBLIC_APP_URL || 'https://edge-athlete.vercel.app'),
  openGraph: {
    title: 'Edge Athlete',
    description: 'Connect athletes, clubs, leagues, and fans',
    siteName: 'Edge Athlete',
    type: 'website',
    images: [{ url: '/og-image.png', width: 1200, height: 630, alt: 'Edge Athlete' }],
  },
  twitter: {
    card: 'summary_large_image',
    images: ['/og-image.png'],
  },
  // NOTE: `manifest` is deliberately NOT declared here. The manifest is
  // theme-aware (app/manifest.ts reads the ea-theme-resolved cookie), and a
  // manifest fetch omits credentials unless the link carries
  // crossorigin="use-credentials" — which the metadata API cannot express.
  // The link is hand-rendered in <head> below. Re-adding it here would emit a
  // SECOND, credential-less manifest link and quietly break the themed splash.
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "Edge Athlete",
  },
  icons: {
    icon: [
      { url: "/favicon-32.png", sizes: "32x32", type: "image/png" },
      { url: "/icon-192.png", sizes: "192x192", type: "image/png" },
    ],
    apple: "/apple-touch-icon.png",
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 5,
  viewportFit: 'cover',
  // Resize the layout viewport when the software keyboard opens (Android/
  // Chromium; iOS Safari ignores this — handled via visualViewport instead).
  interactiveWidget: 'resizes-content',
  // <meta name="color-scheme" content="light dark">: the app themes ITSELF
  // in both, so Samsung Internet's forced dark mode stands down (Chrome's
  // Auto Dark reads the `only` on :root in globals.css). The used scheme is
  // still the root's `color-scheme`, set per theme in globals.css.
  colorScheme: 'light dark',
  // Mobile browser chrome / status bar tint. These media variants are only
  // the SSR default — browsers evaluate them against the OS, not our
  // data-theme, so the theme script and useTheme overwrite BOTH metas with
  // the resolved colour (see src/lib/theme-colors.ts). Without that, a dark
  // app on a light-OS phone kept a violet bar above dark content.
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: THEME_COLOR.light },
    { media: '(prefers-color-scheme: dark)', color: THEME_COLOR.dark },
  ],
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // Per-request CSP nonce minted by the middleware (hardening round). Reading
  // headers() makes the root layout — and with it every page — DYNAMIC; the
  // deliberate trade for an enforced script-src (every document request
  // already transits the middleware's auth call, so nothing was truly
  // edge-cached before). Null on any path the middleware matcher skips.
  const nonce = (await headers()).get('x-nonce') ?? undefined;
  return (
    // suppressHydrationWarning is attribute-scoped to <html> only: the theme
    // script below stamps data-theme before React hydrates, and that delta
    // is expected, not a bug.
    <html lang="en" className={`${inter.variable} ${mono.variable}`} suppressHydrationWarning>
      <head>
        {/* BLOCKING on purpose — resolves the stored theme (the schedule
            included — and the default schedule when nothing is stored) and
            stamps <html> before first paint,
            so there is no flash of the wrong theme. Must stay ahead of any
            stylesheet-dependent paint; see src/lib/theme-script.ts. */}
        {/* Also blocking, and FIRST: installs the globals the iOS 15 floor lacks
            but Next's own client runtime calls bare (structuredClone). Must run
            before any chunk; see src/lib/floor-polyfills.ts. */}
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: FLOOR_POLYFILLS_SCRIPT }} />
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
        {/* use-credentials is load-bearing: without it the browser fetches the
            manifest without cookies, app/manifest.ts never sees the resolved
            theme, and every install gets the light splash. */}
        <link rel="manifest" href="/manifest.webmanifest" crossOrigin="use-credentials" />
      </head>
      <body className={`${inter.className} antialiased`}>
        <AuthProvider>
          <ThemeApplier />
          <UnitSystemApplier />
          <NotificationsProvider>
            <MessagesProvider>
              {/* The ONE Edit Profile pop-up, opened from anywhere over the
                  page the user is on (useEditProfile). */}
              <EditProfileProvider>
              {/* "Download the app": the install signals + the one guide,
                  for every page (the sign-in page included). */}
              <InstallAppProvider>
              {/* The live activity recording lives HERE, for the whole app
                  (the GPS watch, the wake lock, the device store) — the
                  recorder page is a view; leaving it changes nothing. */}
              <RecordingProvider>
              {/* Drafts: once per app open, Resume / Finish / Discard what is in progress. */}
              <ReopenPromptHost />
              {/* The resume pill: the way back into a workout, a recording or a
                  round in progress, on every page (sessions/pill.ts). Under a
                  Suspense: it reads the conversation param, as the tab bar does. */}
              <Suspense fallback={null}>
                <ResumePill />
              </Suspense>
              <ActingAsBanner />
              <TransferBanner />
              <DeletionScheduledBanner />
              <ModerationBanner />
              {children}
              {/* The phone tab bar (below lg) — the first app-wide chrome;
                  mounted once so it never remounts on navigation. */}
              <Suspense fallback={null}>
                <TabBar />
              </Suspense>
              {/* Phone notifications (248): the app icon's number follows the
                  bell; this device's subscription stays current. */}
              <PushHost />
              {/* The pulse's public change signal (301): the Live dot and the
                  badge move on a broadcast, not on a poll. */}
              <PulseHost />
              <SeenBeacon />
              <StaticCacheRegistrar />
              {/* Real-user page timings by build (305): one beacon per page view, nothing about the person. */}
              <PageTimingBeacon />
              {/* Offline: a calm banner; pollers pause (net/online.ts). */}
              <OfflineBanner />
              {/* Persistent chat dock (big screens; flag-gated internally).
                  Root-level = survives every client navigation untouched. */}
              <ChatDockMount />
              {/* One app-wide toast surface — every component's useToast()
                  renders here (per-page containers are gone) */}
              <GlobalToasts />
              </RecordingProvider>
              </InstallAppProvider>
              </EditProfileProvider>
            </MessagesProvider>
          </NotificationsProvider>
        </AuthProvider>
      </body>
    </html>
  );
}
