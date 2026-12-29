import { useEffect, useId, useState } from 'react';
import type { z } from 'zod';
import {
  type AdmissionPreview,
  GuestCodeSchema,
  GuestInvitationSchema,
  GuestOptionsSchema,
  GuestResultSchema,
  type PartyOptionsSchema,
} from '@/shared/contracts/scan-parties.ts';
import { api } from '../../lib/api.ts';
import { passNumber } from '../../lib/pass-number.ts';
import { Button, CopyButton, FormField, Input, ListRow, ListRows, toast } from '../../ui/index.ts';

type Choice = z.infer<typeof PartyOptionsSchema>[number];
type Invite = z.infer<typeof GuestInvitationSchema>;
type Ticket = z.infer<typeof GuestOptionsSchema>[number];

export function ticketLabel(ticket: Ticket, options: Ticket[]) {
  return `${ticket.title} · Pass ${passNumber(ticket.passId, options)}`;
}

interface Props {
  userId: string;
  signal: AbortSignal;
  busy: boolean;
  onReview: (selection: AdmissionPreview, title: string) => Promise<void>;
  onClose: () => void;
}

export function GuestTicket({ userId, signal, busy, onReview, onClose }: Props) {
  const ticketGroup = useId();
  const [code, setCode] = useState('');
  const [tickets, setTickets] = useState<Ticket[]>();
  const [loading, setLoading] = useState(false);
  async function lookup() {
    if (loading || busy) return;
    setLoading(true);
    try {
      const list = await api.post(
        '/api/v1/me/admission-preselections/guest-options',
        GuestOptionsSchema,
        { code: code.trim() },
        { signal, headers: { 'x-passbook-account': userId } },
      );
      if (!signal.aborted) setTickets(list);
    } catch (error) {
      if (!signal.aborted) toast.error(error, 'Check the invitation code.');
    } finally {
      if (!signal.aborted) setLoading(false);
    }
  }
  return (
    <div className="grid min-w-0 gap-3">
      {tickets ? (
        <ListRows label="Your tickets">
          {tickets.length === 0 ? (
            <span>No available tickets</span>
          ) : (
            tickets.map((ticket, index) => (
              <ListRow
                key={ticket.passId}
                title={
                  <span
                    id={`${ticketGroup}-${index}`}
                    className="block wrap-anywhere whitespace-normal"
                  >
                    {ticketLabel(ticket, tickets)}
                  </span>
                }
                meta={`${ticket.event} · ${ticket.device}`}
                trailing={
                  <Button
                    size="sm"
                    disabled={busy}
                    aria-describedby={`${ticketGroup}-${index}`}
                    onClick={() =>
                      void onReview(
                        {
                          role: 'guest',
                          code: code.trim(),
                          expectedUserId: userId,
                          passId: ticket.passId,
                          scopeId: ticket.scopeId,
                          scannerId: ticket.scannerId,
                          sessionId: ticket.sessionId,
                          operationKey: ticket.operationKey,
                        },
                        ticketLabel(ticket, tickets),
                      )
                    }
                  >
                    Review ticket
                  </Button>
                }
              />
            ))
          )}
        </ListRows>
      ) : (
        <FormField label="Guest invitation code">
          {(props) => (
            <Input
              {...props}
              value={code}
              autoComplete="off"
              maxLength={43}
              spellCheck={false}
              disabled={loading}
              onChange={(e) => setCode(e.currentTarget.value)}
            />
          )}
        </FormField>
      )}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" disabled={busy || loading} onClick={onClose}>
          Back
        </Button>
        {!tickets ? (
          <Button
            size="sm"
            disabled={loading || !GuestCodeSchema.safeParse({ code: code.trim() }).success}
            onClick={() => void lookup()}
          >
            Find tickets
          </Button>
        ) : null}
      </div>
    </div>
  );
}

