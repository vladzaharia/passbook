import { describe, expect, it } from 'vitest';
import { makeEnv } from '../../../../test/helpers/env.ts';
import { first } from '../../platform/db.ts';
import { createDetachedContext } from '../../platform/service-context.ts';
import { auditEffect } from './effects.ts';

describe('auditEffect', () => {
  it('stores a digest, never the raw subject, when no user is linked', async () => {
    const env = await makeEnv();
    const ctx = createDetachedContext(env);
    const subject = 'polaris-subject-raw-123';
    await auditEffect(ctx, 'idp.test_effect', { subject, userId: null }, {});
    const row = await first<{ target_id: string; detail: string }>(
      env.DB,
      "SELECT target_id, detail FROM audit_log WHERE action = 'idp.test_effect' AND target_type = 'idp_subject'",
    );
    expect(row?.target_id).toMatch(/^[0-9a-f]{32}$/);
    expect(JSON.stringify(row)).not.toContain(subject);
  });

  it('names the user id when one is linked', async () => {
    const env = await makeEnv();
    const ctx = createDetachedContext(env);
    await auditEffect(ctx, 'idp.test_linked', { subject: 's-1', userId: 'u-1' }, {});
    const row = await first<{ target_type: string; target_id: string }>(
      env.DB,
      "SELECT target_type, target_id FROM audit_log WHERE action = 'idp.test_linked'",
    );
    expect(row).toEqual({ target_type: 'user', target_id: 'u-1' });
  });
});
