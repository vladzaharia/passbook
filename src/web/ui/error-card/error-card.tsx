import { Check, Copy } from 'lucide-react';
import { type CSSProperties, useEffect, useId, useRef, useState } from 'react';
import type { ErrorAction } from '@/shared/copy/error-card.ts';
import { copyText } from '../../lib/clipboard.ts';
import { useDocumentTitle } from '../../lib/route-focus.tsx';
import './error-card.css';
import './error-card-face.css';
import './error-card-stub.css';
import './error-card-variants.css';
import { ErrorStage } from '../error-stage/error-stage.tsx';
import { BrandMark } from '../layout/brand-mark.tsx';
import { SurfaceLockup } from '../layout/surface-lockup.tsx';
import {
  actionHref,
  buildModel,
  detailsText,
  type ErrorCardInput,
  readBuildId,
  supportHref,
  supportRows,
} from './model.ts';
import { useRetry } from './use-retry.ts';

export interface ErrorCardProps extends ErrorCardInput {
  /** Runs an action the card cannot (search, switch account). Return true when handled. */
  onAction?: ((id: string) => boolean | undefined) | undefined;
  /** Where link actions go, by action id; an id without one runs `onAction`, or the default. */
  hrefs?: Partial<Record<string, string>> | undefined;
  /** Try again: the router's reset, a refetch. Reload when absent. */
  onRetry?: (() => unknown) | undefined;
  /** An `<h1>` in a `<main>` (a whole page); false when a shell already has one. */
  landmark?: boolean | undefined;
  /** Mounts the stage behind the card: the slug's still, then its scene. */
  stage?: boolean | undefined;
  /** Jitter source for the automatic back-off; tests inject one. */
  random?: (() => number) | undefined;
}

const wideNow = () =>
  typeof window.matchMedia === 'function' && window.matchMedia('(min-width: 900px)').matches;

/**
 * The error card ("Stub"): one card for every error page. What happened and what to do on the face;
 * the support code, request id and time on the stub, with Copy details. Client-side failures never
 * say "Reported": only a server-logged one sets `reported`.
 */
