import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { noteServerBuild, resetStaleBuild, useStaleBuild } from './build-id.ts';

function Probe() {
  return <p>{useStaleBuild() ? 'stale' : 'fresh'}</p>;
}

describe('build id', () => {
  beforeEach(() => {
    document.head.innerHTML = '<meta name="passbook-build" content="b1">';
    resetStaleBuild();
  });
  afterEach(() => {
    document.head.innerHTML = '';
  });

  it('flags a response from another build', () => {
    render(<Probe />);
    act(() => noteServerBuild('b1'));
    expect(screen.getByText('fresh')).toBeInTheDocument();
    act(() => noteServerBuild('b2'));
    expect(screen.getByText('stale')).toBeInTheDocument();
  });

  it('ignores a missing header or a page with no build meta', () => {
    render(<Probe />);
    act(() => noteServerBuild(null));
    document.head.innerHTML = '';
    act(() => noteServerBuild('b2'));
    expect(screen.getByText('fresh')).toBeInTheDocument();
  });
});
