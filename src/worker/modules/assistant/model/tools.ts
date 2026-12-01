import { assistantOpJsonSchema } from '../../../../shared/designer-ops/schema-assistant.ts';

/** One tool as the API takes it. Every tool is strict; orgId is never a parameter. */
export interface ToolDef {
  name: string;
  description: string;
  strict: true;
  input_schema: { type: 'object'; [key: string]: unknown };
}

const str = { type: 'string' };
const object = (properties: Record<string, unknown>, required: string[]) => ({
  type: 'object' as const,
  properties,
  required,
  additionalProperties: false,
});

/** The tools (architecture 2b). `check_draft` carries the model-facing op union once, in `$defs`. */
export function assistantTools(): ToolDef[] {
  const { $defs, ...op } = assistantOpJsonSchema() as { $defs?: unknown } & Record<string, unknown>;
  const base = {
    anyOf: [
      object({ blueprintId: str }, ['blueprintId']),
      object({ templateId: str, version: str }, ['templateId', 'version']),
    ],
  };
  const checkDraft = {
    ...object({ base, ops: { type: 'array', items: op } }, ['base', 'ops']),
    ...($defs ? { $defs } : {}),
  };
  return [
    {
      name: 'get_blueprint',
      description: 'Read a blueprint: its pass JSON, manifest and asset names.',
      strict: true,
      input_schema: object({ id: str }, ['id']),
    },
    {
      name: 'get_template',
      description:
        "Read one of the organisation's templates. Omit id for the template this run targets.",
      strict: true,
      input_schema: object({ id: str }, []),
    },
    {
      name: 'check_draft',
      description:
        'Apply ops to a base and validate the result. Returns errors and a summary of the rendered fields. Call until it reports no errors.',
      strict: true,
      input_schema: checkDraft,
    },
    {
      name: 'set_test_input',
      description: 'Set the sample pass input for the draft, as a JSON object in a string.',
      strict: true,
      input_schema: object({ inputJson: str }, ['inputJson']),
    },
    {
      name: 'get_pass',
      description:
        'Read the Test pass this run targets: its input values, its revision and the input schema. Only for a run on a pass.',
      strict: true,
      input_schema: object({}, []),
    },
    {
      name: 'check_pass_change',
      description:
        'Validate new values for fields of the pass input and keep them as the proposal. Each value is JSON in a string; null removes the field. Call until it reports no errors, then call finish with outcome proposal.',
      strict: true,
      input_schema: object(
        {
          changes: {
            type: 'array',
            items: object({ field: str, valueJson: str }, ['field', 'valueJson']),
          },
        },
        ['changes'],
      ),
    },
    {
      name: 'finish',
      description:
        'End the run. outcome is created, proposal, question or cannot. summary is two sentences. question only with outcome question.',
      strict: true,
      input_schema: object(
        {
          outcome: { type: 'string', enum: ['created', 'proposal', 'question', 'cannot'] },
          summary: str,
          question: str,
        },
        ['outcome', 'summary'],
      ),
    },
  ];
}
