import type { ReactNode } from 'react';
import { KIOSK_COPY } from '../../../../shared/copy/scan-kiosk.ts';
import { SheetFrame } from '../../staff-sheet/sheet-frame.tsx';
import './kiosk-panel.css';

/** The guest panel's frame: the shared sheet frame over the attract screen, with Lobby's classes for its own rules. */
export function PanelShell({
  title,
  onBack,
  aside,
  testId,
  fixed,
  foot,
  focusKey,
  children,
}: {
  title: string;
  onBack: () => void;
  aside?: ReactNode;
  testId: string;
  /** Holds the panel's height from step to step: a flow whose steps differ in length. */
  fixed?: boolean;
  /** The primary action: a row of its own under the scrolling body, never over it. */
  foot?: ReactNode;
  /** Moves focus to the title when this changes, so a screen reader hears each new step. */
  focusKey?: string | number;
  children: ReactNode;
}) {
  return (
    <SheetFrame
      hostClass="kpanel"
      testId={testId}
      backTestId="kiosk-panel-back"
      backLabel={KIOSK_COPY.walkIn.back}
      title={title}
      onBack={onBack}
      aside={aside}
      fixed={fixed}
      foot={foot}
      footClass="kpanel-foot kpanel-foot-row"
      focusKey={focusKey}
    >
      {children}
    </SheetFrame>
  );
}

/** What a failed try says: one line, no detail. */
export function PanelNote({ children }: { children: ReactNode }) {
  return (
    <p className="kpanel-note" role="alert">
      {children}
    </p>
  );
}

/** Inputs the guest types into: no autofill, no suggestions, nothing kept. */
export const PRIVATE_INPUT = {
  autoComplete: 'off',
  autoCorrect: 'off',
  autoCapitalize: 'off',
  spellCheck: false,
} as const;
