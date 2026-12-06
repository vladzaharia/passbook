import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { PairView } from './pair-view.tsx';

describe('PairView', () => {
  it('keeps a code whose preview failed, so Pair can be pressed again', () => {
    const onPair = vi.fn();
    render(
      <PairView onPair={onPair} error="Too many tries. Wait a minute." initialCode="ABCDE12345" />,
    );
    const pair = screen.getByRole('button', { name: 'Pair' });
    expect(pair).toBeEnabled();
    fireEvent.click(pair);
    expect(onPair).toHaveBeenCalledWith('ABCDE12345');
  });

  it('starts empty and disabled without a failed code', () => {
    render(<PairView onPair={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Pair' })).toBeDisabled();
  });

  it('says whose account Scan as Admin uses', () => {
    render(<PairView onPair={vi.fn()} onAdmin={vi.fn()} adminWho="Ana" />);
    expect(screen.getByText('Signed in as Ana')).toBeInTheDocument();
    expect(screen.queryByText(/Admins make codes/)).toBeNull();
  });

  it('is a grouped one-time-code field', () => {
    render(<PairView onPair={vi.fn()} initialCode="ABCDE12345" />);
    const field = screen.getByTestId('pair-code');
    const input = field.matches('input') ? field : field.querySelector('input');
    expect(input).toHaveAttribute('autocomplete', 'one-time-code');
    expect((input as HTMLInputElement).value).toBe('ABCDE12345');
  });

  it('offers Scan QR and Sign in with Polaris ID', () => {
    render(<PairView onPair={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Scan QR' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Sign in with Polaris ID' })).toHaveAttribute(
      'href',
      '/auth/oidc/start?next=%2Fscan',
    );
  });

  it('drops Sign in with Polaris ID when a Polaris ID session exists', () => {
    render(<PairView onPair={vi.fn()} hasPolarisSession />);
    expect(screen.queryByRole('link', { name: 'Sign in with Polaris ID' })).toBeNull();
  });

  it('moves focus between the camera and the code field', () => {
    render(<PairView onPair={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Scan QR' }));
    const cancel = screen.getByRole('button', { name: 'Type code' });
    expect(cancel).toHaveFocus();
    fireEvent.click(cancel);
    expect(screen.getByTestId('pair-code').querySelector('input')).toHaveFocus();
  });

  it('drops Sign in with Polaris ID when an admin session can scan as admin', () => {
    render(<PairView onPair={vi.fn()} onAdmin={vi.fn()} />);
    expect(screen.queryByRole('link', { name: 'Sign in with Polaris ID' })).toBeNull();
  });

  it('offers Scan as staff beside Scan as Admin and calls it', () => {
    const onStaff = vi.fn();
    render(<PairView onPair={vi.fn()} onAdmin={vi.fn()} onStaff={onStaff} hasPolarisSession />);
    fireEvent.click(screen.getByRole('button', { name: 'Scan as staff' }));
    expect(onStaff).toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Scan as Admin' })).toBeInTheDocument();
  });

  it('lists Terms and Privacy as whole unbroken items with no separator to strand', () => {
    render(<PairView onPair={vi.fn()} />);
    const legal = screen.getByTestId('pair-legal');
    expect(legal.textContent).not.toContain('|');
    const items = Array.from(legal.children);
    expect(items.map((el) => el.textContent)).toEqual([
      'Terms: passbook.mobile/terms',
      'Privacy: passbook.mobile/privacy',
    ]);
    for (const el of items) expect(el).toHaveClass('whitespace-nowrap');
  });
});
