import { describe, expect, it } from 'vitest';
import { scanBaseline } from './scan-baseline-test-support.ts';

describe('scan fixture measurements', () => {
  it('keeps assisted waiting out of the service spans and exports only elapsed times', () => {
    let ticks = 500;
    const trace = scanBaseline(() => ticks);
    ticks += 5;
    trace.mark('read');
    ticks += 8;
    trace.mark('verification');
    ticks += 2;
    trace.mark('selection');
    ticks += 90;
    trace.mark('operatorDwell');
    ticks += 150;
    trace.mark('customerDwell');
    ticks += 3;
    trace.mark('durableResult');
    expect(trace.sample()).toEqual({
      source: 'fixture',
      durationsMs: {
        read: 5,
        verification: 8,
        selection: 2,
        operatorDwell: 90,
        customerDwell: 150,
        durableResult: 3,
      },
    });
  });
});
