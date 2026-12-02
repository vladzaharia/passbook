import { createFileRoute } from '@tanstack/react-router';
import { PolarisIdRoute } from '../../../../admin/polaris-id/page.tsx';
import { POLARIS_TABS, type PolarisTab } from '../../../../admin/polaris-id/tabs.ts';

export const Route = createFileRoute('/admin/platform/polaris-id/')({
  validateSearch: (raw: Record<string, unknown>): { tab: PolarisTab } => ({
    tab: POLARIS_TABS.find((t) => t === raw.tab) ?? 'overview',
  }),
  component: PolarisIdRoute,
});
