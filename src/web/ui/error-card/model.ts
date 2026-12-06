export * from '@/shared/error-card-model.ts';

/** The build id the Worker put in the page, or ''. */
export function readBuildId(doc: Document = document): string {
  return doc.querySelector('meta[name="passbook-build"]')?.getAttribute('content') ?? '';
}
