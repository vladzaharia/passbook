import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { axe } from 'vitest-axe';
import '../../lib/test-utils.tsx';
import { PRACTICE_CASES, PracticeVisual } from '../visual-practice.tsx';

describe('practice scenarios', () => {
  for (const theme of ['light', 'dark']) {
    it.each(PRACTICE_CASES)(`%s, ${theme}: renders without axe violations`, async (scenario) => {
      document.documentElement.dataset.theme = theme;
      const { container, unmount } = render(<PracticeVisual scenario={scenario} />);
      if (['intro', 'finish', 'no-printout', 'approval-intro', 'approval-pin'].includes(scenario))
        await screen.findByRole('dialog');
      expect((await axe(container)).violations).toEqual([]);
      unmount();
      delete document.documentElement.dataset.theme;
    });
  }
});
