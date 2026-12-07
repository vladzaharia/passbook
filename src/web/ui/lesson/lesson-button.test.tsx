import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  tours: null as null | {
    canStartLesson: (id: string) => boolean;
    startLesson: (...a: unknown[]) => void;
  },
}));
vi.mock('../tour/tour-host.tsx', () => ({ useTours: () => m.tours }));

const { LessonButton, useLessonDock } = await import('./lesson-button.tsx');
const { setDock } = await import('./dock-store.ts');

afterEach(() => {
  m.tours = null;
  setDock({ active: null, step: null });
});

function Dock() {
  const d = useLessonDock();
  return (
    <output>
      {String(d.canStart('rehearsal-sample'))} {d.active ?? 'none'} {d.step?.n ?? '-'}
    </output>
  );
}

describe('LessonButton', () => {
  it('starts the lesson with the page context', () => {
    const startLesson = vi.fn();
    m.tours = { canStartLesson: () => true, startLesson };
    render(<LessonButton lessonId="rehearsal-sample" context={{ passId: 'p1' }} />);
    act(() => screen.getByRole('button', { name: 'Rehearse' }).click());
    expect(startLesson).toHaveBeenCalledWith('rehearsal-sample', { context: { passId: 'p1' } });
  });

  it('is hidden where the lesson cannot run', () => {
    m.tours = { canStartLesson: () => false, startLesson: vi.fn() };
    render(<LessonButton lessonId="rehearsal-sample" />);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('is hidden outside the console layout', () => {
    render(<LessonButton lessonId="rehearsal-sample" />);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('is disabled while its lesson runs', () => {
    m.tours = { canStartLesson: () => true, startLesson: vi.fn() };
    setDock({ active: 'rehearsal-sample', step: { n: 1, of: 2, title: 'x' } });
    render(<LessonButton lessonId="rehearsal-sample" />);
    expect(screen.getByRole('button', { name: 'Rehearse' }).hasAttribute('disabled')).toBe(true);
  });
});

describe('useLessonDock', () => {
  it('reports the running lesson and its step', () => {
    m.tours = { canStartLesson: () => true, startLesson: vi.fn() };
    setDock({ active: 'rehearsal-sample', step: { n: 2, of: 3, title: 'x' } });
    render(<Dock />);
    expect(screen.getByRole('status').textContent).toBe('true rehearsal-sample 2');
  });

  it('is inert outside the layout', () => {
    render(<Dock />);
    expect(screen.getByRole('status').textContent).toBe('false none -');
  });
});

describe('lesson hosts in dialogs', () => {
  it('the palette, step-up and session-ended dialogs mount a LessonHost', async () => {
    const { readFileSync } = await import('node:fs');
    for (const f of ['command-palette', 'step-up-dialog', 'session-ended-dialog']) {
      const src = readFileSync(`src/web/ui/${f}.tsx`, 'utf8');
      expect(src, f).toContain('<LessonHost />');
    }
  });
});
