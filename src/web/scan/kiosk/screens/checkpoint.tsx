import { CustomerBuddy, type CustomerBuddyStatus } from '../../live/customer-buddy.tsx';
import { DAY, Form, type FormKind, MONTH, type Tone } from './checkpoint-forms.tsx';
import './kiosk-checkpoint.css';

/** The only words on the strip. Local: the shared kiosk copy file is not this package's. */
const WORKS_HERE = 'Works here';

const PARADE: [FormKind, Tone][] = [
  ['card', DAY],
  ['paper', MONTH],
  ['wallet', DAY],
  ['email', MONTH],
  ['card', MONTH],
  ['paper', DAY],
  ['wallet', MONTH],
  ['email', DAY],
];
/** Three copies keep the lane full at any width while it slides one copy per lap. */
const LANE = [0, 1, 2].flatMap((c) =>
  PARADE.map(([kind, tone], i) => ({ id: `${c}-${i}`, kind, tone })),
);

/**
 * The passes that work here: a belt carries each form under a scan arch that blinks green as it
 * passes; the buddy rides the arch and nods. One lap 36 s. Forms only, no words but the label.
 */
export function Checkpoint({ status }: { status: CustomerBuddyStatus }) {
  return (
    <section className="kcp" data-keep="art" data-testid="kiosk-checkpoint" aria-label={WORKS_HERE}>
      <p className="kcp-label">{WORKS_HERE}</p>
      <div aria-hidden className="kcp-art">
        <div className="kcp-mask">
          <div className="kcp-lane">
            {LANE.map((c) => (
              <span key={c.id} className="kcp-cell">
                <Form kind={c.kind} tone={c.tone} />
              </span>
            ))}
          </div>
        </div>
        <span className="kcp-belt" />
        <span className="kcp-leg" data-at="l" />
        <span className="kcp-leg" data-at="m" />
        <span className="kcp-leg" data-at="r" />
        <div className="kcp-arch">
          <span className="kcp-post" data-side="l" />
          <span className="kcp-post" data-side="r" />
          <span className="kcp-top" />
          <span className="kcp-led" />
          <span className="kcp-beam" />
          <div className="kcp-buddy">
            <CustomerBuddy className="cstage-buddy-art" status={status} replay={0} />
          </div>
        </div>
      </div>
    </section>
  );
}
