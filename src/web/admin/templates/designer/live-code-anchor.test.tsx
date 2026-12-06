import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { LIVE_CODE_CLASH_COPY, LIVE_CODE_PLACEMENT_COPY } from '@/shared/copy/live-code.ts';
import { LiveCodeAnchorPicker } from './live-code-anchor.tsx';

const designer = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
vi.mock('./context.tsx', () => ({ useDesigner: () => designer.current }));

const poster = { generic: { headerFields: [] }, preferredStyleSchemes: ['posterEventTicket'] };
const withDoc = (liveCode?: Record<string, unknown>) => {
  const edit = vi.fn();
  designer.current = {
    doc: {
      passJson: { posterEventTicket: {}, ...poster },
      manifest: {
        scan: { actions: [], rolling: { interval: 60 } },
        ...(liveCode ? { liveCode } : {}),
      },
      assets: [],
    },
    edit,
    readOnly: false,
  };
  return edit;
};

describe('LiveCodeAnchorPicker', () => {
  it('stores a clear anchor through the op', () => {
    const edit = withDoc();
    render(<LiveCodeAnchorPicker />);
    fireEvent.click(
      screen.getByRole('radio', { name: LIVE_CODE_PLACEMENT_COPY.anchors['top-left'] }),
    );
    expect(edit).toHaveBeenCalledWith({ op: 'live-code', anchor: 'top-left' });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows the refusal sentence and makes no edit', () => {
    const edit = withDoc({ inset: { x: 20, y: 200 } });
    render(<LiveCodeAnchorPicker />);
    fireEvent.click(
      screen.getByRole('radio', { name: LIVE_CODE_PLACEMENT_COPY.anchors['top-left'] }),
    );
    expect(edit).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toBe(LIVE_CODE_CLASH_COPY.plate);
  });
});
