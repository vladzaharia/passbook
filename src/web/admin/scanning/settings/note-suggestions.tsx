import { useState } from 'react';
import { NOTE_MAX, NOTE_SUGGESTION_CAP } from '@/shared/contracts/scan-history.ts';
import { useSaveSettings, useSettings } from '@/web/admin/settings/queries.ts';
import { handleStaleSave } from '@/web/lib/stale-save.ts';
import { Button, Card, CardHeader, Input, SaveBar, toast } from '@/web/ui/index.ts';
import type { SaveResult } from '@/web/ui/save-bar.tsx';
import { SCAN_SETTINGS_COPY as C } from './scan-settings-copy.ts';

const KEY = 'scan.noteSuggestions';

function storedOf(items: readonly { key: string; value: unknown }[] | undefined): string[] {
  const v = items?.find((i) => i.key === KEY)?.value;
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
}

/** One-tap chips on the scanner's note sheet: up to eight short lines. */
export function NoteSuggestions({ orgId, canEdit }: { orgId: string; canEdit: boolean }) {
  const scope = `org:${orgId}`;
  const settings = useSettings(scope);
  const save = useSaveSettings(scope);
  const [edits, setEdits] = useState<string[] | null>(null);
  if (!settings.data) return null;
  const stored = storedOf(settings.data.items);
  const draft = edits ?? stored;
  const cleaned = draft.map((s) => s.trim()).filter(Boolean);
  const dirty = JSON.stringify(cleaned) !== JSON.stringify(stored);
  const setAt = (i: number, v: string) => setEdits(draft.map((s, j) => (j === i ? v : s)));

  async function submit(): Promise<SaveResult> {
    try {
      await save.mutateAsync({ [KEY]: cleaned });
      setEdits(null);
      toast.success(C.saved);
      return 'saved';
    } catch (cause) {
      if (!handleStaleSave(cause, () => settings.refetch())) toast.error(cause, C.saveFailed);
      return 'failed';
    }
  }

  return (
    <Card>
      <CardHeader title={C.noteSuggestions} />
      <div className="grid gap-2 px-4 py-3.5">
        {draft.map((text, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: rows have no identity beyond position
          <div key={i} className="flex items-center gap-2">
            <Input
              aria-label={`${C.noteSuggestion} ${i + 1}`}
              value={text}
              maxLength={NOTE_MAX}
              disabled={!canEdit}
              onChange={(e) => setAt(i, e.target.value)}
            />
            {canEdit ? (
              <Button
                variant="ghost"
                aria-label={`${C.removeSuggestion} ${i + 1}`}
                onClick={() => setEdits(draft.filter((_, j) => j !== i))}
              >
                Remove
              </Button>
            ) : null}
          </div>
        ))}
        {canEdit && draft.length < NOTE_SUGGESTION_CAP ? (
          <div>
            <Button variant="secondary" onClick={() => setEdits([...draft, ''])}>
              {C.addSuggestion}
            </Button>
          </div>
        ) : null}
      </div>
      {canEdit ? (
        <SaveBar
          dirty={dirty}
          saving={save.isPending}
          label={C.changes(1)}
          saveLabel={C.save}
          onSave={submit}
          onDiscard={() => setEdits(null)}
        />
      ) : null}
    </Card>
  );
}
