export const POLARIS_TABS = ['overview', 'setup', 'groups', 'sync', 'activity'] as const;
export type PolarisTab = (typeof POLARIS_TABS)[number];
