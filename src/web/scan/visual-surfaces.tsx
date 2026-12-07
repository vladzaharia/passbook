/** The gallery surfaces that take only the query string (`?visual=1&surface=`). */
import type { ReactElement } from 'react';
import { ACCEPTED_CASES, AcceptedVisual } from './visual-accepted.tsx';
import { ACCESS_SCENARIOS, AccessVisual } from './visual-access.tsx';
import { CallManagerVisual, callCase } from './visual-call-manager.tsx';
import { DESK_PRACTICE_CASES, DeskPracticeVisual } from './visual-desk-practice.tsx';
import { DOOR_CASES, DoorVisual } from './visual-door.tsx';
import { BarVisual, barCase, pick } from './visual-input-bar.tsx';
import { KEY_SCENARIOS, KeyVisual } from './visual-key.tsx';
import { LOOK_CASES, LookVisual } from './visual-look.tsx';
import { NoticesSurface } from './visual-notices.tsx';
import { OFFLINE_SCENARIOS, OfflineVisual } from './visual-offline.tsx';
import { OVERRIDE_CASES, OverrideVisual } from './visual-override.tsx';
import { PRACTICE_CASES, PracticeVisual } from './visual-practice.tsx';
import { SoundVisual } from './visual-sound.tsx';
import { TAG_SCENARIOS, TagVisual } from './visual-tags.tsx';
import { TRAY_CASES, TrayVisual } from './visual-trays.tsx';

export function simpleSurface(surface: string, params: URLSearchParams): ReactElement | null {
  if (surface === 'override')
    return <OverrideVisual name={OVERRIDE_CASES.find((c) => c === params.get('case')) ?? 'dock'} />;
  if (surface === 'tray')
    return <TrayVisual tray={pick(TRAY_CASES, params.get('case'), 'enter')} />;
  if (surface === 'look')
    return <LookVisual scenario={LOOK_CASES.find((c) => c === params.get('case')) ?? 'found'} />;
  if (surface === 'accepted')
    return (
      <AcceptedVisual scenario={ACCEPTED_CASES.find((c) => c === params.get('case')) ?? 'start'} />
    );
  if (surface === 'desk-practice')
    return (
      <DeskPracticeVisual
        scenario={DESK_PRACTICE_CASES.find((c) => c === params.get('case')) ?? 'offer'}
      />
    );
  if (surface === 'practice')
    return <PracticeVisual scenario={pick(PRACTICE_CASES, params.get('case'), 'start')} />;
  if (surface === 'access')
    return <AccessVisual scenario={pick(ACCESS_SCENARIOS, params.get('case'), 'grant')} />;
  if (surface === 'door')
    return <DoorVisual scenario={pick(DOOR_CASES, params.get('case'), 'ready')} />;
  if (surface === 'notices') return <NoticesSurface params={params} />;
  if (surface === 'sound') return <SoundVisual muted={params.get('case') === 'muted'} />;
  if (surface === 'callmanager') return <CallManagerVisual scenario={callCase(params)} />;
  if (surface === 'bar') return <BarVisual scenario={barCase(params.get('case'))} />;
  if (surface === 'offline')
    return (
      <OfflineVisual
        scenario={OFFLINE_SCENARIOS.find((c) => c === params.get('case')) ?? 'queued'}
      />
    );
  if (surface === 'key')
    return <KeyVisual scenario={pick(KEY_SCENARIOS, params.get('case'), 'keying')} />;
  if (surface === 'tags')
    return (
      <TagVisual
        scenario={TAG_SCENARIOS.find((c) => c === params.get('case')) ?? 'assign-tag-android'}
      />
    );
  return null;
}
