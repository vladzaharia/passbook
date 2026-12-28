import { useState } from 'react';
import {
  type CorrectionReview,
  CorrectionReviewSchema,
  type ReviewSubject,
} from '@/shared/contracts/person-corrections.ts';
import { BirthDateSchema } from '@/shared/contracts/person-details.ts';
import { formatDateTime } from '@/web/lib/format.ts';
import {
  Button,
  CheckboxField,
  FormField,
  Input,
  ListRow,
  ListRows,
  Select,
} from '@/web/ui/index.ts';
import { Capture } from './capture.tsx';
import { usePassportWorker } from './passport-support.ts';

const sources = [
  { value: 'government_id', label: 'Government ID' },
  { value: 'passport', label: 'Passport' },
  { value: 'attended_review', label: 'Attended review' },
];

export function ReviewForm({
  request,
  userId,
  submit,
  verifyCapture,
}: {
  request: NonNullable<ReviewSubject['request']>;
  userId: string;
  submit: (body: CorrectionReview) => void;
  verifyCapture?: () => Promise<boolean>;
}) {
  const [source, setSource] = useState('');
  const [date, setDate] = useState('');
  const [expiry, setExpiry] = useState('');
  const [holder, setHolder] = useState(false);
  const [original, setOriginal] = useState(false);
  const [camera, setCamera] = useState(false);
  const passport = usePassportWorker(source === 'passport' && !!verifyCapture);
  const [candidate, setCandidate] = useState(false);
  const target = { expectedUserId: userId, expectedRevision: request.revision };
  const approval = CorrectionReviewSchema.safeParse({
    ...target,
    decision: 'approve',
    observedDate: date,
    source,
    evidenceExpiresAt: Date.parse(`${expiry}T00:00:00Z`),
    holderMatched: holder,
    originalReviewed: original,
  });

  function changeDate(value: string, scanned = false) {
    setDate(value);
    setCandidate(scanned);
    setOriginal(false);
    setHolder(false);
  }

  return (
    <div className="grid min-w-0 gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <strong>
          {request.state === 'pending' ? 'Birth date correction' : 'Disputed birth date'}
        </strong>
        <span>
          Revision {request.revision} · Expires {formatDateTime(request.expiresAt)}
        </span>
      </div>
      <ListRows label="Correction request">
        <ListRow title="Case number" meta={<span className="break-all">{request.caseId}</span>} />
      </ListRows>
      <FormField label="Evidence">
        {(props) => (
          <Select
            {...props}
            value={source}
            options={sources}
            onValueChange={(value) => {
              setSource(value);
              setExpiry('');
              changeDate('');
            }}
            disabled={camera}
          />
        )}
      </FormField>
      {verifyCapture &&
        (source === 'government_id' || source === 'passport') &&
        (camera ? (
          <Capture
            verify={verifyCapture}
            {...(source === 'passport' ? { printed: date, passportWorker: passport.worker } : {})}
            onClose={() => {
              setCamera(false);
              if (source === 'passport') passport.reset();
            }}
            onDate={(value) => {
              changeDate(value, true);
              setCamera(false);
              if (source === 'passport') passport.reset();
            }}
          />
        ) : source === 'government_id' || passport.worker ? (
          <Button
            variant="outline"
            disabled={source === 'passport' && !BirthDateSchema.safeParse(date).success}
            onClick={() => {
              setExpiry('');
              changeDate(source === 'passport' ? date : '');
              setCamera(true);
            }}
          >
            {source === 'passport'
              ? 'Check US passport with consent'
              : 'Scan Nebraska ID with consent'}
          </Button>
        ) : null)}
      {!camera && (
        <>
          <div className="grid min-w-0 gap-3 sm:grid-cols-2">
            <FormField
              label={
                candidate
                  ? source === 'passport'
                    ? 'Matched printed birth date'
                    : 'Scanned birth date'
                  : 'Birth date'
              }
            >
              {(props) => (
                <Input
                  {...props}
                  className="min-w-0"
                  type="date"
                  value={date}
                  autoComplete="off"
                  onChange={(event) => changeDate(event.target.value)}
                />
              )}
            </FormField>
            <FormField label="Evidence valid until (UTC)">
              {(props) => (
                <Input
                  {...props}
                  className="min-w-0"
                  type="date"
                  value={expiry}
                  autoComplete="off"
                  onChange={(event) => {
                    setExpiry(event.target.value);
                    setOriginal(false);
                  }}
                />
              )}
            </FormField>
          </div>
          <CheckboxField
            label="I matched the holder to this account"
            checked={holder}
            onCheckedChange={(v) => setHolder(v === true)}
          />
          <CheckboxField
            label="I checked the original and its printed date"
            checked={original}
            onCheckedChange={(v) => setOriginal(v === true)}
          />
          <div className="grid auto-cols-fr grid-flow-col gap-2 sm:flex sm:flex-wrap max-sm:[&>button]:px-2">
            <Button
              disabled={
                !approval.success ||
                approval.data.decision !== 'approve' ||
                approval.data.evidenceExpiresAt <= Date.now()
              }
              onClick={() => {
                if (approval.success) submit(approval.data);
              }}
            >
              Approve
            </Button>
            {request.state === 'pending' && (
              <Button variant="outline" onClick={() => submit({ ...target, decision: 'dispute' })}>
                Dispute
              </Button>
            )}
            <Button variant="outline" onClick={() => submit({ ...target, decision: 'reject' })}>
              Reject
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
