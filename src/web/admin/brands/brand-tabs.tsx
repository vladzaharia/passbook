import type { ReactNode } from 'react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/web/ui/index.ts';

export type BrandTab = 'brand' | 'brands';

/** The organization's brand and channels, then Brands: one nav entry, two views. */
export function BrandTabs({
  tab,
  onTab,
  children,
}: {
  tab: BrandTab;
  onTab: (tab: BrandTab) => void;
  children: ReactNode;
}) {
  return (
    <Tabs value={tab} onValueChange={(v) => onTab(v === 'brands' ? 'brands' : 'brand')}>
      <TabsList aria-label="Brand views">
        <TabsTrigger value="brand">Organization</TabsTrigger>
        <TabsTrigger value="brands">Brands</TabsTrigger>
      </TabsList>
      <TabsContent value={tab}>{children}</TabsContent>
    </Tabs>
  );
}
