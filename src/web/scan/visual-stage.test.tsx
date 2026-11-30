import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { STAGE_KINDS, StageVisual } from './visual-stage.tsx';

describe('stage gallery cases', () => {
  it.each(STAGE_KINDS)('%s renders', async (kind) => {
    render(<StageVisual kind={kind} />);
    expect(await screen.findAllByRole(kind === 'unpaired' ? 'button' : 'heading')).not.toHaveLength(
      0,
    );
  });
});
