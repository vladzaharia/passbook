import {
  SignedUnitSchema,
  type UnitClose,
  UnitCloseResultSchema,
  type UnitRequest,
} from '../../../shared/contracts/scan-unit-allocation.ts';
import type { ScanRequest } from './scan-api-support.ts';

export function unitCalls(request: ScanRequest) {
  return {
    reserveUnit: (body: UnitRequest) =>
      request('POST', '/unit-allocations', SignedUnitSchema, body, { sensitive: true }),
    closeUnit: (body: UnitClose) =>
      request('POST', '/unit-allocations/close', UnitCloseResultSchema, body, { sensitive: true }),
  };
}
