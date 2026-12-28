import { useQueryClient } from '@tanstack/react-query';
import { ArrowRightLeft, CircleOff, CreditCard, ShieldX, Star, Undo2 } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { HolderCards } from '@/shared/contracts/carriers.ts';
import { formatShortDate } from '../lib/format.ts';
import {
  Button,
  Card,
  CardBody,
  CardHeader,
  ListRow,
  ListRows,
  RowActions,
  toast,
} from '../ui/index.ts';
import { myPassesKey } from './api.ts';
import { readCards } from './holder-api.ts';
import { HolderDialogs, type Prompt } from './holder-dialogs.tsx';

type Props = { userId: string; passId: string; onClaim?: () => void; canAdd: boolean };

export function HolderCardsPanel({ userId, passId, onClaim, canAdd }: Props) {
  const client = useQueryClient();
  const [view, setView] = useState<HolderCards | null>(null);
  const [failed, setFailed] = useState(false);
  const [prompt, setPrompt] = useState<Prompt | null>(null);
  const pending = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    pending.current?.abort();
    const run = new AbortController();
    pending.current = run;
    setView(null);
    setFailed(false);
    try {
      const result = await readCards(passId, userId, run.signal);
      if (!run.signal.aborted) setView(result);
    } catch {
      if (!run.signal.aborted) setFailed(true);
    }
  }, [userId, passId]);

  useEffect(() => {
    void load();
    const resume = () => {
      if (document.visibilityState === 'visible') void load();
    };
    document.addEventListener('visibilitychange', resume);
    return () => {
      pending.current?.abort();
      document.removeEventListener('visibilitychange', resume);
    };
  }, [load]);

  async function submit(action: (signal: AbortSignal) => Promise<unknown>) {
    const run = new AbortController();
    pending.current?.abort();
    pending.current = run;
    try {
      await action(run.signal);
      if (run.signal.aborted || prompt?.operation === 'invite') return;
      setPrompt(null);
      if (prompt?.operation === 'claim') onClaim?.();
      toast.success(prompt?.operation === 'claim' ? 'Test pass claimed' : 'Card updated');
      void client.invalidateQueries({ queryKey: myPassesKey });
      await load();
    } catch (error) {
      if (run.signal.aborted) return;
      if (prompt?.operation !== 'invite') {
        setPrompt(null);
        await load();
        toast.error(error, 'Check your cards and try again.');
        return;
      }
      throw error;
    }
  }

  if (failed)
    return (
      <Button variant="outline" size="sm" onClick={() => void load()}>
        Retry cards
      </Button>
    );
  if (!view) return null;
  const shared = view.sharedCard;
  return (
    <Card>
      <CardHeader title="Test cards" />
      <CardBody className="flex min-w-0 flex-col gap-3">
        {view.cards.length || shared ? (
          <ListRows label="Registered cards">
            {shared ? (
              <ListRow
                rowId={shared.bindingId}
                leading={<CreditCard aria-hidden />}
                title="Shared TrueTag"
                meta={shared.usable ? formatShortDate(shared.linkedAt) : 'Unavailable'}
                trailing={
                  <RowActions
                    label="Manage shared TrueTag"
                    actions={[
                      {
                        label: 'Unlink from this pass',
                        icon: CircleOff,
                        destructive: true,
                        onSelect: () =>
                          setPrompt({ operation: 'shared_unlink', bindingId: shared.bindingId }),
                      },
                      {
                        label: 'Report lost',
                        icon: ShieldX,
                        destructive: true,
                        onSelect: () =>
                          setPrompt({ operation: 'shared_lost', bindingId: shared.bindingId }),
                      },
                    ]}
                  />
                }
              />
            ) : null}
            {view.cards.map((card) => {
              const name = card.label ?? (card.profile === 'sun' ? 'TrueTag' : 'Basic card');
              return (
                <ListRow
                  key={card.assignmentId}
                  rowId={card.assignmentId}
                  leading={
                    card.preferred ? (
                      <Star aria-label="Primary card" className="fill-current" />
                    ) : (
                      <CreditCard aria-hidden />
                    )
                  }
                  title={`${name} · •• ${card.hint}`}
                  meta={`${card.preferred ? 'Primary · ' : ''}${formatShortDate(card.assignedAt)}`}
                  trailing={
                    <RowActions
                      label={`Manage card ${card.hint}`}
                      actions={[
                        ...(card.preferred
                          ? []
                          : [
                              {
                                label: 'Make primary',
                                icon: Star,
                                onSelect: () => setPrompt({ card, operation: 'primary' }),
                              },
                            ]),
                        ...(canAdd
                          ? [
                              {
                                label: 'Replace card',
                                icon: ArrowRightLeft,
                                onSelect: () => setPrompt({ card, operation: 'replace' }),
                              },
                            ]
                          : []),
                        {
                          label: 'Return card',
                          icon: Undo2,
                          onSelect: () => setPrompt({ card, operation: 'return' }),
                        },
                        {
                          label: 'Unlink card',
                          icon: CircleOff,
                          destructive: true,
                          onSelect: () => setPrompt({ card, operation: 'unbind' }),
                        },
                        {
                          label: 'Report lost',
                          icon: ShieldX,
                          destructive: true,
                          onSelect: () => setPrompt({ card, operation: 'lost' }),
                        },
                      ]}
                    />
                  }
                />
              );
            })}
          </ListRows>
        ) : null}
        <div className="flex flex-wrap items-center gap-2">
          {view.canClaim ? (
            <Button size="sm" onClick={() => setPrompt({ operation: 'claim' })}>
              Claim for myself
            </Button>
          ) : null}
          {view.beneficiary && canAdd ? (
            <Button size="sm" variant="outline" onClick={() => setPrompt({ operation: 'add' })}>
              Add card
            </Button>
          ) : null}
          {view.canInvite ? (
            <Button size="sm" variant="outline" onClick={() => setPrompt({ operation: 'invite' })}>
              Invite a beneficiary
            </Button>
          ) : null}
          {view.beneficiary && onClaim ? (
            <Button size="sm" variant="ghost" asChild>
              <a href="#test-sharing">Sharing</a>
            </Button>
          ) : null}
        </div>
      </CardBody>
      {prompt ? (
        <HolderDialogs
          prompt={prompt}
          passId={passId}
          userId={userId}
          view={view}
          submit={submit}
          close={() => setPrompt(null)}
        />
      ) : null}
    </Card>
  );
}
