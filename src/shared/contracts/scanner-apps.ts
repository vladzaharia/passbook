import { z } from 'zod';

export const ScannerAppSchema = z.object({
  platform: z.enum(['ios', 'android']),
  kind: z.enum(['installPage', 'altstore', 'fdroid', 'testflight', 'play']),
  label: z.string(),
  url: z.string(),
  availability: z.enum(['public', 'invite', 'sideload']),
});
export type ScannerApp = z.infer<typeof ScannerAppSchema>;

export const ScannerAppListSchema = z.object({
  ios: z.array(ScannerAppSchema),
  android: z.array(ScannerAppSchema),
});
export type ScannerAppList = z.infer<typeof ScannerAppListSchema>;
