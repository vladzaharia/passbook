import { IdCard, KeyRound, ScanLine } from 'lucide-react';
import { useRef, useState } from 'react';
import { type AssuranceLevel, meets, staffPinLevel } from '../../../shared/contracts/assurance.ts';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import { SCAN_BADGE_COPY as COPY } from '../../../shared/copy/scan-badges.ts';
import { SCAN_STAFF_COPY } from '../../../shared/copy/scan-staff.ts';
import { useOnline } from '../../lib/online.ts';
import { CredentialChips } from '../../ui/credential-chip.tsx';
import { LevelMeter } from '../../ui/level-meter.tsx';
import type { ScanApi } from '../api/scan-api.ts';
import type { CameraStatus } from '../machine/types.ts';
import { ScanShell } from '../ui/scan-shell.tsx';
import { StageCard } from '../ui/stage-card.tsx';
import { BadgeNote, PickRow } from './badge-parts.tsx';
import { ListenTray, PinTray } from './badge-trays.tsx';
import { StaffStart } from './staff-start.tsx';
import { useBadgeInput, useSignInClaims } from './use-badge-input.ts';
import { type BadgeSignInState, useBadgeSignIn } from './use-badge-sign-in.ts';

interface Props {
  session: ScanSession;
  api: ScanApi;
  refetch: () => Promise<void>;
  /** The gallery: a view to open on, and offline forced. */
  initial?: Partial<BadgeSignInState> & { byName?: boolean; offline?: boolean };
}

/** Which sign-in rows the org's `signIn` minimum allows; neither at Polaris ID. */
export function signInMethods(session: ScanSession): { badge: boolean; pin: boolean } {
  const badges = session.badges === true;
  const min: AssuranceLevel = session.levels?.signIn ?? 'low';
  return { badge: badges && meets('high', min), pin: meets(staffPinLevel(badges), min) };
}

const ignoreCamera = (_: CameraStatus) => undefined;

/**
 * Staff sign-in. With badges off this is the staff PIN pad as before. With badges on, the sheet
 * offers "Use badge" and "Name and PIN" where each meets `signIn`, and the stage takes the result.
 */
export function StaffSignIn({ session, api, refetch, initial = {} }: Props) {
  if (session.badges !== true)
    return (
      <ScanShell
        branding={session.branding}
        cardMode="boot"
        card={<StaffStart session={session} api={api} refetch={refetch} />}
      />
    );
  return <BadgeSignIn session={session} api={api} refetch={refetch} initial={initial} />;
}

function BadgeSignIn({ session, api, refetch, initial = {} }: Props) {
  const claims = useSignInClaims();
  const { byName: startByName = false, offline: forceOffline = false, ...start } = initial;
  const s = useBadgeSignIn(api, claims, refetch, start);
  const video = useRef<HTMLVideoElement | null>(null);
  const listening = s.view === 'listen' && s.step === 'listening';
  useBadgeInput(claims, session, video, listening, ignoreCamera);
  const [byName, setByName] = useState(startByName);
  const online = useOnline() && !forceOffline;
  const methods = signInMethods(session);
  const lede = session.workspace?.session.name ?? session.scanner?.name;
  const toName = methods.pin
    ? () => {
        s.close();
        setByName(true);
      }
    : undefined;

  if (byName && s.view !== 'signed')
    return (
      <ScanShell
        branding={session.branding}
        cardMode="boot"
        card={
          <StaffStart
            session={session}
            api={api}
            refetch={refetch}
            onBadge={methods.badge ? () => setByName(false) : undefined}
          />
        }
      />
    );

  if (s.view === 'signed' && s.signed?.staff) {
    const staff = s.signed.staff;
    const via = staff.assurance?.via;
    return (
      <ScanShell
        branding={session.branding}
        cardMode="boot"
        tint="green"
        card={
          <StageCard
            testId="scan-badge-signed"
            state="staff-signed"
            title={COPY.signedIn}
            lede={staff.name}
            scene="cheer"
          >
            <div className="scan-badge-signed">
              {via ? <CredentialChips credential={via} /> : null}
              {staff.assurance ? <LevelMeter level={staff.assurance.level} /> : null}
              {via?.factor === 'staff-pin' ? (
                <BadgeNote line={{ tone: 'warn', text: COPY.setBadgePin }} />
              ) : null}
            </div>
          </StageCard>
        }
      />
    );
  }

  const refused = s.view === 'refused' || s.view === 'locked';
  const top = !methods.badge && !methods.pin;
  return (
    <ScanShell
      branding={session.branding}
      cardMode="boot"
      tint={refused ? 'red' : 'none'}
      card={
        <StageCard
          testId={refused ? 'scan-badge-refused' : 'scan-badge-sheet'}
          state={refused ? 'staff-refused' : 'staff-sign-in'}
          title={refused ? (s.line?.text ?? COPY.cantSignIn) : SCAN_STAFF_COPY.title}
          lede={refused ? undefined : lede}
          {...(refused ? { scene: 'sorry' as const, mood: 'sad' as const } : {})}
        >
          {top ? (
            <BadgeNote line={{ tone: 'warn', text: COPY.needsTop }} />
          ) : !online ? (
            <BadgeNote line={{ tone: 'bad', text: COPY.needsConnection }} />
          ) : (
            <div className="scan-picks">
              {s.view === 'choose' ? <BadgeNote line={s.line} /> : null}
              {methods.badge ? (
                <PickRow
                  icon={refused ? <ScanLine size={20} /> : <IdCard size={20} />}
                  label={COPY.useBadge}
                  onClick={s.open}
                  testId="scan-badge-use"
                />
              ) : null}
              {toName ? (
                <PickRow
                  icon={<KeyRound size={20} />}
                  label={COPY.namePin}
                  onClick={toName}
                  testId="scan-badge-pin-row"
                />
              ) : null}
            </div>
          )}
          {s.view === 'listen' ? (
            <ListenTray
              step={s.step}
              line={s.line}
              video={video}
              onName={toName}
              onClose={s.close}
            />
          ) : null}
          {s.view === 'pin' ? (
            <PinTray
              step={s.step}
              pinAt={s.pinAt}
              shake={s.shake}
              line={s.line}
              onPin={s.submitPin}
              onClose={s.close}
            />
          ) : null}
        </StageCard>
      }
    />
  );
}
