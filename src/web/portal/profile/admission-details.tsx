import { useEffect, useRef, useState } from 'react';
import type { z } from 'zod';
import {
  AdmissionApprovalSchema,
  type AdmissionPreview,
  AdmissionPreviewResultSchema,
  PartyOptionsSchema,
} from '@/shared/contracts/scan-parties.ts';
import { api } from '../../lib/api.ts';
import { runFresh } from '../../lib/step-up.ts';
import { Button, Card, CardBody, CardHeader, ListRow, ListRows, toast } from '../../ui/index.ts';

import { GuestTicket, InviteTicket } from './admission-guests.tsx';

const path = '/api/v1/me/admission-preselections';
type Choice = z.infer<typeof PartyOptionsSchema>[number];
type Preview = z.infer<typeof AdmissionPreviewResultSchema>;
type Confirmation = z.infer<typeof AdmissionApprovalSchema>;

function Choices({ userId, reset }: { userId: string; reset: () => void }) {
  const [options, setOptions] = useState<Choice[]>();
  const [review, setReview] = useState<{
    selection: AdmissionPreview;
    preview: Preview;
    title: string;
  }>();
  const [guest, setGuest] = useState<Choice | 'ticket'>();
  const request = useRef(new AbortController());
  const [approval, setApproval] = useState<Confirmation>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const headers = { 'x-passbook-account': userId };
  useEffect(() => {
    const controller = new AbortController();
    request.current = controller;
    void runFresh(
      async () => {
        if (controller.signal.aborted) return;
        try {
          const list = await api.get(path, PartyOptionsSchema, {
            signal: controller.signal,
            headers: { 'x-passbook-account': userId },
          });
          if (!controller.signal.aborted) setOptions(list);
        } catch (error) {
          if (!controller.signal.aborted) {
            setFailed(true);
            toast.error(error, 'Could not load admissions.');
          }
        }
      },
      { label: 'Review Test admissions' },
    );
    return () => controller.abort();
  }, [userId]);

  async function reviewChoice(choice: Choice, included: number) {
    const entry = {
      scopeId: choice.scopeId,
      scannerId: choice.scannerId,
      sessionId: choice.sessionId,
      passId: choice.passId,
      operationKey: choice.operationKey,
    };
    const selection: AdmissionPreview = {
      ...entry,
      expectedUserId: userId,
      role: 'member',
      included,
      guestApprovals: [],
    };
    await reviewAdmission(selection, choice.title);
  }
  async function reviewAdmission(selection: AdmissionPreview, title: string) {
    setBusy(true);
    try {
      const preview = await api.post(`${path}/preview`, AdmissionPreviewResultSchema, selection, {
        headers,
        signal: request.current.signal,
      });
      if (request.current.signal.aborted) return;
      setReview({ selection, preview, title });
      setGuest(undefined);
    } catch (error) {
      if (!request.current.signal.aborted) toast.error(error, 'Choose an available admission.');
    } finally {
      setBusy(false);
    }
  }
  async function confirm() {
    if (!review || busy) return;
    setBusy(true);
    try {
      const result = await api.post(
        path,
        AdmissionApprovalSchema,
        { selection: review.selection, digest: review.preview.digest },
        { headers, signal: request.current.signal },
      );
      if (!request.current.signal.aborted) setApproval(result);
    } catch (error) {
      toast.error(error, 'Review the entry again.');
      reset();
    } finally {
      setBusy(false);
    }
  }
  async function cancel() {
    if (!approval || busy) return;
    setBusy(true);
    try {
      await api.delete(`${path}/${encodeURIComponent(approval.id)}`, {
        headers,
        signal: request.current.signal,
      });
      reset();
    } catch (error) {
      toast.error(error, 'Could not cancel this entry.');
    } finally {
      setBusy(false);
    }
  }
  if (failed) return <span role="alert">Admissions unavailable</span>;
  if (!options) return <span role="status">Loading</span>;
  if (guest) {
    const props = {
      userId,
      signal: request.current.signal,
      busy,
      onReview: reviewAdmission,
      onClose: reset,
    };
    return guest === 'ticket' ? (
      <GuestTicket {...props} />
    ) : (
      <InviteTicket {...props} choice={guest} />
    );
  }
  if (review) {
    const { preview } = review;
    return (
      <ListRows label="Admission">
        <ListRow title={review.title} meta={`${preview.event} · ${preview.device}`} />
        <ListRow
          title={`Admit ${preview.entrants}`}
          meta={
            preview.role === 'guest'
              ? 'Separate ticket'
              : review.selection.role === 'member' && review.selection.guestApprovals.length
                ? review.selection.guestApprovals.length === 2
                  ? '2 tickets'
                  : preview.included
                    ? '1 ticket · 1 included'
                    : '1 ticket'
                : `${preview.included} included · ${preview.remaining} left`
          }
          trailing={
            approval ? (
              <Button size="sm" disabled={busy} onClick={() => void cancel()}>
                Cancel
              </Button>
            ) : (
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" disabled={busy} onClick={reset}>
                  Back
                </Button>
                <Button size="sm" disabled={busy} onClick={() => void confirm()}>
                  Approve
                </Button>
              </div>
            )
          }
        />
        {approval ? <span role="status">Approved</span> : null}
      </ListRows>
    );
  }
  return (
    <div className="grid min-w-0 gap-3">
      {options.length ? (
        <ListRows label="Available admissions">
          {options.map((choice) => (
            <ListRow
              key={choice.operationKey}
              title={choice.title}
              meta={`${choice.event} · ${choice.device}`}
              trailing={
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    disabled={busy}
                    variant="outline"
                    onClick={() => setGuest(choice)}
                  >
                    Invite ticket holder
                  </Button>
                  {[1, 2]
                    .filter((guests) => guests <= choice.maxIncluded)
                    .map((guests) => (
                      <Button
                        key={guests}
                        disabled={busy}
                        variant="outline"
                        size="sm"
                        onClick={() => void reviewChoice(choice, guests)}
                      >
                        {guests} {guests === 1 ? 'guest' : 'guests'}
                      </Button>
                    ))}
                </div>
              }
            />
          ))}
        </ListRows>
      ) : (
        <span>No available admissions</span>
      )}
      <div>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => setGuest('ticket')}>
          Use a guest ticket
        </Button>
      </div>
    </div>
  );
}

export function AdmissionDetails({ userId }: { userId: string }) {
  const [open, setOpen] = useState(false);
  const [revision, setRevision] = useState(0);
  return (
    <Card>
      <CardHeader
        title="Test admissions"
        actions={
          <Button variant="ghost" size="sm" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? 'Hide' : 'Show'}
          </Button>
        }
      />
      {open ? (
        <CardBody>
          <Choices
            userId={userId}
            key={`${userId}-${revision}`}
            reset={() => setRevision((value) => value + 1)}
          />
        </CardBody>
      ) : null}
    </Card>
  );
}
