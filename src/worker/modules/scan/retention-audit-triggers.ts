// The retention tables' guards are triggers, and a writer with DDL can drop one, act, and put it back. Each run
// first compares the triggers SQLite holds with the ones the migrations create, by name and exact SQL text.
import { SCAN_RETENTION_AUDIT_COPY } from '../../../shared/copy/scan-retention-audit.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { emailPlatformAdmins } from '../identities/alerts.ts';
import { retentionTriggers } from './repo-retention-audit.ts';

/**
 * SHA-256 of each trigger's SQL exactly as SQLite stores it, as the migrations leave it. `retention-audit-triggers.test.ts` reads
 * the migrated test database and fails when a migration changes one of them, with the map to paste here.
 */
export const RETENTION_TRIGGERS: Readonly<Record<string, string>> = {
  scan_retention_capture_exit_gates:
    '3eb4d4b39210c97cb2af08c4a50373e4fc46117c37d08ff02b78dbf5e8a4db32',
  scan_retention_capture_gates: 'a22856deb70541d8a5be9a233fd34e94aba4a058d59c61b97987c1310be30dfb',
  scan_retention_checkpoints_append_only:
    '3e31c8006bb93a0fc9674d8426700a1675a37cb3a6bb40d83d2dffec1ea1c18a',
  scan_retention_checkpoints_insert_guard:
    '47013f01f1a5542b88a71e83e26f08a2e3a22b3a9b2bd15dec734ae78dc2b245',
  scan_retention_checkpoints_no_delete:
    '5abadfdd435e5f251376b44f74c000b503715459a0838ab7f20696d7d6ea0166',
  scan_retention_delete_intents_developer_no_live:
    '22b2367dcf73c152b397970c8aa23bd0e6a575286fd0b5cad05a68dffefbadc8',
  scan_retention_event_changed: '5df8f10cb38f1457545b940f5d2918a56ce77f3f02197f30524d190a2ed4b8e6',
  scan_retention_event_duplicate:
    'b92b09a5e685174399866e805c6a7335f3752b00465edb550c04ce737fc0641e',
  scan_retention_event_transitions_developer_no_live:
    '217242c8bb70ea87515cc3c09de6082d228c6ac6dc67bcc6972ee27e84d37b5d',
  scan_retention_immutable: '3e022101760a221d1353664e685a7958b6ff67557149e18b81ae922f73f687a2',
  scan_retention_insert_guard: '78605fa057ebc46824e13052529708ccdefad9052362d5d7c48068041a3d5d6b',
  scan_retention_no_direct_delete:
    '776b5588a20a85166f2a2f4431e01bab7549803fbbc5f5353e7ca5a040e29234',
  scan_retention_pass_delete: '709f52438a9227bc5a5b678c45965caf67a84e491104ac412e3e7a4f5f1cea3f',
  scan_retention_pass_scope_changed:
    '652f9c5f2edcc35fc9fdc8d20af439e9d21fa73e277e2620cb593fcf5a9ebbaa',
  scan_retention_proofs_developer_no_live:
    'ded7c395470c94e849acb039bb3982d4b6f40572bc0dbd5dcee484be5db3afac',
  scan_retention_purged_append_only:
    '4c363274336f2c21968946c778efaaba55256b4676211bfacd11c02a60a1e105',
  scan_retention_purged_insert_guard:
    '2312c3a55eb596e6e30d54e59de323e4e60dc2706a97f6ff2b1812447e0b0186',
  scan_retention_purged_no_delete:
    'c1387f43f6e68a80ba97bcff184983b87eedfea460fb8fafdd25219c4fe041de',
  scan_retention_purges_append_only:
    '04272f4df954770d9ca65c643493911ec1d991bbbb46773dc1d1600e9468d580',
  scan_retention_purges_insert_guard:
    '815c86787efab3fdc78fe30d295ee6d078d4fa5d312ad33fd4f93c69833983a1',
  scan_retention_purges_no_delete:
    'e5bdb7a6873205ff3195930439512a22527c1098832dfff96ea59bfb6105b0c3',
  scan_retention_quarantine: '408862bb546326f4a0a7a17d89ac6bb604c316389ca66624558f7ec6b3258463',
  scan_retention_scan_changed: 'a0d0c16fc2b3bac78da8b351ab55200718d809d8ce2c5c4234a75ccb1de403ee',
  scan_retention_seals_append_only:
    'bb14facb57ccfd34e031bd6c5b0aa86ea6e080316685285060374c88a6ceea29',
  scan_retention_seals_insert_guard:
    '66f358e921870084ef7a8df232e6128acf79a9574d084249173a832a9dc01c60',
  scan_retention_seals_purge_only:
    '2f4ce114597e46b66cb9c667715f3cb7d9a36bf716a468dba9aff48eff66df40',
  scan_retention_transition_bind:
    '7548cb0ed846c175f175d0f83d850210c374ba0672afbe3edf56d135795a8cf8',
  scan_retention_transition_finalize:
    'dd0b2f8c737c24eb1a28d4338479a84821c3e707d995696f02be2dc27fdaafc0',
  scan_retention_transition_immutable:
    '3cb3f53198a3dbafb9311c02438033471556ab0129e44bb21a9cc653f24fd923',
  scan_retention_transition_insert:
    '481119e5ab76a7a17561964f25057a7e71e02e84f3dc8886d8592de2f7466028',
  scan_retention_transition_insert_guard:
    '16d4c8d57fded06c02e0d248f3e871e727b99f011c9494266721e520b3fd26f6',
  scan_retention_transition_no_direct_delete:
    'c0cbc384d04166a7b5e608451004cd9627c0e7c5bef8a93c121398d64b9584f8',
  scan_retention_transition_removed:
    '73e56d1d2e3c5df30b2ac1247b43a0e17863455658b7465000f755a3a11963ec',
  scan_retention_unsigned_transition_changed:
    'f5506207808692a1b193dbf3b3d287272cf11f0f692e12141df9b484a2421c86',
};

const sha256 = async (text: string): Promise<string> =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');

/** The retention triggers in the database, by name, hashed as `RETENTION_TRIGGERS` holds them. */
export async function liveTriggerHashes(db: D1Database): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const t of await retentionTriggers(db)) out[t.name] = await sha256(t.sql);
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
