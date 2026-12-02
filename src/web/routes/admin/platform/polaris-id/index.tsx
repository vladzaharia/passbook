import { createFileRoute } from '@tanstack/react-router';
import {
  POLARIS_TABS,
  PolarisIdRoute,
  type PolarisTab,
} from '../../../../admin/polaris-id/page.tsx';

export const Route = createFileRoute('/admin/platform/polaris-id/')({
  validateSearch: (raw: Record<string, unknown>): { tab: PolarisTab } => ({
    tab: POLARIS_TABS.find((t) => t === raw.tab) ?? 'overview',
  }),
  component: PolarisIdRoute,
});
