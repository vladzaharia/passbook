import { opUrl } from '../../../shared/developers.ts';
import { shortDate } from '../model/dates.ts';
import { groupNotices, noticeClass } from '../model/notices.ts';
import type { Site, SiteNotice } from '../model/types.ts';

interface OpRef {
  label: string;
  href: string;
}

const OPS_SHOWN = 6;

function opRefs(site: Site): Map<string, OpRef> {
  const out = new Map<string, OpRef>();
  for (const page of site.pages)
    for (const op of page.ops)
      out.set(op.operationId, {
        label: `${op.method.toUpperCase()} ${op.path}`,
        href: opUrl(page.slug, op.anchor),
      });
  return out;
}

function OpLink({ id, refs }: { id: string; refs: Map<string, OpRef> }) {
  const ref = refs.get(id);
  return ref ? (
    <a className="cl-op mono xs" href={ref.href}>
      {ref.label}
    </a>
  ) : (
    <code className="cl-op xs">{id}</code>
  );
}

function Ops({ ops, refs }: { ops: string[]; refs: Map<string, OpRef> }) {
  const head = ops.slice(0, OPS_SHOWN);
  const rest = ops.slice(OPS_SHOWN);
  return (
    <div className="cl-ops">
      {head.map((id) => (
        <OpLink key={id} id={id} refs={refs} />
      ))}
      {rest.length ? (
        <details className="cl-fold cl-ops-more">
          <summary className="xs">{rest.length} more</summary>
          <div className="cl-ops">
            {rest.map((id) => (
              <OpLink key={id} id={id} refs={refs} />
            ))}
          </div>
        </details>
      ) : null}
    </div>
  );
}

/** One breaking notice: who it concerns, before and after, the steps, the operations. */
function Notice({ n, refs }: { n: SiteNotice; refs: Map<string, OpRef> }) {
  const gated = noticeClass(n) === 'gated';
  const noAction = n.reason === 'console-only' || n.action.length === 0;
  return (
    <article className="cl-notice" id={n.id}>
      <header className="cl-n-head">
        <h3 className="cl-n-title">{n.title}</h3>
        {gated ? <span className="pill warn">Breaking</span> : null}
        <time className="xs muted push nowrap" dateTime={n.date}>
          {shortDate(n.date)}
        </time>
      </header>
      <p className="sm cl-n-affects">{n.affects}</p>
      <div className="cl-ba">
        <div className="cl-ba-cell">
          <span className="cl-label">Before</span>
          <p className="sm">{n.before}</p>
        </div>
        <span className="cl-arrow" aria-hidden="true" />
        <div className="cl-ba-cell">
          <span className="cl-label">After</span>
          <p className="sm">{n.after}</p>
        </div>
      </div>
      <div>
        <span className="cl-label">What to do</span>
        {noAction ? (
          <p className="sm muted">No action for API clients</p>
        ) : (
          <ol className="sm cl-steps">
            {n.action.map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ol>
        )}
      </div>
      {n.ops.length ? (
        <div>
          <span className="cl-label">Operations</span>
          <Ops ops={n.ops} refs={refs} />
        </div>
      ) : null}
    </article>
  );
}

/** The versions, each with its dates and notices; then the post-sunset notices; then the folded pre-launch group. */
export function Versions({ site }: { site: Site }) {
  const refs = opRefs(site);
  const groups = groupNotices(site);
  return (
    <>
      {site.versions.map((v) => {
        const sunset = v.sunset;
        const notices = groups.byVersion(v.date);
        return (
          <section key={v.date} className="card cl-version mt4" id={`version-${v.date}`}>
            <div className="cl-v-head">
              <span className="pill accent mono">PassBook-Version: {v.date}</span>
              <span className="sm muted">Released {shortDate(v.date)}</span>
              {sunset ? (
                <span className="sm muted">Earlier behaviour ends {shortDate(sunset)}</span>
              ) : null}
            </div>
            {notices.map((n) => (
              <Notice key={n.id} n={n} refs={refs} />
            ))}
          </section>
        );
      })}
      {groups.sunset.length ? (
        <section className="card cl-version mt4">
          {groups.sunset.map((n) => (
            <Notice key={n.id} n={n} refs={refs} />
          ))}
        </section>
      ) : null}
      {groups.pre.length ? (
        <details className="card cl-fold cl-pre mt4" id="pre-launch">
          <summary>
            <span className="strong">Changed before launch</span>
            <span className="pill neutral">{groups.pre.length}</span>
          </summary>
          <div className="cl-pre-list">
            {groups.pre.map((n) => (
              <Notice key={n.id} n={n} refs={refs} />
            ))}
          </div>
        </details>
      ) : null}
    </>
  );
}
