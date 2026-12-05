// The retention tables' guards are triggers and constraints, and a writer with DDL can drop one, act, and put it back.
// Each run first compares the retention tables, indexes and triggers SQLite holds with the ones the migrations create,
// by name, type and exact SQL text.
import { SCAN_RETENTION_AUDIT_COPY } from '../../../shared/copy/scan-retention-audit.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { emailPlatformAdmins } from '../identities/alerts.ts';
import { retentionSchema } from './repo-retention-audit.ts';

/**
 * SHA-256 of `<type>\n<sql>` for each retention table, index and trigger, with the SQL exactly as SQLite stores it after the
 * migrations (empty for an automatic index). `retention-audit-triggers.test.ts` reads the migrated test database and fails
 * when a migration changes one of them, with the map to paste here.
 */
export const RETENTION_SCHEMA: Readonly<Record<string, string>> = {
  scan_retention_capture_exit_gates:
    '7be4e06439dd43edacb5484b346be3c0d505c72540d1c85d80a504260da2b7f8',
  scan_retention_capture_gates: '9aa9c1297240a5a018b1c2b604fcd694321a5ca359a60c75470effbe80bf5119',
  scan_retention_checkpoints: 'd68bc859e60895c7b5e73c59945abbf9dbe4824ab734efa62b1b9d31f108dab8',
  scan_retention_checkpoints_append_only:
    'bba66158cc398802cc1ab053df15a74e77db86baf5b7796c2ba47a40540c1ed2',
  scan_retention_checkpoints_insert_guard:
    '15b7d1c5d8e3b7e7449fbc0729af647e9f89b58515c42c4d513754adca4bdf31',
  scan_retention_checkpoints_no_delete:
    '2f28ac2cb737fd788c0f60d52f6491b1e6007e441863bba6c89c6f4c558b04bf',
  scan_retention_delete_intent_ref:
    '4e8f873c082ad5f5762d9de65fca1873cb34bcd665d50d09950711728f6d9f27',
  scan_retention_delete_intents: '048d21b8f4dcd1d80c2201d35c639e96cd55bd59a21ba368ec3f4396361c7d5f',
  scan_retention_delete_intents_developer_no_live:
    'c10b814ffeab6d144fe15389cadf16a69b7494285420891499a7e3679f75adbc',
  scan_retention_event_changed: 'e7bfa3bd509e16cbb7fb346ab6942d42b4de5487f3adf8b3c97f120f31d9c78b',
  scan_retention_event_duplicate:
    'b0c5be015a83058f5b5dbfa77dd22e606666db62999f04ec3076d0980844c64b',
  scan_retention_event_transitions:
    '47e74a35585b86c98f605fb6e7c9bef3eac775c26bed112ab11c546d2716ed9d',
  scan_retention_event_transitions_developer_no_live:
    'f9b8db0d57a5ece46380c60b7d32a453520374eca28c12b0ee2f8525ac3bd025',
  scan_retention_immutable: '280ae607b89e317f36c6e8519e690139393e89e4554d56bc38676b57aae5f5f4',
  scan_retention_insert_guard: '6f33c7f86eb8fcd47a1ed5ba129731704ccfbbf89e94b8690b7c239b68c340ee',
  scan_retention_no_direct_delete:
    'cb072d05b104e6312f3a25817748baf307e4fb2ae3c88e6c8b8ff6d1625a8da0',
  scan_retention_pass_delete: '7ae38cec69ccbe16177f2211858c167a37f8ce45ce0401f79328e6dbc6a666ff',
  scan_retention_pass_scope_changed:
    'd3df257895551e812fea14ffa4c52a1686ebfb871ebb7bc4f77ab6e563db89c0',
  scan_retention_proofs: 'da9f1c696d19e8e039e72a6ede0e7cd28f05a62f9b8515375daaa1bf558837a0',
  scan_retention_proofs_developer_no_live:
    '5ed1fb82dd25f31643bc0a5760453b1cdece7e716266e0b273484edc0a4c1aff',
  scan_retention_purged: '623af8f51280eea31dc2d5d32c5cf945c47e56cc0bbc8a995f2c24a5f94370f3',
  scan_retention_purged_append_only:
    '05924445207dd0f3089fdee3df9c5b6839e41c394993f948c8b8b2a243d995c0',
  scan_retention_purged_insert_guard:
    'c6d5c5cfd6eaa48f34efd800dda3f70175457dde7505eb9ab4ec412a1134d8d7',
  scan_retention_purged_n: '9ca251084744e0f85eac4e9539f51204cac214ff5162738e6f8a6270dc2c250d',
  scan_retention_purged_no_delete:
    'eb135ff253274796b006b3842a81f3f0b5eecc8fa0e5ed0066a65892963d1795',
  scan_retention_purges: '3c84216ec0132bad2c5eed9f3730f8dcc8802a5ed548aa2c1306811a6f0fdeda',
  scan_retention_purges_append_only:
    '83693e743800fb6c27b985f51b8af7ba2b1928892d29b1c2402c95085c1ac2e7',
  scan_retention_purges_insert_guard:
    'a1383474da0a02ffc42ae370525287c2a85f3d8ee134577506a637ae28e6f223',
  scan_retention_purges_no_delete:
    'cc360e080b320a008873a579acd7771074874b64e392cc44b37ed6dd16d8b66b',
  scan_retention_quarantine: '3ab0c3c126f1355542385a954fc4e7448c88fc1e00bfd0ea34fc7af408c5f596',
  scan_retention_scan_changed: '32190e60a52205e873b0d34ea418a0f5ef5276bbf446e9adaf649d0c121dd02b',
  scan_retention_scope: '55d677387508b6f5bc62186d727c14da198b485481b92042ed54828535882e9b',
  scan_retention_seals: '39c06c25b8d9c3883c2ca27f7b9cdf4b8e801dc90b8a667f7237c2835532db50',
  scan_retention_seals_append_only:
    '33798237dd84ed6e31cee8c75d67ccb0e6037cf257cf3a83d4a1aca4b938bb68',
  scan_retention_seals_insert_guard:
    '66af5b8fec1ac756a2d645c8adde7058bb21285d8faf3c2fc7949c9b170e67a1',
  scan_retention_seals_purge_only:
    'bce15a8a5004ad961cf43ce5b2d7fb957a24078e3a0bb16420abd53d4d53cb62',
  scan_retention_seals_scope: '79f9c84357e9be9e0b1e5ef56b045ea0980b04364aa5e49f9243c6e9a5b0ef47',
  scan_retention_transition_bind:
    'ce3c8b543c492636d5d31059ac59e844084b0b6bd20b61c6b7d3410672618ecf',
  scan_retention_transition_finalize:
    '31fd9a0f9f82d8956abc3051d7d35260282378ca019729a0df40c33d80948eb4',
  scan_retention_transition_immutable:
    'f3b41efc2580b01f0c6b1952aaa618fdc14d6359e1dfeac8f3ca3df1c951fb3f',
  scan_retention_transition_insert:
    '4886d413f49b67ec7aec3bb7092e7a8d51b5e4ff80fafeca45cdf20ba1b83386',
  scan_retention_transition_insert_guard:
    'b4c4ba22723501064cf76490a03b064b2e36f6177404bc10a7ad83c696539255',
  scan_retention_transition_no_direct_delete:
    'fcfcd3fdf8ef03f0c4ddbe3d05a6d12ca0c170d1585cb724c1ade2db17a1bdd4',
  scan_retention_transition_removed:
    'f0560eef37903dbdda467974f8a292c8d3c2fc044e0c551f4691f883817b9d4c',
  scan_retention_transition_scope:
    '0c169f79a02b80c0eb4d5187ba391e3d14de4429a98dc011673f1bb83fb78f59',
  scan_retention_unsigned_transition_changed:
    '1047064ba0475bfa1fd2777d06020631292e15de7b0abeaf7f3f8a796fbdd21d',
  sqlite_autoindex_scan_retention_checkpoints_1:
    'f816b480f87144ec4de5862adf028ff66cc6964250325d53fd22bf8922824b6f',
  sqlite_autoindex_scan_retention_delete_intents_1:
    'f816b480f87144ec4de5862adf028ff66cc6964250325d53fd22bf8922824b6f',
  sqlite_autoindex_scan_retention_event_transitions_1:
    'f816b480f87144ec4de5862adf028ff66cc6964250325d53fd22bf8922824b6f',
  sqlite_autoindex_scan_retention_proofs_1:
    'f816b480f87144ec4de5862adf028ff66cc6964250325d53fd22bf8922824b6f',
  sqlite_autoindex_scan_retention_proofs_2:
    'f816b480f87144ec4de5862adf028ff66cc6964250325d53fd22bf8922824b6f',
  sqlite_autoindex_scan_retention_purges_1:
    'f816b480f87144ec4de5862adf028ff66cc6964250325d53fd22bf8922824b6f',
  sqlite_autoindex_scan_retention_seals_1:
    'f816b480f87144ec4de5862adf028ff66cc6964250325d53fd22bf8922824b6f',
  scan_retention_purges_developer_no_live:
    '04ca5b52979822f86f221cbd32db4bbe69c1042ab72d15406591c929df4118ed',
  scan_retention_seals_developer_no_live:
    'c9b9341a9293313f4a53ea5f7a1c213a9de0e1268df709cd06aff734a21cd3b1',
};

const sha256 = async (text: string): Promise<string> =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');

/** The retention tables, indexes and triggers in the database, by name, hashed as `RETENTION_SCHEMA` holds them. */
export async function liveSchemaHashes(db: D1Database): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const t of await retentionSchema(db))
    out[t.name] = await sha256(`${t.type}\n${t.sql ?? ''}`);
  return out;
}

export interface TriggerDrift {
  missing: string[];
  extra: string[];
  altered: string[];
}

/** Compares the database's retention schema with the migrations'. Any difference is logged and mailed. */
export async function checkRetentionTriggers(ctx: ServiceContext): Promise<TriggerDrift> {
  const live = await liveSchemaHashes(ctx.env.DB);
  const drift: TriggerDrift = {
    missing: Object.keys(RETENTION_SCHEMA).filter((n) => !(n in live)),
    extra: Object.keys(live).filter((n) => !(n in RETENTION_SCHEMA)),
    altered: Object.keys(live).filter(
      (n) => n in RETENTION_SCHEMA && RETENTION_SCHEMA[n] !== live[n],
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
