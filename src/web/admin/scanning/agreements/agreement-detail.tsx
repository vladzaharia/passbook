import { useState } from 'react';
import type { Agreement, AgreementVersion } from '@/shared/contracts/scan-agreements.ts';
import { publishAgreementConfirm } from '@/web/lib/confirms-agreements.ts';
import { errorMessage } from '@/web/lib/errors.ts';
import { formatShortDateIn } from '@/web/lib/format.ts';
import {
  Badge,
  Button,
  Callout,
  Card,
  CardBody,
  CardHeader,
  ConfirmDialog,
  PageHeader,
  StatusPill,
  TwoPane,
  toast,
  useFormErrors,
} from '@/web/ui/index.ts';
import { AgreementFields, AgreementReadOnly } from './agreement-fields.tsx';
import { AgreementSettings } from './agreement-settings.tsx';
import { useAddVersion, useEditVersion, usePatchAgreement, usePublishVersion } from './api.ts';
import { AGREEMENT_COPY } from './copy.ts';
import { type AgreementDraft, draftErrors, draftOf, versionBody } from './draft.ts';
import { VersionList } from './version-list.tsx';

// The server trims title and text, so compare them trimmed: a trailing newline is not a change.
const same = (a: AgreementDraft, b: AgreementDraft) =>
  a.title.trim() === b.title.trim() &&
  a.body.trim() === b.body.trim() &&
  a.requiresReaccept === b.requiresReaccept;

/**
 * One agreement: the draft is the only editable thing. A published version opens read-only, and
 * a new version starts as a draft copy of it.
 */
export function AgreementDetail({
  agreement,
  versions,
  version,
  canManage,
  zone,
  onPick,
}: {
  agreement: Agreement;
  versions: readonly AgreementVersion[];
  version: AgreementVersion | undefined;
  canManage: boolean;
  zone: string;
  onPick: (version: number) => void;
}) {
  const id = agreement.id;
  // Guests see the agreement's title; a version carries it as the title it was signed under.
  const initial = {
    ...draftOf(agreement.title, agreement.minors, version),
    title: agreement.title,
  };
  const [draft, setDraft] = useState(initial);
  const [failure, setFailure] = useState('');
  const [publishing, setPublishing] = useState(false);
  const [settings, setSettings] = useState(false);
  const add = useAddVersion(id);
  const edit = useEditVersion(id);
  const patch = usePatchAgreement();
  const publish = usePublishVersion(id);
  const archived = agreement.archivedAt !== null;
  const published = version?.publishedAt != null;
  const readOnly = !canManage || archived || published;
  const errors = draftErrors(draft);
  const check = useFormErrors(errors);
  const dirty = !same(draft, initial);
  const hasDraft = versions.some((v) => v.publishedAt === null);
  const busy = add.isPending || edit.isPending || patch.isPending || publish.isPending;
  const next = version ? version.version + (published ? 1 : 0) : 1;

  /** Writes the draft's title and text only: the agreement itself is never touched. Returns the version number. */
  async function save(): Promise<number> {
    const body = versionBody(draft);
    if (version && !published) {
      if (dirty) await edit.mutateAsync({ version: version.version, body });
      return version.version;
    }
    return (await add.mutateAsync(body)).version;
  }

  async function saveDraft() {
    setFailure('');
    if (errors.title || errors.body) return check.form.onInvalid();
    try {
      onPick(await save());
      toast.success('Draft saved');
    } catch (cause) {
      setFailure(errorMessage(cause));
    }
  }

  async function startVersion() {
    setFailure('');
    try {
      onPick((await add.mutateAsync(versionBody(draft))).version);
    } catch (cause) {
      setFailure(errorMessage(cause));
    }
  }

  const title = agreement.title;
  const settingsButton = (
    <Button variant="outline" disabled={busy} onClick={() => setSettings(true)}>
      {AGREEMENT_COPY.settings}
    </Button>
  );
  return (
    <>
      <PageHeader
        title={title}
        breadcrumbs={[
          { label: 'Scanning', to: '/admin/scanning' },
          { label: 'Agreements', to: '/admin/scanning', search: { tab: 'agreements' } },
          { label: agreement.title },
        ]}
        meta={
          <>
            <Badge>{AGREEMENT_COPY.kind[agreement.kind]}</Badge>
            <StatusPill status={archived ? 'archived' : agreement.current ? 'live' : 'draft'} />
            {agreement.current?.publishedAt ? (
              <span>
                Version {agreement.current.version} ·{' '}
                {formatShortDateIn(agreement.current.publishedAt, zone)}
              </span>
            ) : null}
          </>
        }
        actions={
          !canManage ? undefined : archived ? (
            <Button
              loading={patch.isPending}
              onClick={() =>
                void patch
                  .mutateAsync({ id, body: { archived: false } })
                  .then(() => toast.success(`${title} restored`))
                  .catch((cause) => toast.error(cause, 'Could not restore'))
              }
            >
              Restore
            </Button>
          ) : published ? (
            <>
              {settingsButton}
              {hasDraft ? undefined : (
                <Button loading={add.isPending} onClick={() => void startVersion()}>
                  {AGREEMENT_COPY.newVersion}
                </Button>
              )}
            </>
          ) : (
            <>
              {settingsButton}
              <Button
                variant="secondary"
                loading={busy && !publishing}
                onClick={() => void saveDraft()}
              >
                Save draft
              </Button>
              <Button
                disabled={busy}
                onClick={() =>
                  errors.title || errors.body ? check.form.onInvalid() : setPublishing(true)
                }
              >
                Publish version {next}
              </Button>
            </>
          )
        }
      />
      <TwoPane
        aside={
          versions.length ? (
            <VersionList
              agreement={agreement}
              versions={versions}
              shown={version?.version}
              zone={zone}
              onPick={onPick}
            />
          ) : undefined
        }
      >
        <Card>
          <CardHeader
            title={published || !canManage ? `Version ${version?.version ?? ''}` : 'Edit'}
            actions={version && !published ? <StatusPill status="draft" /> : undefined}
          />
          <CardBody className="grid gap-4">
            {failure ? <Callout tone="danger">{failure}</Callout> : null}
            {!canManage ? (
              <AgreementReadOnly draft={draft} />
            ) : (
              <>
                {published || archived ? (
                  <p className="text-sm text-fg-muted">
                    {archived ? AGREEMENT_COPY.archived : AGREEMENT_COPY.published}
                  </p>
                ) : null}
                <AgreementFields
                  draft={draft}
                  onChange={setDraft}
                  errors={check.errors}
                  disabled={readOnly}
                  withMinors={false}
                  withTitle={false}
                  withReaccept={(version?.version ?? 1) > 1}
                />
              </>
            )}
          </CardBody>
        </Card>
      </TwoPane>
      {settings ? (
        <AgreementSettings agreement={agreement} onClose={() => setSettings(false)} />
      ) : null}
      {publishing ? (
        <ConfirmDialog
          open
          onOpenChange={(open) => !open && setPublishing(false)}
          {...publishAgreementConfirm(title, next)}
          onConfirm={async () => {
            const n = await save();
            await publish.mutateAsync(n);
            onPick(n);
            toast.success(`Version ${n} published`);
          }}
        />
      ) : null}
    </>
  );
}
