import type { SignedUnit, UnitRequest } from '../../../shared/contracts/scan-unit-allocation.ts';
import { UNIT_KEY } from './journal.ts';
import { unitNamespace } from './unit-reader.ts';

export interface UnitInstall {
  id: string;
  request: UnitRequest;
  signer: CryptoKey;
  issuer: string;
  lease?: SignedUnit;
}

export interface UnitStorage {
  read(): Promise<UnitInstall | undefined>;
  stage(value: UnitInstall): Promise<void>;
  activate(value: UnitInstall, lease: SignedUnit): Promise<void>;
  remove(id: string): Promise<void>;
}

/** The pending reader key survives a lost reservation response. Never reset a journal head on replay. */
export function unitStorage(db: IDBDatabase): UnitStorage {
  function transact(change: (meta: IDBObjectStore, current?: UnitInstall) => boolean) {
    return new Promise<void>((resolve, reject) => {
      const tx = db.transaction('meta', 'readwrite', { durability: 'strict' });
      const meta = tx.objectStore('meta');
      const marker = meta.get(UNIT_KEY);
      marker.onsuccess = () => {
        if (!change(meta, marker.result?.v)) tx.abort();
      };
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error('Unit allocation changed'));
    });
  }
  return {
    read: () =>
      new Promise((resolve, reject) => {
        const marker = db.transaction('meta').objectStore('meta').get(UNIT_KEY);
        marker.onsuccess = () => resolve(marker.result?.v);
        marker.onerror = () => reject(marker.error ?? new Error('Unit storage unavailable'));
      }),
    stage: (value) =>
      transact((meta, current) => {
        if (current) return false;
        meta.add({ k: UNIT_KEY, v: value });
        return true;
      }),
    activate: (value, lease) =>
      transact((meta, current) => {
        const m = lease.manifest;
        if (current?.id !== value.id || current.lease) return false;
        meta.add({
          k: `journal:${unitNamespace(m.scannerId, m.id)}`,
          v: { generation: m.generation, sequence: 0, floor: m.issuedAt },
        });
        meta.put({ k: UNIT_KEY, v: { ...current, id: m.id, lease } });
        return true;
      }),
    remove: (id) =>
      transact((meta, current) => {
        if (!current) return true;
        if (current.id !== id || !current.lease) return false;
        meta.delete(UNIT_KEY);
        return true;
      }),
  };
}