export function InviteTicket({
  choice,
  userId,
  signal,
  busy,
  onReview,
  onClose,
}: Props & { choice: Choice }) {
  const [invite, setInvite] = useState<Invite>();
  const [tickets, setTickets] = useState<{ id: string; expiresAt: number }[]>([]);
  const [checking, setChecking] = useState(false);
  const [expired, setExpired] = useState(false);
  const headers = { 'x-passbook-account': userId };
  const base = {
    passId: choice.passId,
    scopeId: choice.scopeId,
    sessionId: choice.sessionId,
    scannerId: choice.scannerId,
    operationKey: choice.operationKey,
    expectedUserId: userId,
  };
  const deadline = Math.min(invite?.expiresAt ?? Infinity, ...tickets.map((t) => t.expiresAt));
  useEffect(() => {
    if (!Number.isFinite(deadline)) return;
    const timer = setTimeout(
      () => {
        setExpired(true);
        setInvite(undefined);
        setTickets([]);
      },
      Math.max(0, deadline - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [deadline]);
  async function check() {
    if (checking || expired || deadline <= Date.now() || tickets.length >= choice.maxGuests) return;
    setChecking(true);
    try {
      if (!invite) {
        const result = await api.post(
          '/api/v1/me/admission-preselections/invite',
          GuestInvitationSchema,
          tickets.length ? { ...base, slot: 2 } : base,
          { headers, signal },
        );
        if (!signal.aborted && Date.now() < deadline) setInvite(result);
      } else {
        const state = await api.post(
          '/api/v1/me/admission-preselections/invite-status',
          GuestResultSchema,
          { id: invite.id },
          { headers, signal },
        );
        if (!signal.aborted && Date.now() < deadline && state.status === 'approved') {
          setInvite(undefined);
          setTickets([...tickets, { id: state.approvalId, expiresAt: state.expiresAt }]);
        }
      }
    } catch (error) {
      if (!signal.aborted) toast.error(error, 'Start a new guest invitation.');
    } finally {
      if (!signal.aborted) setChecking(false);
    }
  }
  return (
    <div className="grid min-w-0 gap-3">
      <ListRows label="Ticket invitation">
        <ListRow
          title={<span className="block wrap-anywhere whitespace-normal">{choice.title}</span>}
          meta={`${choice.event} · ${choice.device}`}
        />
        {invite ? (
          <ListRow
            title="Guest invitation code"
            trailing={<CopyButton label="Copy invitation code" value={invite.code} />}
          />
        ) : null}
      </ListRows>
      {invite ? <code className="break-all text-sm">{invite.code}</code> : null}
      {tickets.length ? (
        <span role="status">
          {tickets.length === 1 ? 'Ticket 1 approved' : 'Two tickets approved'}
        </span>
      ) : null}
      {invite ? (
        <span role="status">{tickets.length ? 'Ticket 2 pending' : 'Waiting for approval'}</span>
      ) : null}
      {expired ? <span role="status">Invitation expired</span> : null}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" disabled={busy || checking} onClick={onClose}>
          Back
        </Button>
        {tickets.length && !invite ? (
          <>
            {(tickets.length === 1 && choice.maxGuests >= 2 && choice.maxIncluded >= 1
              ? [0, 1]
              : [0]
            ).map((included) => (
              <Button
                key={included}
                size="sm"
                disabled={busy || checking}
                onClick={() =>
                  void onReview(
                    { ...base, role: 'member', guestApprovals: tickets.map((t) => t.id), included },
                    choice.title,
                  )
                }
              >
                {tickets.length === 2
                  ? 'Review two tickets'
                  : included
                    ? 'Ticket + 1 included'
                    : 'Ticket only'}
              </Button>
            ))}
            {tickets.length < choice.maxGuests ? (
              <Button
                size="sm"
                variant="outline"
                disabled={checking || busy}
                onClick={() => void check()}
              >
                Invite another ticket holder
              </Button>
            ) : null}
          </>
        ) : expired ? null : (
          <Button size="sm" disabled={checking} onClick={() => void check()}>
            {invite ? 'Check approval' : 'Create invitation'}
          </Button>
        )}
      </div>
    </div>
  );
}
