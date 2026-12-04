/** The ruled-table settings of a `facts` slot (design-only: the org's slot edits are hide, bind and label). */
import { z } from 'zod';
import { Colour } from './schema-base.ts';

export const FactsRuleFields = {
  /** Draw the facts as a ruled table: `rows` rules between rows, `cells` adds column rules. */
  rules: z.enum(['rows', 'cells']).optional(),
  /** An outer frame round the table. */
  frame: z.boolean().optional(),
  /** Space between a cell's text and its rules, mm. */
  pad: z.number().positive().max(6).optional(),
  ruleWeight: z.number().positive().max(5).optional(),
  ruleRole: Colour.optional(),
};
