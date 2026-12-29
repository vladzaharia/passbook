import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  type GuestAllowancePage,
  GuestAllowancePageSchema,
  type GuestAllowanceRequest,
  GuestAllowanceSchema,
} from '@/shared/contracts/scan-guest-allowances.ts';
import { api } from '@/web/lib/api.ts';
import { errorMessage } from '@/web/lib/errors.ts';
import { passNumber } from '@/web/lib/pass-number.ts';
import { Button, Callout, Card, FormField, Select } from '@/web/ui/index.ts';

type Sponsor = GuestAllowancePage['items'][number];

export function GuestAllowances({ eventId }: { eventId: string }) {
  const [pages, setPages] = useState<string[]>([]);
  const [selection, setSelection] = useState('');
  const [guests, setGuests] = useState('1');
  const client = useQueryClient();
  const cursor = pages.at(-1);
  const path = `/api/v1/scan-events/${encodeURIComponent(eventId)}/guest-allowances`;
  const key = ['admin', 'scanning', 'events', eventId, 'guests'];
  const query = useQuery({
    queryKey: [...key, cursor ?? null],
    queryFn: ({ signal }) => api.get(path, GuestAllowancePageSchema, { signal, query: { cursor } }),
    gcTime: 0,
  });
  const assign = useMutation({
    mutationFn: (body: GuestAllowanceRequest) => api.post(path, GuestAllowanceSchema, body),
    onSuccess: async (allowance, request) => {
      client.setQueryData<GuestAllowancePage>(
        [...key, cursor ?? null],
        (page) =>
          page && {
            ...page,
            items: page.items.map((r) =>
              r.passId === request.passId && r.ownerGeneration === request.ownerGeneration
                ? { ...r, allowance }
                : r,
            ),
          },
      );
    },
    onSettled: () => client.invalidateQueries({ queryKey: key }),
  });
  function choose(value: string) {
    setSelection(value);
    setGuests('1');
    assign.reset();
  }
  const page = query.data;
  if (query.isError)
    return (
      <Callout
        tone="danger"
        actions={
          <Button variant="secondary" onClick={() => void query.refetch()}>
            Retry
          </Button>
        }
      >
        {errorMessage(query.error)}
      </Callout>
    );
  if (!page || page.arrivals === null) return null;
  const { eventRevision, items, nextCursor } = page;
  const idOf = (r: Sponsor) => `${r.passId}/${r.ownerGeneration}/${eventRevision}`;
  const picked = items.find((r) => idOf(r) === selection);
  const busy = query.isFetching || assign.isPending;
  return (
    <Card>
      <div className="flex min-w-0 flex-col gap-4 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">Member and guests</h2>
          <span className="text-sm text-fg-muted">{page.arrivals} first admissions</span>
        </div>
        {items.length ? (
          <FormField label="Membership">
            {(props) => (
              <Select
                {...props}
                placeholder="Choose a pass"
                value={picked ? selection : ''}
                onValueChange={choose}
                disabled={busy}
                tall
                wrap
                options={items.map((r) => ({
                  value: idOf(r),
                  label: `${passNumber(r.passId, items)} · ${r.title}`,
                }))}
              />
            )}
          </FormField>
        ) : (
          <p className="text-sm text-fg-muted">No eligible memberships.</p>
        )}
        {picked ? (
          picked.allowance ? (
            <p role="status" className="text-sm">
              {picked.allowance.included === 0
                ? 'Guest tickets required'
                : `${picked.allowance.remaining} of ${picked.allowance.included} ${picked.allowance.included === 1 ? 'guest' : 'guests'} remaining`}
            </p>
          ) : (
            <>
              <FormField label="Included guests">
                {(props) => (
                  <Select
                    {...props}
                    disabled={busy}
                    value={guests}
                    onValueChange={setGuests}
                    options={[
                      { value: '0', label: '0 · Tickets only' },
                      { value: '1', label: '1 guest' },
                      { value: '2', label: '2 guests' },
                    ]}
                  />
                )}
              </FormField>
              <Button
                disabled={busy}
                onClick={() =>
                  assign.mutate({
                    included: Number(guests),
                    ownerGeneration: picked.ownerGeneration,
                    passId: picked.passId,
                    eventRevision,
                  })
                }
              >
                {guests === '0'
                  ? 'Require guest tickets'
                  : `Include ${guests} ${guests === '1' ? 'guest' : 'guests'}`}
              </Button>
            </>
          )
        ) : null}
        {assign.isError ? <Callout tone="danger">{errorMessage(assign.error)}</Callout> : null}
        {cursor || nextCursor ? (
          <div className="flex flex-wrap justify-between gap-2">
            <Button
              variant="secondary"
              disabled={!cursor || busy}
              onClick={() => {
                choose('');
                setPages(pages.slice(0, -1));
              }}
            >
              Previous
            </Button>
            <Button
              variant="secondary"
              disabled={!nextCursor || busy}
              onClick={() => {
                if (nextCursor) {
                  choose('');
                  setPages([...pages, nextCursor]);
                }
              }}
            >
              Next
            </Button>
          </div>
        ) : null}
      </div>
    </Card>
  );
}
