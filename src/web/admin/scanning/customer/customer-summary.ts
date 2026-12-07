import {
  CUSTOMER_ROUTE_NAMES,
  CUSTOMER_VERDICT_STYLE_NAMES,
  CUSTOMER_SUMMARY_COPY as T,
} from '@/shared/copy/scan-customer.ts';
import { asRecord } from './draft.ts';

/** The one line shown while a group is inherited: what it resolves to. */
export function summaryOf(key: string, value: unknown): string {
  const v = asRecord(value);
  switch (key) {
    case 'modules': {
      const on = Array.isArray(value) ? value.filter((m) => asRecord(m).on === true).length : 0;
      return on === 0 ? T.none : T.modulesOn.replace('{n}', String(on));
    }
    case 'verdict': {
      const style = typeof v.style === 'string' ? v.style : 'v1';
      return (CUSTOMER_VERDICT_STYLE_NAMES as Record<string, string>)[style] ?? style;
    }
    case 'words': {
      const words = Object.values(v).filter((w) => typeof w === 'string' && w);
      return words.length ? words.slice(0, 3).join(', ') : T.defaultWords;
    }
    case 'routes': {
      const arrow = asRecord(v.route).arrow;
      return typeof arrow === 'string'
        ? ((CUSTOMER_ROUTE_NAMES as Record<string, string>)[arrow] ?? arrow)
        : T.none;
    }
    case 'timing':
      return typeof v.okMs === 'number'
        ? T.accepted.replace('{n}', String(v.okMs / 1000))
        : T.defaultTiming;
    default:
      return '';
  }
}
