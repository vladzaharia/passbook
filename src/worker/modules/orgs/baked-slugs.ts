import { bakedTemplates } from '../../../generated/baked-templates.ts';

/** Slugs of the organizations the baked templates belong to. */
export const BAKED_ORG_SLUGS: ReadonlySet<string> = new Set(
  bakedTemplates.flatMap((t) => (t.org ? [t.org.slug] : [])),
);
