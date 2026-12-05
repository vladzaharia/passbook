import type { ServiceContext } from '../../platform/service-context.ts';
import { assertSignedObject } from '../developer/fence.ts';
import { guardLinkedOutlet } from '../passes/linked-delivery.ts';
import type { Pass } from '../passes/repo-map.ts';
import { currentPassBytes } from '../passes/timed-variant.ts';
import { PermanentEmailError } from './email-outcome.ts';

/** The `.pkpass` a pass email attaches; a badge pass or a missing object is a permanent failure. */
export async function passAttachment(ctx: ServiceContext, pass: Pass) {
  assertSignedObject(pass.objectKey);
  if ((await guardLinkedOutlet(ctx, pass, 'withhold')).linked)
    throw new PermanentEmailError('A badge pass goes out as a link only.');
  // The pass as its last event boundary left it (docs/design/event-boundaries.md).
  const content = await currentPassBytes(ctx, pass);
  if (!content) throw new PermanentEmailError('Pass object is missing.');
  return [{ filename: 'pass.pkpass', type: 'application/vnd.apple.pkpass', content }];
}
