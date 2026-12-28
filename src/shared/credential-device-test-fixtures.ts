import type { z } from 'zod';
import type { TagRead } from './contracts/nfc-tag-read.ts';
import type {
  ScanBatchRequestSchema,
  ScanBatchResultSchema,
  ScanRosterSchema,
} from './contracts/scan-session.ts';

/** Test boundary between the browser's DOM build and the Worker's D1 build. */
export type DeviceCapture = (input: {
  scope: { scannerId: string; orgId: string; scopeKey: string };
  page: z.infer<typeof ScanRosterSchema>;
  readback: TagRead;
  id: string;
  clock(): number;
  batch(
    body: z.infer<typeof ScanBatchRequestSchema>,
  ): Promise<z.infer<typeof ScanBatchResultSchema>>;
}) => Promise<void>;
