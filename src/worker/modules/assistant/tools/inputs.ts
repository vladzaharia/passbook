import { z } from 'zod';

export const GetBlueprintInput = z.strictObject({ id: z.string().min(1).max(200) });
export const GetTemplateInput = z.strictObject({ id: z.string().min(1).max(200).optional() });
export const CheckDraftInput = z.strictObject({
  base: z.union([
    z.strictObject({ blueprintId: z.string().min(1).max(200) }),
    z.strictObject({ templateId: z.string().min(1).max(200), version: z.string().min(1).max(64) }),
  ]),
  ops: z.array(z.record(z.string(), z.unknown())).max(200),
});
export const CheckPassChangeSchema = z.strictObject({
  changes: z
    .array(
      z.strictObject({
        field: z.string().min(1).max(200),
        valueJson: z.string().min(1).max(20_000),
      }),
    )
    .min(1)
    .max(50),
});
export type CheckPassChangeInput = z.infer<typeof CheckPassChangeSchema>;
export const SetTestInputInput = z.strictObject({ inputJson: z.string().min(2).max(20_000) });
export const FinishInputSchema = z.strictObject({
  outcome: z.enum(['created', 'proposal', 'question', 'cannot']),
  summary: z.string().min(1).max(2000),
  question: z.string().max(1000).optional(),
});
