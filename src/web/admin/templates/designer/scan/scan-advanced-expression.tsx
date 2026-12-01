import { Button, FormField, Input } from '../../../../ui/index.ts';

type Props = {
  label: string;
  draft: string;
  current: string;
  valid: boolean;
  onDraft: (draft: string) => void;
  onApply: () => void;
};

/** The raw expression, for what the chips cannot say. Applies only a valid, available expression. */
export function AdvancedExpression({ label, draft, current, valid, onDraft, onApply }: Props) {
  return (
    <div className="grid gap-2">
      <FormField
        label={`${label} expression`}
        error={
          draft !== current && !valid
            ? 'Use valid, available fields and scanner-safe formats.'
            : undefined
        }
      >
        {(control) => (
          <Input {...control} value={draft} onChange={(event) => onDraft(event.target.value)} />
        )}
      </FormField>
      <Button
        size="sm"
        variant="outline"
        className="justify-self-start"
        disabled={draft === current || !valid}
        onClick={onApply}
      >
        Apply expression
      </Button>
    </div>
  );
}
