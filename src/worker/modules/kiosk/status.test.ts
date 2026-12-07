import { beforeEach, describe, expect, it, vi } from 'vitest';
import { run } from '../../platform/db.ts';
import type { ScanningSessionRow } from '../scan/repo-scanning-sessions.ts';
import { type ScanKit, setupScanKit } from '../scan/test-kit.ts';
import { kioskStatus } from './status.ts';

let kit: ScanKit;
beforeEach(async () => {
  kit = await setupScanKit();
});

describe('kiosk status reader', () => {
  it('logs a stored reader that is not valid and reports none', async () => {
    const id = kit.fx.ids.id();
    await run(
      kit.env.DB,
      `INSERT INTO scan_kiosk_status (scanner_id, org_id, mode, screen, camera, nfc_reader, at)
       VALUES (?, ?, 'live', 'home', 'available', '{not json', 1)`,
      [id, kit.org.id],
    );
    const warn = vi.spyOn(kit.ctx.log, 'warn');
    const session = { org_id: kit.org.id, mode: 'live', time_zone: 'UTC' } as ScanningSessionRow;
    const status = await kioskStatus(kit.ctx, session, id);
    expect(status.nfcReader).toBeNull();
    expect(warn).toHaveBeenCalledWith(
      'kiosk.status.reader_invalid',
      expect.objectContaining({ code: 'KIOSK_STATUS_READER_INVALID' }),
    );
  });
});
