import { ChevronDown, ChevronUp, History } from 'lucide-react';
import { useState } from 'react';
import { formatDateTime } from '../../lib/format.ts';
import type { AuthedSession } from '../../lib/session.ts';
import { runFresh } from '../../lib/step-up.ts';
import {
  Button,
  Card,
  CardBody,
  CardHeader,
  ConfirmDialog,
  ListRow,
  ListRows,
  QueryFailed,
  SkeletonRows,
} from '../../ui/index.ts';
import { DetailFields } from './detail-fields.tsx';
import { EditName, NameHistory } from './name-dialogs.tsx';
import { PortraitDetails } from './portrait-details.tsx';
import { usePrivateProfile } from './use-private-profile.ts';

type Action = 'edit' | 'remove' | 'history';

function Details({ user, editing }: { user: AuthedSession['user']; editing: boolean }) {
  const { view, current, refresh, save } = usePrivateProfile(user.id);
  const [action, setAction] = useState<Action>();
  const close = () => setAction(undefined);
  function open(what: Action) {
    void runFresh(
      () => {
        if (current()) setAction(what);
      },
      { label: what === 'history' ? 'Show history' : 'Edit personal details' },
    );
  }
  if (view.state === 'loading') return <SkeletonRows label="Loading personal details" rows={2} />;
  if (view.state === 'failed')
    return <QueryFailed subject="Personal details" error={view.error} onRetry={refresh} compact />;
  if (view.state === 'setup')
    return (
      <Button asChild variant="outline">
        <a href={view.signInUrl}>Sign in with Polaris ID</a>
      </Button>
    );
  const name = view.fields.preferredName;
  return (
    <>
      <PortraitDetails editing={editing} userId={user.id} etag={view.etag} refresh={refresh} />
      <ListRows label="Personal details" className="mt-3 border-t border-border pt-3">
        <ListRow
          className="wrap-anywhere"
          title="Preferred name"
          meta={name ?? 'Not set'}
          trailing={
            editing ? (
              <Button
                size="sm"
                variant="outline"
                aria-label={name ? 'Edit preferred name' : 'Add preferred name'}
                onClick={() => open('edit')}
              >
                {name ? 'Edit' : 'Add'}
              </Button>
            ) : undefined
          }
        />
      </ListRows>
      {view.preferredNameChangedAt !== null ? (
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <span className="min-w-0 flex-1 basis-40 text-xs text-fg-muted">
            You · {formatDateTime(view.preferredNameChangedAt)}
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="ghost"
              iconStart={<History aria-hidden />}
              onClick={() => open('history')}
            >
              History
            </Button>
            {name ? (
              <Button
                size="sm"
                variant="ghost"
                aria-label="Remove preferred name"
                onClick={() => open('remove')}
              >
                Remove
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
      <DetailFields
        key={view.etag}
        editing={editing}
        view={view}
        userId={user.id}
        current={current}
        refresh={refresh}
        save={save}
      />
      {action === 'edit' ? (
        <EditName
          name={name}
          suggestion={user.name ?? null}
          close={close}
          save={(value) => save({ preferredName: value })}
        />
      ) : null}
      {action === 'remove' ? (
        <ConfirmDialog
          open
          destructive
          onOpenChange={(on) => {
            if (!on) close();
          }}
          title="Remove preferred name?"
          confirmLabel="Remove name"
          onConfirm={async () => {
            await save({ preferredName: null });
            close();
          }}
        />
      ) : null}
      {action === 'history' ? <NameHistory userId={user.id} close={close} /> : null}
    </>
  );
}

export function PersonalDetails({ session }: { session: AuthedSession }) {
  const [expanded, setExpanded] = useState(false);
  if (session.amr !== 'oidc' && !(session.amr === 'magic_link' && session.profileEditing))
    return null;
  const Chevron = expanded ? ChevronUp : ChevronDown;
  return (
    <Card>
      <CardHeader
        title="Personal details"
        actions={
          <Button
            variant="ghost"
            size="sm"
            aria-expanded={expanded}
            aria-label={expanded ? 'Hide personal details' : 'Show personal details'}
            iconEnd={<Chevron aria-hidden />}
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? 'Hide' : 'Show'}
          </Button>
        }
      />
      {expanded ? (
        <CardBody>
          <Details user={session.user} editing={session.profileEditing === true} />
        </CardBody>
      ) : null}
    </Card>
  );
}
