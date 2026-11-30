import { useDocumentTitle } from '../../lib/route-focus.tsx';
import { useScopeCrumb } from '../../lib/scope-context.ts';
import { Breadcrumbs, type Crumb } from '../../ui/index.ts';

/** A page wizard's trail: the frame draws the h1, so this is the header's crumbs and tab title. */
export function WizardCrumbs({ title, items }: { title: string; items: readonly Crumb[] }) {
  useDocumentTitle(title);
  const root = useScopeCrumb();
  const crumbs = root && items[0]?.label !== root.label ? [root, ...items] : items;
  return <Breadcrumbs items={crumbs} className="mb-3" />;
}
