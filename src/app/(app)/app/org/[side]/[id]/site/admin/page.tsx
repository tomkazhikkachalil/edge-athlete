'use client';

import SiteAdminHome from '@/components/site-admin/SiteAdminHome';

// Thin wrapper — site admin, Home, lives in components/site-admin (Dec 19
// 2026): what waits for the people who run the site, in one place. Its door
// is the console's Website section.
export default function OrgSiteAdminPage() {
  return <SiteAdminHome />;
}
