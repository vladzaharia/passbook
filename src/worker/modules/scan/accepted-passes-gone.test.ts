import { describe, expect, it, vi } from 'vitest';
import { NotFoundError } from '../../platform/errors.ts';
import { acceptedPassesFor } from './accepted-passes.ts';
import type { ScanActor } from './actor.ts';
import { setupScanKit } from './test-kit.ts';

// The stamps are read first; the template is gone by the time it resolves: the one path to a skip.
const gone = vi.hoisted(() => ({ id: '' }));
vi.mock('../passes/builder.ts', async (original) => {
  const real = await original<typeof import('../passes/builder.ts')>();
  return {
    ...real,
    resolveTemplate: async (...args: Parameters<typeof real.resolveTemplate>) => {
      if (args[2] === gone.id) throw new NotFoundError('Template not found.', 'TEMPLATE_NOT_FOUND');
      return real.resolveTemplate(...args);
    },
  };
});

const ACTIONS = [{ id: 'enter', label: 'Check in', kind: 'check_in' as const }];

describe('accepted passes: a template deleted mid-read', () => {
  it('is skipped and logged as gone, and the others are served', async () => {
    const kit = await setupScanKit();
    const lost = await kit.scanTemplate('Gone', { actions: ACTIONS });
    const fine = await kit.scanTemplate('Fine', { actions: ACTIONS });
    gone.id = lost;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const feed = await acceptedPassesFor(kit.ctx, {
      orgId: kit.org.id,
      mode: 'live',
      templateIds: [fine, lost],
    } as ScanActor);
    const logged = warn.mock.calls.map((c) => String(c[0])).join('\n');
    warn.mockRestore();
    expect(feed.templates.map((t) => t.id)).toEqual([fine]);
    expect(logged).toContain('scan.accepted.template_skipped');
    expect(logged).toContain('ACCEPTED_TEMPLATE_GONE');
  });
});
