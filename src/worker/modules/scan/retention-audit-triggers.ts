// The retention tables' guards are triggers, and a writer with DDL can drop one, act, and put it back. Each run
// first compares the triggers SQLite holds with the ones the migrations create, by name and normalised SQL.
import { SCAN_RETENTION_AUDIT_COPY } from '../../../shared/copy/scan-retention-audit.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { emailPlatformAdmins } from '../identities/alerts.ts';
import { retentionTriggers } from './repo-retention-audit.ts';

/**
 * SHA-256 of each trigger's normalised SQL, as the migrations leave it. `retention-audit-triggers.test.ts` reads
 * the migrated test database and fails when a migration changes one of them, with the map to paste here.
 */
export const RETENTION_TRIGGERS: Readonly<Record<string, string>> = {
  scan_retention_capture_exit_gates:
    '029b427f75d5de2fbe59fb8d4f45712008b83ec45d1bdbac61091ecdd42d3495',
  scan_retention_capture_gates: 'c346bfb58ae03098d435795cb574f4b7c57c1542bcafef76fec5e6dfbfbf1165',
  scan_retention_checkpoints_append_only:
    'bb69a8768df8e464a2998c7c67dc8624d38396bb8d10db8ca21c72ff68e16405',
  scan_retention_checkpoints_insert_guard:
    '7811b1285e42a2c14f249d707954fefa33667057f27fc1d59b3e77ee27d70cda',
  scan_retention_checkpoints_no_delete:
    'dec911d1fb10b029ebc36d41c5af5bbd2bd5fde17418f2d4bdb46b40326176c4',
  scan_retention_delete_intents_developer_no_live:
    '168d6101469d08c6458370fcef329d2403fb178469115e79655e4242f235cf57',
  scan_retention_event_changed: 'e8351633106c3de867dfee6a90b1ab0e57f4eefa608e2dc495cebe4aecddf93b',
  scan_retention_event_duplicate:
    '4cb43114adb13ace1f7ca02ee4ed5c0665097a6fc269fdbf7f1dedf3a5fce63d',
  scan_retention_event_transitions_developer_no_live:
    '749bcdc9705fa8235e223c4b60b82aacb65e1c2383cfdd640d2e0d60ad287525',
  scan_retention_immutable: '2100360aad92e3fec70f0e1811010a56bb826f55bbf1b7ffd44c83a3bf503ce7',
  scan_retention_insert_guard: 'f96631f0a942fccffd8d820b1cb5722b9db57f4ed998cebe51c8d7ee6190d458',
  scan_retention_no_direct_delete:
    '469d9909dab2a56f076290b91e4113edf85ab4179969018946ebb1902d1cf8e2',
  scan_retention_pass_delete: '54bb04d3655da9ebfd482649c30072e3a7e2a463c3e1476dbbc59159ee53fe70',
  scan_retention_pass_scope_changed:
    '00f6317b1260b199c6f7b85091eef8fd128dcb0b6fd2743577268bfa810f0c23',
  scan_retention_proofs_developer_no_live:
    'a20ab3b905c7de36fdf6128fbde0eba37dc476fcf5e57d660655f885aee1b4b2',
  scan_retention_purged_append_only:
    '1296c8c52d44fc6067d48bdfefd279db1ae80b0c8d8eda4831ab8131518218d3',
  scan_retention_purged_insert_guard:
    '3afc394a2d15b677b2d47ed3986b379ac519849507a7af07d5c8207693ce5c1c',
  scan_retention_purged_no_delete:
    'ecf1a9077bd28b20d6381d6448051989144c1d744187ae2f809a82636176d22c',
  scan_retention_purges_append_only:
    '9b65967a9c2a7b6ec3ebdc59a63a840c71b79c150e20d0c30f126d69ab547d88',
  scan_retention_purges_insert_guard:
    '15e1383c9df7b15d421f71097f00e3bc83de052a049e6a5e2aa5a4ab2f6c8462',
  scan_retention_purges_no_delete:
    'adb9a99614d9d4ad7973b5f0b55f654baf45cf6cb5949e806ee312967a143a84',
  scan_retention_quarantine: 'b04670f4c0081972198314825fb015282328654af51d936fba59e9ef3097a191',
  scan_retention_scan_changed: '00fcefd61caa264e36e6f03e8b21ea48b20690a4c4dfd783fd5b78e75992c22c',
  scan_retention_seals_append_only:
    '1160a5259f6a94dd1ae0b4aabcd41312327ba6bd72b5d17eb1ccdc74ca9912ee',
  scan_retention_seals_insert_guard:
    'ecf7326408010e06b9fd5a99cb4e35cebbf71003c46497643568cce62066baf4',
  scan_retention_seals_purge_only:
    '7cb93fd3beed8a4303aa43401c13a40e8305b6b882ed3d603a08640846665c78',
  scan_retention_transition_bind:
    '5bb9ab21caec440052a26d09cbe1969a9f104fb95cc48e12d1833e172522300c',
  scan_retention_transition_finalize:
    '337e833d37e2820b1d6de6fd44f7f14e76172df8fcc2b98b86699fe84ef1f2dc',
  scan_retention_transition_immutable:
    '918d800386f086cf90f92d30856c92086349ae8ed504bfc01a84804274b54ad7',
  scan_retention_transition_insert:
    'e74038c4b5007897bc6e9e11a1c4c89195f691901613df13786b5c6e4890bd26',
  scan_retention_transition_insert_guard:
    'd389ad4c455c5c44c208e1908f97a19272ae915c0c1b2db57238da9864090038',
  scan_retention_transition_no_direct_delete:
    'a1828933aa7177503551db5c42c8d421cfd61668ff813ead6c3749c149f4b11f',
  scan_retention_transition_removed:
    'c2a53d8f71b444d9c1eed600b3781a7bd16537e4e69bbe7f1518d7497427a6ea',
  scan_retention_unsigned_transition_changed:
    '4ab58afe47c6c48861edb39670d861fb3c225f1bb66c062c9adc3033b447019f',
};

