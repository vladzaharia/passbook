import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { PassDetailDto } from '@/shared/contracts/passes.ts';
import {
  type RecordAssignment,
  RecordAssignmentsSchema,
} from '@/shared/contracts/record-assignments.ts';
import { api, PAGE_FETCH_TIMEOUT_MS } from '@/web/lib/api.ts';
import { saveBlob } from '@/web/lib/save-file.ts';
import { runFresh } from '@/web/lib/step-up.ts';
import { Button, Dialog, DialogContent, FormField, Select, SkeletonRows } from '@/web/ui/index.ts';

type Props = {
  pass: PassDetailDto;
  current: () => boolean;
};
type State = 'loading' | 'failed' | RecordAssignment[] | null;

export function ExportAssignment({ pass, current }: Props) {
  const [state, setState] = useState<State>(null);
  const [hint, select] = useState('');
  const active = useRef<AbortController | null>(null);

  const close = useCallback(() => {
    active.current?.abort();
    active.current = null;
    setState(null);
    select('');
  }, []);

  useLayoutEffect(() => {
    const hide = () => {
      if (document.hidden) close();
    };
    document.addEventListener('visibilitychange', hide);
    window.addEventListener('pagehide', close);
    return () => {
      document.removeEventListener('visibilitychange', hide);
      window.removeEventListener('pagehide', close);
      active.current?.abort();
    };
  }, [close]);

  async function load() {
    active.current?.abort();
    const task = new AbortController();
    active.current = task;
    await runFresh(
      async () => {
        if (task.signal.aborted || !current()) return;
        setState('loading');
        try {
          const { items } = await api.post(
            '/api/v1/nfc/record-catalogs/assignments',
            RecordAssignmentsSchema,
            { orgId: pass.orgId, passId: pass.id },
            { signal: task.signal, timeoutMs: PAGE_FETCH_TIMEOUT_MS },
          );
          if (task.signal.aborted) return;
          if (!current()) return close();
          const scoped = items.every(
            (row) =>
              row.orgId === pass.orgId &&
              row.passId === pass.id &&
              row.templateId === pass.templateId,
          );
          setState(scoped ? items : 'failed');
        } catch {
          if (!task.signal.aborted) {
            if (!current()) return close();
            setState('failed');
          }
        }
      },
      { label: 'Export assignment' },
    );
  }

  const assignments = new Map<string, RecordAssignment | null>();
  if (Array.isArray(state))
    for (const row of state) assignments.set(row.hint, assignments.has(row.hint) ? null : row);
  const selected = assignments.get(hint);

  function download() {
    if (!selected || active.current?.signal.aborted || !current()) return close();
    try {
      saveBlob(
        new Blob([JSON.stringify(selected)], { type: 'application/json' }),
        `passbook-assignment-${hint}.json`,
      );
      close();
    } catch {
      setState('failed');
      select('');
    }
  }

  return (
    <>
      <Button size="sm" variant="outline" onClick={() => void load()}>
        Export assignment
      </Button>
      {state && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) close();
          }}
        >
          <DialogContent
            title="Export assignment"
            footer={
              <>
                <Button variant="outline" onClick={close}>
                  Cancel
                </Button>
                {state === 'failed' ? (
                  <Button onClick={() => void load()}>Retry</Button>
                ) : assignments.size ? (
                  <Button disabled={!selected} onClick={download}>
                    Download JSON
                  </Button>
                ) : null}
              </>
            }
          >
            {state === 'loading' ? (
              <SkeletonRows rows={1} label="Loading assignments" />
            ) : state === 'failed' ? (
              <p role="alert">Assignments unavailable</p>
            ) : !assignments.size ? (
              <p role="status">No assignments</p>
            ) : (
              <FormField label="Card hint">
                {(props) => (
                  <Select
                    {...props}
                    value={hint}
                    onValueChange={select}
                    options={Array.from(assignments, ([value, row]) => ({
                      value,
                      label: row ? value : `${value} · Duplicate hint`,
                      disabled: !row,
                    }))}
                  />
                )}
              </FormField>
            )}
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
