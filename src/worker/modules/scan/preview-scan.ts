import type { ScanDisplay } from '../../../shared/contracts/scan-display.ts';
import type { ScanOutcome } from '../../../shared/contracts/scan.ts';
import type {
  ScreenPreview,
  ScreenPreviewRequest,
  SettingsView,
} from '../../../shared/contracts/scan-settings-view.ts';
import { SCREEN_SAMPLE } from '../../../shared/screen-sample.ts';

type StaffRequest = Extract<ScreenPreviewRequest, { kind: 'scanner' | 'operator' }>;
type StaffState = StaffRequest['sample']['state'];

const sampleDisplay = (screen: 'ok' | 'heads_up' | 'refused'): ScanDisplay => ({
  v: 1,
  screen,
  templateVersion: 'v1',
  variant: null,
  identity: {
    holder: SCREEN_SAMPLE.holder.firstName,
    initials: SCREEN_SAMPLE.holder.initial,
    photo: null,
  },
  header: {
    icon: 'star',
    title: SCREEN_SAMPLE.holder.firstName,
    titleLines: 1,
    meta: SCREEN_SAMPLE.pass.tier,
    chips: [],
  },
  panels:
    screen === 'refused'
      ? []
      : [
          {
            id: 'main',
            kind: 'loyalty',
            title: SCREEN_SAMPLE.pass.title,
            icon: null,
            tone: null,
            rows: [
              {
                type: 'money',
                id: 'paid',
                label: 'Paid',
                amount: SCREEN_SAMPLE.paid.cents,
                currency: SCREEN_SAMPLE.paid.currency,
                text: SCREEN_SAMPLE.paid.text,
                before: null,
                change: null,
                low: false,
                pending: [],
              },
              {
                type: 'field',
                id: 'until',
                label: 'Good until',
                value: SCREEN_SAMPLE.until,
                icon: null,
                strong: false,
              },
            ],
          },
        ],
  notes: { staff: null, refused: null },
});

/** Whether the draft over the resolved sheet accepts LiveCode (an unset layer is the org's all-five). */
function acceptsLiveCode(request: StaffRequest, view: SettingsView): boolean {
  const drafted = request.draft.groups.acceptedCodes;
  const value =
    drafted !== undefined ? drafted : view.groups.find((g) => g.key === 'acceptedCodes')?.value;
  return !Array.isArray(value) || value.includes('livecode');
}

function outcomeOf(state: 'ok' | 'heads_up' | 'refused', liveCode: boolean): ScanOutcome {
  const { at } = SCREEN_SAMPLE;
  return {
    scanId: null,
    kind: state,
    reason: state === 'ok' ? null : state === 'heads_up' ? 'already_done' : 'expired',
    replay: false,
    action:
      state === 'ok' ? { id: 'check_in', label: 'Check in', kind: SCREEN_SAMPLE.action } : null,
    card: null,
    previous: null,
    template: { name: SCREEN_SAMPLE.pass.tier, style: 'storeCard' },
    at,
    cooldownRemainingMs: null,
    value: null,
    flags: [],
    overridable: false,
    approvals: false,
    group: null,
    counts: { today: 1, event: null, asOf: at, configRev: 1 },
    milestone: null,
    undoUntil: null,
    access: null,
    display: sampleDisplay(state),
    ...(state === 'ok' && liveCode ? { liveCode: SCREEN_SAMPLE.liveCode } : {}),
  };
}

const VIEW_STATES: Partial<Record<StaffState, 'ok' | 'heads_up' | 'refused'>> = {
  ok: 'ok',
  heads_up: 'heads_up',
  refused: 'refused',
};

/**
 * The scanner and operator preview: the fixed sample (`SCREEN_SAMPLE`) in the asked state, with
 * LiveCode verified when the draft over the level's resolved sheet accepts it. No holder, pass or
 * template is read. Ready and Look-up carry no outcome; the pane draws them from the settings.
 * `resolution` is null: the heartbeat's screen is a device report this handler does not read.
 */
export function staffPreview(request: StaffRequest, view: SettingsView): ScreenPreview {
  const shown = VIEW_STATES[request.sample.state];
  return {
    kind: request.kind,
    view: shown ? outcomeOf(shown, acceptsLiveCode(request, view)) : null,
    marks: [],
    resolution: null,
  };
}
