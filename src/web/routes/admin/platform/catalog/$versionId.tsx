import { createFileRoute } from '@tanstack/react-router';
import { CatalogFeaturesPage } from '../../../../admin/platform/catalog/catalog-features-page.tsx';

export const Route = createFileRoute('/admin/platform/catalog/$versionId')({
  component: function CatalogVersionRoute() {
    const { versionId } = Route.useParams();
    return <CatalogFeaturesPage versionId={Number(versionId)} />;
  },
});
