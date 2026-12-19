'use client';

import SiteSetup from '@/components/site-setup/SiteSetup';

// Thin wrapper — the five-step website setup lives in components/site-setup
// (Dec 19 2026). The console's Website section is its door for a golf
// organization; every other sport keeps the console's own card.
export default function OrgSiteSetupPage() {
  return <SiteSetup />;
}
