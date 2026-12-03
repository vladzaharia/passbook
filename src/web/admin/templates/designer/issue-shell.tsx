import type { ReactNode } from 'react';

/** The row frame the real rows and their placeholders share, so a loaded row never changes height. */
export const ISSUE_TITLE = 'block text-sm';
export const ISSUE_SUB = 'block text-xs';
export const ISSUE_FIX = 'min-h-8 pointer-coarse:min-h-11';

export interface IssueShape {
  /** A second line: the part it points at, or "Set by PassBook". */
  sub: boolean;
  /** A one-click fix sits under the row. */
  fix: boolean;
}

export function IssueShell({
  icon,
  title,
  sub,
  fix,
  onClick,
}: {
  icon: ReactNode;
  title: ReactNode;
  sub: ReactNode;
  fix: ReactNode;
  /** Present: the row is a button; absent: a static row. */
  onClick?: (() => void) | undefined;
}) {
  const body = (
    <>
      {icon}
      <span className="min-w-0 flex-1">
        <span data-part="title" className={ISSUE_TITLE}>
          {title}
        </span>
        {sub ? (
          <span data-part="sub" className={ISSUE_SUB}>
            {sub}
          </span>
        ) : null}
      </span>
    </>
  );
  return (
    <li>
      {onClick ? (
        <button type="button" className="dz-issue" onClick={onClick}>
          {body}
        </button>
      ) : (
        <div className="dz-issue" data-static>
          {body}
        </div>
      )}
      {fix}
    </li>
  );
}
