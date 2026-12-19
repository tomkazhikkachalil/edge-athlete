'use client';

import SiteAdminLists from '@/components/site-admin/SiteAdminLists';

// Thin wrapper — site admin, Lists, lives in components/site-admin (Dec 19
// 2026): messages from the site, requests to join and sign ups, with filters
// and a download.
export default function OrgSiteAdminListsPage() {
  return <SiteAdminLists />;
}
