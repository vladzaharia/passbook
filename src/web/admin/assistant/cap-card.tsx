import { type FormEvent, useEffect, useState } from 'react';
import { useSaveSettings } from '@/web/admin/settings/queries.ts';
import { Button, Card, CardBody, CardHeader, FormField, Input, toast } from '@/web/ui/index.ts';

const MAX = 2000;

/** The platform `ai.monthlyBudgetUsd` setting. */
export function CapCard({ budgetUsd }: { budgetUsd: number }) {
  const save = useSaveSettings('platform');
  const [text, setText] = useState(String(budgetUsd));
  useEffect(() => setText(String(budgetUsd)), [budgetUsd]);
  const value = Number(text);
  const valid = text.trim() !== '' && Number.isInteger(value) && value >= 0 && value <= MAX;
  const changed = valid && value !== budgetUsd;
  function submit(e: FormEvent) {
    e.preventDefault();
    if (!changed) return;
    save.mutate(
      { 'ai.monthlyBudgetUsd': value },
      {
        onSuccess: () => toast.success('Cap saved'),
        onError: (error) => toast.error(error, 'Could not save the cap'),
      },
    );
  }
  return (
    <Card>
      <CardHeader title="Monthly cap" />
      <CardBody>
        <form onSubmit={submit} className="flex flex-wrap items-end gap-3">
          <FormField
            label="Cap in dollars"
            error={valid ? undefined : `Enter a whole number from 0 to ${MAX}.`}
          >
            {(control) => (
              <Input
                {...control}
                inputMode="numeric"
                value={text}
                onChange={(e) => setText(e.target.value)}
                className="w-40"
              />
            )}
          </FormField>
          <Button type="submit" disabled={!changed || save.isPending}>
            Save cap
          </Button>
        </form>
      </CardBody>
    </Card>
  );
}
