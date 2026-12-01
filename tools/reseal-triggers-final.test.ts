// After every migration, the two triggers 0351 redefined for key resealing must still carry its reseal
// conditions, with MI-1's additions on top (0424 rebuilds the account table, 0425 rebuilds the version trigger).
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';

const dir = resolve(import.meta.dirname, '../migrations');
const db = new DatabaseSync(':memory:');
for (const n of readdirSync(dir)
  .filter((f) => f.endsWith('.sql'))
  .sort())
  db.exec(readFileSync(resolve(dir, n), 'utf8'));
const trigger = (name: string): string =>
  (
    db
      .prepare('SELECT sql FROM sqlite_master WHERE type = ? AND name = ?')
      .get('trigger', name) as {
      sql: string;
    }
  ).sql.replace(/\s+/g, ' ');

describe('reseal triggers after every migration', () => {
  it('keeps 0351 on the account hmac trigger', () => {
    const sql = trigger('wallet_provider_accounts_hmac_immutable');
    expect(sql).toContain("m.place = 'wallet_provider_accounts' AND m.pk = NEW.id");
    expect(sql).toContain('m.ciphertext = NEW.hmac_ciphertext');
    expect(sql).toContain(
      'NEW.hmac_ciphertext IS NOT OLD.hmac_ciphertext AND NEW.hmac_ciphertext IS NOT NULL',
    );
    expect(sql).toContain('NEW.hmac_kek_version > OLD.hmac_kek_version');
    expect(sql).toContain(
      'NEW.hmac_wrapped_dek IS NOT OLD.hmac_wrapped_dek AND NEW.hmac_iv IS OLD.hmac_iv AND NEW.hmac_ciphertext IS OLD.hmac_ciphertext',
    );
  });

  it('keeps 0351 and adds MI-1 on the credential version trigger', () => {
    const sql = trigger('wallet_credential_versions_no_update');
    expect(sql).toContain("m.place = 'wallet_credential_versions' AND m.pk = NEW.id");
    expect(sql).toContain('m.ciphertext = NEW.ciphertext');
    expect(sql).toContain('NEW.iv IS NOT OLD.iv AND NEW.ciphertext IS NOT OLD.ciphertext');
    expect(sql).toContain('NEW.signer_ref IS OLD.signer_ref');
    expect(sql).toContain(
      'NEW.kek_version > OLD.kek_version AND NEW.wrapped_dek IS NOT OLD.wrapped_dek AND NEW.iv IS OLD.iv AND NEW.ciphertext IS OLD.ciphertext',
    );
    expect(sql).toContain('length(NEW.ciphertext) < length(OLD.ciphertext)');
  });
});
