import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  type GuestTicketPage,
  GuestTicketPageSchema,
  type GuestTicketRequest,
  GuestTicketSchema,
} from '@/shared/contracts/scan-guest-tickets.ts';
import { api } from '@/web/lib/api.ts';
import { errorMessage } from '@/web/lib/errors.ts';
import { passNumber } from '@/web/lib/pass-number.ts';
import { Button, Callout, Card, FormField, Select } from '@/web/ui/index.ts';

export function GuestTickets({ eventId }: { eventId: string }) {
  const [pages, setPages] = useState<string[]>([]);
  const [selection, setSelection] = useState('');
  const client = useQueryClient();
  const cursor = pages.at(-1);
  const path = `/api/v1/scan-events/${encodeURIComponent(eventId)}/guest-tickets`;
  const key = ['admin', 'scanning', 'events', eventId, 'guest-tickets'];
  const pageKey = [...key, cursor ?? null];
  const query = useQuery({
    queryKey: pageKey,
    queryFn: ({ signal }) => api.get(path, GuestTicketPageSchema, { signal, query: { cursor } }),
    gcTime: 0,
  });
  const assign = useMutation({
    mutationFn: (body: GuestTicketRequest) => api.post(path, GuestTicketSchema, body),
    onSuccess: (ticket, request) => {
      client.setQueryData<GuestTicketPage>(
        pageKey,
        (page) =>
          page && {
            ...page,
            items: page.items.map((item) =>
              item.passId === ticket.passId &&
              item.ownerGeneration === ticket.ownerGeneration &&
              page.eventRevision === request.eventRevision
                ? ticket
                : item,
            ),
          },
      );
    },
    onSettled: () => client.invalidateQueries({ queryKey: key }),
  });
  function choose(value: string) {
    setSelection(value);
    assign.reset();
  }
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
  if (!query.data) return null;
  const { eventRevision, items, nextCursor } = query.data;
  const idOf = (item: GuestTicketPage['items'][number]) =>
    `${item.passId}/${item.ownerGeneration}/${eventRevision}`;
  const selected = items.find((item) => idOf(item) === selection);
  const busy = query.isFetching || assign.isPending;
  return (
    <Card>
      <div className="flex min-w-0 flex-col gap-4 p-5">
        <h2 className="font-semibold">Guest tickets</h2>
        {items.length ? (
          <FormField label="Guest pass">
            {(props) => (
              <Select
                {...props}
                placeholder="Choose a pass"
                value={selected ? selection : ''}
                onValueChange={choose}
                disabled={busy}
                tall
                wrap
                options={items.map((item) => ({
                  value: idOf(item),
                  label: `Pass ${passNumber(item.passId, items)}${item.assigned ? ' · Assigned' : ''}`,
                }))}
              />
            )}
          </FormField>
        ) : (
          <p className="text-sm text-fg-muted">No eligible passes.</p>
        )}
        {selected?.assigned ? (
          <p role="status" className="flex min-h-10 items-center text-sm">
            Ticket assigned
          </p>
        ) : items.length ? (
          <Button
            disabled={busy || !selected}
            onClick={() =>
              selected &&
              assign.mutate({
                passId: selected.passId,
                ownerGeneration: selected.ownerGeneration,
                eventRevision,
              })
            }
          >
            Assign guest ticket
          </Button>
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
