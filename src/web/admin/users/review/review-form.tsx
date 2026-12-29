import { useEffect, useReducer, useState } from 'react';
import {
  type CorrectionReview,
  CorrectionReviewSchema,
  correctionFields,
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
import { DocumentFields, ImportFields } from './document-fields.tsx';
import type { DocumentRead } from './document-read.ts';
import {
  type Draft,
  draftFor,
  expiryError,
  expiryLabel,
  observedValues,
  reviewEvidence,
} from './document-values.ts';
import { usePassportWorker } from './passport-support.ts';

const sources = [
  { value: 'government_id', label: 'Government ID' },
  { value: 'passport', label: 'Passport' },
  { value: 'attended_review', label: 'Attended review' },
];

interface Props {
  request: NonNullable<ReviewSubject['request']>;
  userId: string;
  submit: (body: CorrectionReview) => void;
  verifyCapture?: () => Promise<boolean>;
}

// No prior candidate or approval survives a case or reviewer change.
export function ReviewForm(props: Props) {
  const { caseId, revision, state } = props.request;
  return <CaseForm key={JSON.stringify([props.userId, caseId, revision, state])} {...props} />;
}

function CaseForm({ request, userId, submit, verifyCapture }: Props) {
  const fields = correctionFields(request);
  const needsDate = fields.includes('birth_date');
  const importing = fields.some((field) => field !== 'birth_date');
  const [source, setSource] = useState('');
  const [draft, setDraft] = useState(() => draftFor(fields));
  const [expiry, setExpiry] = useState('');
  const [holder, setHolder] = useState(false);
  const [original, setOriginal] = useState(false);
  const [camera, setCamera] = useState(false);
  const [read, setRead] = useState<DocumentRead>();
  const isPassport = source === 'passport';
  const passport = usePassportWorker(isPassport && !!verifyCapture);
  const target = { expectedUserId: userId, expectedRevision: request.revision };
  // Recheck at the UTC date boundary even while the operator is reading the form.
  const [, refresh] = useReducer((v: number) => v + 1, 0);
  const evidenceExpiresAt = Date.parse(`${expiry}T00:00:00Z`);
  useEffect(() => {
    const delay = evidenceExpiresAt - Date.now();
    if (!(delay > 0 && delay <= 86_400_000)) return;
    const timer = window.setTimeout(refresh, delay);
    return () => window.clearTimeout(timer);
  }, [evidenceExpiresAt]);
  const expiryProblem = expiryError(expiry, read, Date.now());
  const approval = CorrectionReviewSchema.safeParse({
    ...target,
    ...observedValues(fields, draft),
    decision: 'approve',
    source,
    evidenceExpiresAt,
    holderMatched: holder,
    originalReviewed: original,
  });

  function update(values: Partial<Draft>) {
    setDraft((current) => ({ ...current, ...values }));
    setOriginal(false);
    setHolder(false);
  }

  function reset(document?: DocumentRead, printed = '') {
    setRead(document);
    setExpiry('');
    update(document ? draftFor(fields, document) : { ...draftFor(fields), date: printed });
    setCamera(false);
  }

  const dateLabel = read?.birthDate
    ? isPassport
      ? 'Matched printed birth date'
      : 'Scanned birth date'
    : 'Birth date';

  return (
    <div className="grid min-w-0 gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <strong>
          {request.state === 'disputed'
            ? importing
              ? 'Second review'
              : 'Disputed birth date'
            : importing
              ? 'Update from ID'
              : 'Birth date correction'}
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
            options={
              importing ? sources.filter(({ value }) => value !== 'attended_review') : sources
            }
            onValueChange={(value) => {
              setSource(value);
              reset();
            }}
            disabled={camera}
          />
        )}
      </FormField>
      {verifyCapture &&
        (source === 'government_id' || isPassport) &&
        (camera ? (
          <Capture
            verify={verifyCapture}
            needsDate={needsDate}
            {...(isPassport ? { printed: draft.date, passportWorker: passport.worker } : {})}
            onClose={() => {
              setCamera(false);
              if (isPassport) passport.reset();
            }}
            onDocument={(candidate) => {
              reset(reviewEvidence(candidate, importing));
              if (isPassport) passport.reset();
            }}
          />
        ) : !isPassport || passport.worker ? (
          <Button
            variant="outline"
            disabled={isPassport && needsDate && !BirthDateSchema.safeParse(draft.date).success}
            onClick={() => {
              reset(undefined, isPassport && needsDate ? draft.date : '');
              setCamera(true);
            }}
          >
            {isPassport ? 'Check passport with consent' : 'Scan US or Canadian ID with consent'}
          </Button>
        ) : null)}
      {!camera && (
        <>
          {read && <DocumentFields read={read} clear={() => reset()} />}
          <ImportFields
            fields={fields}
            draft={draft}
            update={update}
            truncated={!!read?.truncated}
            scanned={!!read}
          />
          <div className="grid min-w-0 gap-3 sm:grid-cols-2">
            {needsDate && (
              <FormField label={dateLabel}>
                {(props) => (
                  <Input
                    {...props}
                    className="min-w-0"
                    type="date"
                    value={draft.date}
                    readOnly={!!read?.birthDate}
                    autoComplete="off"
                    onChange={(event) => update({ date: event.target.value })}
                  />
                )}
              </FormField>
            )}
            <FormField label={expiryLabel(read)} error={expiryProblem}>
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
                    setHolder(false);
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
            label={
              isPassport && fields.includes('full_name')
                ? 'I checked every detail with the holder, including printed accents and punctuation'
                : importing
                  ? 'I checked these details with the holder and the original'
                  : 'I checked the original and its printed date'
            }
            checked={original}
            onCheckedChange={(v) => setOriginal(v === true)}
          />
          <div className="grid auto-cols-fr grid-flow-col gap-2 sm:flex sm:flex-wrap max-sm:[&>button]:px-2">
            <Button
              disabled={
                !!expiryProblem ||
                !approval.success ||
                approval.data.decision !== 'approve' ||
                approval.data.evidenceExpiresAt <= Date.now()
              }
              onClick={() => {
                if (!approval.success || approval.data.decision !== 'approve') return;
                if (expiryError(expiry, read, Date.now())) return refresh();
                submit(approval.data);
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
