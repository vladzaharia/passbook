import { AI_COPY } from '../../../shared/copy/assistant.ts';

/** What the assistant sends to its provider: one muted line under the input. */
export function PrivacyNote() {
  return (
    <p data-testid="ai-privacy" className="m-0 text-xs text-fg-muted text-pretty">
      {AI_COPY.privacy}
    </p>
  );
}