export function ErrorCard(props: ErrorCardProps) {
  const { onAction, hrefs = {}, onRetry, landmark, stage, random, ...input } = props;
  const id = useId();
  const [time] = useState(() => Date.now());
  const [build] = useState(readBuildId);
  const m = buildModel({ build, path: window.location.pathname, ...input }, time);
  const embedded = m.size === 'embedded';
  useDocumentTitle(m.title);
  const wide =
    m.size === 'column' || m.size === 'inline' || embedded || (m.size === 'auto' && wideNow());
  const [open, setOpen] = useState(
    wide && (m.audience === 'console' || m.audience === 'developer'),
  );
  const [peek, setPeek] = useState(false);
  const [copied, setCopied] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const fallback = useRef<HTMLTextAreaElement>(null);
  const reload = () => window.location.reload();
  const retry = useRetry({
    mode: m.retryMode,
    seconds: input.retrySeconds,
    until: input.retryUntil,
    untilText: m.untilText,
    hasStatusPage: actionHref(m, 'status') !== null,
    onRetry: onRetry ?? reload,
    memory: m.path,
    random,
  });

  useEffect(() => {
    if (!copied) return;
    const t = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(t);
  }, [copied]);
  useEffect(() => {
    if (!blocked) return;
    fallback.current?.focus();
    fallback.current?.select();
  }, [blocked]);

  const copy = async () => {
    const ok = await copyText(detailsText(m), 'details');
    setBlocked(!ok);
    setCopied(ok);
  };

  const button = (action: ErrorAction | null, kind: 'primary' | 'secondary') => {
    if (!action) return null;
    const href = actionHref(m, action.id, hrefs[action.id]);
    const held = action.id === 'retry' && retry.view.held;
    const onClick = (event: React.MouseEvent) => {
      if (held) return event.preventDefault();
      if (action.id === 'retry') {
        event.preventDefault();
        return retry.retryNow();
      }
      if (onAction?.(action.id) === true) return event.preventDefault();
      if (href) return;
      if (action.id === 'back') window.history.back();
      if (action.id === 'reload') reload();
    };
    return href ? (
      <a className="ec-btn" data-kind={kind} data-action={action.id} href={href} onClick={onClick}>
        {action.label}
      </a>
    ) : (
      <button
        type="button"
        className="ec-btn"
        data-kind={kind}
        data-action={action.id}
        aria-disabled={held || undefined}
        onClick={onClick}
      >
        {action.label}
      </button>
    );
  };

  const showChip = m.audience === 'console' || m.audience === 'developer';
  const chip =
    m.audience === 'developer' ? m.statusLine : m.row.code ? String(m.status) : m.row.chip;
  // Staff and embedded cards carry no lockup row; a holder page shows the org's name.
  const surfaceName =
    m.surface && m.audience !== 'holder' ? `PassBook ${m.surface}` : undefined;
  const lockup =
    m.audience === 'staff' || embedded ? null : (
      <div
        className="ec-lockup"
        role={surfaceName ? 'img' : undefined}
        aria-label={surfaceName}
      >
        {m.audience === 'holder' && m.org.name ? (
          <b>{m.org.name}</b>
        ) : m.surface && m.audience !== 'holder' ? (
          <SurfaceLockup surface={m.surface} hello={false} />
        ) : (
          <span className="wl-lk">
            <BrandMark className="text-accent-fg" />
            <span className="wl-lk-name">PassBook</span>
          </span>
        )}
      </div>
    );
  const Root = (landmark ?? !(embedded || m.size === 'inline')) ? 'main' : 'section';
  const supportLink = supportHref(m);
  const statusLink = m.audience === 'staff' ? null : actionHref(m, 'status');
  const code =
    m.supportCode && (m.audience === 'holder' || m.audience === 'staff') ? (
      <p className="ec-code">
        <span>Support code</span>
        <b dir="ltr">{m.supportCode}</b>
      </p>
    ) : null;
  const wait = { '--ec-wait': `${retry.view.wait}s` } as CSSProperties;

  return (
    <>
      {stage ? <ErrorStage slug={m.row.slug} /> : null}
      <Root
        className="ec"
        data-size={m.size}
        data-audience={m.audience}
        data-slug={m.row.slug}
        data-js=""
        data-peek={peek ? '' : undefined}
        aria-labelledby={`${id}t`}
      >
        <div className="ec-card">
          <div className="ec-face">
            {lockup || showChip ? (
              <div className="ec-top">
                {lockup}
                {showChip ? <span className="ec-chip">{chip}</span> : null}
              </div>
            ) : null}
            <h1 className="ec-title" id={`${id}t`} tabIndex={-1}>
              {m.title}
            </h1>
            <p className="ec-sentence">{m.sentence}</p>
            {m.retryMode ? (
              <p
                className="ec-retry"
                data-idle={retry.view.idle || undefined}
                data-now={retry.view.now || undefined}
                style={wait}
              >
                <span>{retry.view.text}</span>
                <i key={retry.view.key} aria-hidden="true" />
              </p>
            ) : null}
            <div className="ec-actions">
              {button(m.copy.primary, 'primary')}
              {button(m.copy.secondary, 'secondary')}
            </div>
          </div>
          <button
            type="button"
            className="ec-grab"
            aria-label="Show full card"
            aria-expanded={!peek}
            onClick={() => setPeek((p) => !p)}
          />
          <div className="ec-perf" aria-hidden="true">
            <i />
          </div>
          <div className="ec-stub">
            {m.audience === 'staff' ? code : null}
            <div className="ec-bar">
              <details
                className="ec-details"
                open={open}
                onToggle={(e) => setOpen(e.currentTarget.open)}
              >
                <summary>Details for support</summary>
                {m.audience === 'holder' ? code : null}
                {m.problem ? (
                  <pre className="ec-json">{JSON.stringify(m.problem, null, 2)}</pre>
                ) : null}
                <dl className="ec-rows">
                  {supportRows(m).map(([label, value, plain]) => (
                    <div key={label} className="ec-row">
                      <dt>{label}</dt>
                      {plain ? (
                        <dd data-plain="">{value}</dd>
                      ) : (
                        <dd>
                          <bdi dir="ltr">{value}</bdi>
                        </dd>
                      )}
                    </div>
                  ))}
                </dl>
                {m.reported && m.audience !== 'staff' ? (
                  <p className="ec-note">Reported to PassBook.</p>
                ) : null}
              </details>
              <button
                type="button"
                className="ec-btn ec-copy"
                data-copied={copied || undefined}
                onClick={copy}
              >
                {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
                <span>{copied ? 'Copied' : 'Copy details'}</span>
              </button>
              <span className="ec-sr" role="status">
                {copied
                  ? 'Details copied'
                  : blocked
                    ? 'Copy was blocked. The details are selected.'
                    : retry.say}
              </span>
            </div>
            {blocked ? (
              <div className="ec-fallback">
                <label htmlFor={`${id}f`}>Copy was blocked. Select this text and copy it.</label>
                <textarea
                  id={`${id}f`}
                  ref={fallback}
                  readOnly
                  rows={5}
                  spellCheck={false}
                  value={detailsText(m)}
                />
              </div>
            ) : null}
            <div className="ec-links">
              {statusLink ? <a href={statusLink}>Status page</a> : null}
              {m.audience === 'staff' ? null : supportLink ? (
                <a href={supportLink}>
                  {m.audience === 'holder' && m.org.name
                    ? `Contact ${m.org.name}`
                    : 'Contact support'}
                </a>
              ) : m.audience === 'holder' ? (
                <span>Ask whoever issued your pass.</span>
              ) : null}
            </div>
          </div>
        </div>
      </Root>
    </>
  );
}
