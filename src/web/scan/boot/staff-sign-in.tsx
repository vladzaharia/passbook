import { IdCard, KeyRound, ScanLine } from 'lucide-react';
import { useCallback, useRef, useState } from 'react';
import { type AssuranceLevel, meets, staffPinLevel } from '../../../shared/contracts/assurance.ts';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import { SCAN_BADGE_COPY as COPY } from '../../../shared/copy/scan-badges.ts';
import { SCAN_STAFF_COPY } from '../../../shared/copy/scan-staff.ts';
import { useOnline } from '../../lib/online.ts';
import { CredentialChips } from '../../ui/credential-chip.tsx';
import { LevelGlyph } from '../../ui/level-glyph.tsx';
import { useNow } from '../../ui/rel-time.tsx';
import type { ScanApi } from '../api/scan-api.ts';
import type { CameraStatus } from '../machine/types.ts';
import type { ClaimsSlot } from '../platform/claims-slot.ts';
import { ScanShell } from '../ui/scan-shell.tsx';
import { StageCard } from '../ui/stage-card.tsx';
import { BadgeNote, PickRow } from './badge-parts.tsx';
import { ListenTray, PinTray } from './badge-trays.tsx';
import { StaffStart } from './staff-start.tsx';
import { badgeClock, useBadgeInput, useSignInClaims } from './use-badge-input.ts';
import { type BadgeSignInState, useBadgeSignIn } from './use-badge-sign-in.ts';

interface Props {
  session: ScanSession;
  api: ScanApi;
  refetch: () => Promise<void>;
  /** The boot's claims, shared with the runtime that follows sign-in. */
  claims?: ClaimsSlot;
  /** The gallery: a view to open on, offline forced, and the view held with no camera. */
  initial?: Partial<BadgeSignInState> & { byName?: boolean; offline?: boolean; hold?: boolean };
}

/** Which sign-in rows the org's `signIn` minimum allows; neither at Polaris ID. */
export function signInMethods(session: ScanSession): { badge: boolean; pin: boolean } {
  const badges = session.badges === true;
  const min: AssuranceLevel = session.levels?.signIn ?? 'low';
  return { badge: badges && meets('high', min), pin: meets(staffPinLevel(badges), min) };
}

/**
 * Staff sign-in. With badges off this is the staff PIN pad as before. With badges on, the sheet
 * offers "Use badge" and "Name and PIN" where each meets `signIn`, and the stage takes the result.
 */
export function StaffSignIn({ session, api, refetch, claims, initial = {} }: Props) {
  if (session.badges !== true)
    return (
      <ScanShell
        branding={session.branding}
        cardMode="boot"
        card={<StaffStart session={session} api={api} refetch={refetch} />}
      />
    );
  return (
    <BadgeSignIn session={session} api={api} refetch={refetch} claims={claims} initial={initial} />
  );
}

function BadgeSignIn({ session, api, refetch, claims: slot, initial = {} }: Props) {
  const claims = useSignInClaims(slot);
  const {
    byName: startByName = false,
    offline: forceOffline = false,
    hold = false,
    ...start
  } = initial;
  const s = useBadgeSignIn(api, claims, refetch, start);
  const video = useRef<HTMLVideoElement | null>(null);
  const listening = s.view === 'listen' && s.step === 'listening';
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
  // A camera that cannot open, with no NFC to fall back on, sends the sheet to Name and PIN.
  const lost = useRef<() => void>(() => {});
  lost.current = hold ? () => {} : () => s.cameraLost(toName);
  const nfcLive = useRef(false);
  const onCamera = useCallback((status: CameraStatus) => {
    if ((status === 'blocked' || status === 'unavailable') && !nfcLive.current) lost.current();
  }, []);
  const input = useBadgeInput(claims, session, video, listening, onCamera);
  nfcLive.current = input.nfc;
  const timeZone = session.workspace?.session.timeZone;
  const locking = s.view === 'locked';
  // The tick can be the mount time; the lock's first frame reads the clock.
  const tick = useNow(1000, locking);
  const now = locking ? Math.max(tick, badgeClock.now()) : tick;
  const lock = locking ? { until: s.lockUntil, now, ...(timeZone ? { timeZone } : {}) } : undefined;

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
              {staff.assurance ? <LevelGlyph level={staff.assurance.level} /> : null}
              {via?.factor === 'staff-pin' ? (
                <BadgeNote line={{ tone: 'warn', text: COPY.setBadgePin }} />
              ) : null}
            </div>
          </StageCard>
        }
      />
    );
  }

  // Polaris ID is the only way in at `top`, and the scanner has none for staff: the plain refusal.
  const top = !methods.badge && !methods.pin;
  const refused = s.view === 'refused' || locking || top;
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
          lock={lock}
          {...(refused ? { scene: 'sorry' as const, mood: 'sad' as const } : {})}
        >
          {top ? null : !online ? (
            <BadgeNote line={{ tone: 'bad', text: COPY.needsConnection }} />
          ) : (
            <div className="scan-picks">
              {s.view === 'choose' ? <BadgeNote line={s.line} /> : null}
              {methods.badge && !locking ? (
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
              nfc={input.nfc}
              onTapToRead={input.tapToRead}
              onName={toName}
              onClose={s.close}
            />
          ) : null}
          {s.view === 'pin' ? (
            <PinTray
              step={s.step}
              until={s.until}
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
