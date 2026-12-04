/** `state` extension on `grid` and `chips` (01 2.6). */
import { z } from 'zod';
import { Colour, RoleName } from './schema-base.ts';

const StateStyle = z.strictObject({
  fill: Colour.optional(),
  stroke: Colour.optional(),
  mark: Colour.optional(),
});
/** `state` extension on `grid` and `chips`: each cell or chip takes a state from the role. */
export const State = z.strictObject({
  from: RoleName,
  styles: z
    .strictObject({
      off: StateStyle,
      on: StateStyle,
      filled: StateStyle,
      slashed: StateStyle,
      struck: StateStyle,
    })
    .partial()
    .refine((s) => Object.keys(s).length > 0, 'no styles'),
});
