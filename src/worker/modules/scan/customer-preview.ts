import type {
  ScreenPreview,
  ScreenPreviewRequest,
} from '../../../shared/contracts/scan-settings-view.ts';
import { customerSampleView } from '../../../shared/screen-sample-customer.ts';

type CustomerRequest = Extract<ScreenPreviewRequest, { kind: 'customer' }>;
type Slots = Record<string, { word?: unknown } | string | undefined>;

const SLOTS = ['in', 'out', 'hold', 'desk'] as const;

/** The draft's verdict words, by slot: words as `{word}` or a bare string, never anything the sample view could not carry. */
function draftWords(draft: CustomerRequest['draft']) {
  const slots = draft.groups.words;
  if (slots === null || typeof slots !== 'object' || Array.isArray(slots)) return {};
  const words: Partial<Record<(typeof SLOTS)[number], string>> = {};
  for (const slot of SLOTS) {
    const raw = (slots as Slots)[slot];
    const word = typeof raw === 'string' ? raw : raw?.word;
    if (typeof word === 'string' && word.length > 0 && word.length <= 40) words[slot] = word;
  }
  return words;
}

/**
 * The `customer` branch of `POST /screen-preview`: the view a guest screen would be sent for the
 * draft's words over `SCREEN_SAMPLE`. Sample data only; no template, holder, pass or write.
 * Defined against the C1 types: V1a's route and settings port call it when they land.
 */
export function customerScreenPreview(req: CustomerRequest): ScreenPreview {
  return {
    kind: 'customer',
    view: customerSampleView(req.sample.state, {
      words: draftWords(req.draft),
      partial: req.sample.partial,
    }),
    marks: [],
    resolution: null,
  };
}
