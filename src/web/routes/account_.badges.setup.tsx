import { createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';
import { BadgeSetupPage } from '../portal/badge-setup/badge-setup-page.tsx';

export const Route = createFileRoute('/account_/badges/setup')({
  validateSearch: z.object({ badge: z.uuid() }),
  component: function BadgeSetupRoute() {
    const { badge } = Route.useSearch();
    return <BadgeSetupPage badgeId={badge} />;
  },
});
