import { render, renderHook, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { BADGE_ADMIN_COPY as C } from './badges/badge-copy.ts';
import { useStaffColumns } from './staff-columns.tsx';
import { person } from './staff-test-fixtures.ts';

function badgeCell(p: ReturnType<typeof person>) {
  const { result } = renderHook(() =>
    useStaffColumns({
      canManage: false,
      now: 0,
      zone: 'UTC',
      setDialog: vi.fn(),
      onBadge: vi.fn(),
    }),
  );
  const col = result.current.find((c) => c.id === 'badge');
  const Cell = col?.cell as unknown as (ctx: { row: { original: typeof p } }) => React.ReactNode;
  return render(<>{Cell({ row: { original: p } })}</>);
}

describe('staff list badge column', () => {
  it('shows the state chip for a person with a badge', () => {
    badgeCell(person({ badgeState: 'ready' }));
    expect(screen.getByRole('button', { name: new RegExp(C.column) })).toBeInTheDocument();
    expect(screen.queryByText(C.noBadge)).toBeNull();
  });

  it('says no badge without one', () => {
    badgeCell(person({ badgeState: 'none' }));
    expect(screen.getByText(C.noBadge)).toBeInTheDocument();
  });
});
