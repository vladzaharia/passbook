import { createFileRoute } from '@tanstack/react-router';
import { CatalogIndexPage } from '../../../../admin/platform/catalog/catalog-index-page.tsx';

export const Route = createFileRoute('/admin/platform/catalog/')({
  component: CatalogIndexPage,
});
