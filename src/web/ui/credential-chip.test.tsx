import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { CREDENTIAL_CHIP, CredentialChips, credentialChips } from './credential-chip.tsx';
import { LevelMeter } from './level-meter.tsx';

describe('credentialChips', () => {
  it('adds + PIN for a personal PIN only', () => {
    expect(credentialChips({ factor: 'rolling', pin: 'personal' })).toEqual(['rolling', 'pin']);
    expect(credentialChips({ factor: 'rolling', pin: 'staff' })).toEqual(['rolling']);
    expect(credentialChips({ factor: 'staff-pin', pin: null })).toEqual(['staff-pin']);
  });
  it('reads an unchecked rolling read as Static, Not verified', () => {
    expect(credentialChips({ factor: 'rolling', pin: null }, { unverified: true })).toEqual([
      'static',
      'notVerified',
    ]);
  });
  it('tones dynamic teal, secrets violet, unchecked gold', () => {
    expect(CREDENTIAL_CHIP.rolling.tone).toBe('teal');
    expect(CREDENTIAL_CHIP['secure-nfc'].tone).toBe('teal');
    expect(CREDENTIAL_CHIP['basic-nfc'].tone).toBe('neutral');
    expect(CREDENTIAL_CHIP.pin.tone).toBe('violet');
    expect(CREDENTIAL_CHIP.polaris.tone).toBe('violet');
    expect(CREDENTIAL_CHIP.notVerified.tone).toBe('gold');
  });
  it('renders the labels', () => {
    render(<CredentialChips credential={{ factor: 'secure-nfc', pin: 'personal' }} />);
    expect(screen.getByText('Secure tag')).toBeTruthy();
    expect(screen.getByText('+ PIN')).toBeTruthy();
  });
});

describe('LevelMeter', () => {
  it('fills one bar per level step', () => {
    const { container, rerender } = render(<LevelMeter level="low" />);
    expect(container.querySelectorAll('i[data-on]')).toHaveLength(1);
    rerender(<LevelMeter level="top" />);
    expect(container.querySelectorAll('i[data-on]')).toHaveLength(4);
    expect(screen.getByText('Polaris ID')).toBeTruthy();
  });
});
