import { applyOp } from '@/shared/designer-ops/apply.ts';
import type { DesignDoc } from '@/shared/designer-ops/doc.ts';
import { newInput } from '@/shared/designer-ops/inputs.ts';
import type { Op } from '@/shared/designer-ops/types.ts';
import { sampleDoc } from '../../fixtures.ts';

/** The sample template with a number, two date-times, a choice and a yes/no input. */
export function docWithInputs(): DesignDoc {
  const ops: Op[] = [
    { op: 'input-add', spec: { ...newInput([], 'number'), name: 'balance', label: 'Balance' } },
    { op: 'input-add', spec: { ...newInput([], 'datetime'), name: 'starts', label: 'Starts' } },
    { op: 'input-add', spec: { ...newInput([], 'datetime'), name: 'ends', label: 'Ends' } },
    {
      op: 'input-add',
      spec: { ...newInput([], 'choice'), name: 'tier', label: 'Tier' },
    },
    { op: 'input-add', spec: { ...newInput([], 'boolean'), name: 'paused', label: 'Paused' } },
  ];
  return ops.reduce(applyOp, sampleDoc());
}