/** The SQL without comments, with each run of whitespace one space. */
export const normaliseTriggerSql = (sql: string): string =>
  sql
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/--[^\n]*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const sha256 = async (text: string): Promise<string> =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');

/** The retention triggers in the database, by name, hashed as `RETENTION_TRIGGERS` holds them. */
export async function liveTriggerHashes(db: D1Database): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const t of await retentionTriggers(db))
    out[t.name] = await sha256(normaliseTriggerSql(t.sql));
  return out;
}

export interface TriggerDrift {
  missing: string[];
  extra: string[];
  altered: string[];
}

/** Compares the database's retention triggers with the migrations'. Any difference is logged and mailed. */
export async function checkRetentionTriggers(ctx: ServiceContext): Promise<TriggerDrift> {
  const live = await liveTriggerHashes(ctx.env.DB);
  const drift: TriggerDrift = {
    missing: Object.keys(RETENTION_TRIGGERS).filter((n) => !(n in live)),
    extra: Object.keys(live).filter((n) => !(n in RETENTION_TRIGGERS)),
    altered: Object.keys(live).filter(
      (n) => n in RETENTION_TRIGGERS && RETENTION_TRIGGERS[n] !== live[n],
    ),
  };
  if (drift.missing.length + drift.extra.length + drift.altered.length > 0) {
    ctx.log.error('scan.retention_audit_triggers', { code: 'SCAN_RETENTION_TRIGGERS', ...drift });
    await emailPlatformAdmins(
      ctx,
      SCAN_RETENTION_AUDIT_COPY.triggersSubject,
      SCAN_RETENTION_AUDIT_COPY.triggersBody(drift),
    );
  }
  return drift;
}
