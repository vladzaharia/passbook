import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { LessonMeta } from '../../../../shared/tours/lesson-types.ts';
import type { ToursApi } from '../tour-host.tsx';
import { ToursMenu } from './tours-menu.tsx';

const meta = (id: string, over: Partial<LessonMeta> = {}): LessonMeta => ({
  id,
  kind: 'lesson',
  version: 1,
  title: id,
  area: 'Scanning',
  minutes: 1,
  scope: 'org',
  paths: [],
  routes: ['/page'],
  needs: { caps: [], features: [] },
  chapters: [],
  ...over,
});

const lessons = [meta('plain'), meta('needs-device', { requiresContext: ['deviceId'] })];

vi.mock('@tanstack/react-router', () => ({ useRouterState: () => '/page' }));
vi.mock('../../../lib/org-filter.tsx', () => ({
  useAdminScope: () => ({ kind: 'org' }),
  useOrgScope: () => ({ membership: { capabilities: [] } }),
}));
vi.mock('../../lesson/catalog.ts', async (orig) => ({
  ...(await orig<typeof import('../../lesson/catalog.ts')>()),
  availableLessons: () => lessons,
}));

const tours = { progress: {}, lessons: {}, startLesson: vi.fn() } as unknown as ToursApi;

describe('Tours menu', () => {
  it('lists a lesson that needs a device only on its own page button', () => {
    render(<ToursMenu tours={tours} onPick={() => {}} />);
    expect(screen.getAllByRole('button', { name: /^plain/ }).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: /needs-device/ })).toBeNull();
  });
});
