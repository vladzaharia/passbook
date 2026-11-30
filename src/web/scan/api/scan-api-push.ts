import type { z } from 'zod';
import {
  ScanPushStateSchema,
  type ScanPushSubscribeSchema,
} from '../../../shared/contracts/scan-push.ts';
import type { Call, ScanRequest } from './scan-api-support.ts';

/** This device's Web Push subscription for the signed-in person. */
export function pushCalls(request: ScanRequest) {
  return {
    pushState: (call?: Call) => request('GET', '/push', ScanPushStateSchema, undefined, call),
    pushSubscribe: (body: z.infer<typeof ScanPushSubscribeSchema>, call?: Call) =>
      request('PUT', '/push', ScanPushStateSchema, body, call),
    pushUnsubscribe: (call?: Call) =>
      request('DELETE', '/push', ScanPushStateSchema, undefined, call),
  };
}
