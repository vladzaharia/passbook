import { approveAppleRelease } from '../passes/apple-release-test-fixtures.ts';
import type { Kit } from '../passes/pass-test-fixtures.ts';

/** Publish scoped Apple heads, including a new generation when a head already exists. */
export async function approveScanReleases(
  kit: Kit,
  templateId: string,
  options: {
    orgId?: string;
    version?: string;
    modes?: readonly ('live' | 'test')[];
    db?: D1Database;
  } = {},
) {
  const version = options.version ?? (await kit.registry.resolve(templateId)).version;
  for (const mode of options.modes ?? ['live', 'test']) {
    await approveAppleRelease(kit, {
      templateId,
      orgId: options.orgId ?? kit.org.id,
      mode,
      version,
      db: options.db,
    });
  }
}
