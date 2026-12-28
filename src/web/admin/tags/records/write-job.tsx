import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { IdSchema, pageOf } from '@/shared/contracts/common.ts';
import {
  TAG_DEVICES_PATH,
  TAG_JOBS_PATH,
  TagDeviceSchema,
  type TagJob,
  TagJobSchema,
} from '@/shared/contracts/nfc-tag-jobs.ts';
import { api } from '@/web/lib/api.ts';
import { UserMessageError } from '@/web/lib/errors.ts';
import { formatFullIn } from '@/web/lib/format.ts';
import { isStepUp, requestStepUp } from '@/web/lib/step-up.ts';
import { localZone } from '@/web/lib/timezones.ts';
import {
  Button,
  CopyKeyValue,
  FormDialog,
  FormField,
  Input,
  Select,
  useFormErrors,
} from '@/web/ui/index.ts';
import { canMutatePass } from '../../passes/api.ts';

const devicesPath = `/api/v1${TAG_DEVICES_PATH}`;
const jobsPath = `/api/v1${TAG_JOBS_PATH}`;

export function WriteJobDialog({
  orgId,
  userId,
  onBack,
}: {
  orgId: string;
  userId: string;
  onBack: () => void;
}) {
  const client = useQueryClient();
  const [passId, setPassId] = useState('');
  const [deviceId, setDeviceId] = useState<string>();
  const [job, setJob] = useState<TagJob>();
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  const current = () => canMutatePass(client, { orgId, mode: 'test' }, userId);
  const devices = useQuery({
    queryKey: ['basic-writers', userId, orgId, 'test'],
    queryFn: ({ signal }) =>
      api.get(devicesPath, pageOf(TagDeviceSchema), {
        query: { orgId, kind: 'write', lock: 'none' },
        signal,
      }),
    staleTime: 0,
    select: (page) =>
      page.items.filter(
        (d) =>
          d.mode === 'test' &&
          d.online &&
          d.unavailable === null &&
          d.sources.some(
            (s) =>
              s.source === 'builtin' &&
              s.transport === 'nfc' &&
              s.holdVerified &&
              s.program &&
              s.tiers.includes('basic'),
          ),
      ),
  });
  const options = (devices.isSuccess ? devices.data : []).map((d) => ({
    value: d.id,
    label: d.name,
  }));
  const writer = options.find((d) => d.value === deviceId);
  const pass = passId.trim();
  const check = useFormErrors({
    passId: IdSchema.safeParse(pass).success ? undefined : 'Enter a Test pass ID.',
    deviceId: writer ? undefined : 'Choose an available scanner.',
  });

  async function create() {
    if (!writer || !pass || active.current || devices.isFetching || !current()) return;
    const task = new AbortController();
    active.current = task;
    try {
      const created = await api.post(
        jobsPath,
        TagJobSchema,
        {
          kind: 'write',
          compact: true,
          passId: pass,
          deviceId: writer.value,
          binding: 'pass',
          lock: 'none',
        },
        { query: { orgId }, signal: task.signal },
      );
      if (task.signal.aborted || !current()) return;
      if (
        created.mode !== 'test' ||
        created.kind !== 'write' ||
        created.compact !== true ||
        created.recordId !== undefined ||
        created.passId !== pass ||
        created.deviceId !== writer.value ||
        created.binding !== 'pass' ||
        created.lock !== 'none' ||
        created.targetCount !== 1 ||
        created.doneCount !== 0 ||
        created.state !== 'pending'
      )
        throw new UserMessageError('Check the write job before continuing.');
      setJob(created);
    } catch (cause) {
      if (task.signal.aborted || !current()) return;
      if (!isStepUp(cause)) throw cause;
      requestStepUp({ label: 'Prepare Basic write' });
    } finally {
      active.current = null;
    }
  }

  return (
    <FormDialog
      open
      title="Prepare Basic write"
      onOpenChange={(open) => {
        if (!open) onBack();
      }}
      cancelLabel="Back"
      check={check}
      onSubmit={create}
      submitLabel="Create write job"
      result={
        job
          ? {
              title: 'Test write job',
              body: (
                <CopyKeyValue
                  items={[
                    { label: 'Write job ID', value: job.id, copy: true },
                    {
                      label: 'Expires',
                      value: formatFullIn(job.expiresAt, localZone()),
                      mono: false,
                    },
                  ]}
                />
              ),
              doneLabel: 'Choose issuer file',
              onDone: onBack,
            }
          : undefined
      }
    >
      {({ errors, clear }) => (
        <>
          <FormField label="Test pass ID" error={check.errors.passId ?? errors.passId}>
            {(props) => (
              <Input
                {...props}
                name="passId"
                value={passId}
                maxLength={64}
                autoComplete="off"
                onChange={(e) => setPassId(e.target.value)}
              />
            )}
          </FormField>
          <FormField label="Scanner" error={check.errors.deviceId ?? errors.deviceId}>
            {(props) => (
              <Select
                {...props}
                options={options}
                value={writer?.value}
                placeholder={
                  devices.isFetching
                    ? 'Checking scanners'
                    : options.length
                      ? 'Choose a scanner'
                      : 'No compatible scanner'
                }
                disabled={devices.isFetching || !options.length}
                onValueChange={(value) => {
                  clear('deviceId');
                  setDeviceId(value);
                }}
              />
            )}
          </FormField>
          {!devices.isFetching && (devices.isError || !options.length) ? (
            <Button variant="outline" type="button" onClick={() => void devices.refetch()}>
              Refresh scanners
            </Button>
          ) : null}
        </>
      )}
    </FormDialog>
  );
}
