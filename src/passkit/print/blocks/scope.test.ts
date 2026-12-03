import { describe, expect, it } from 'vitest';
import { evalBlockText, textProblem } from './scope.ts';

describe('block scope', () => {
  it('reads display values no slot binds', () => {
    const c = {
      roles: {},
      brand: 'B',
      scope: { holder: 'Ada', venue: 'Hall', seat: '12', type: 'VIP', title: 'Show' },
    };
    expect(evalBlockText('{{holder.name}} at {{event.venue}}', c)).toBe('Ada at Hall');
    expect(evalBlockText('{{pass.seat}} {{pass.type}} {{event.title}}', c)).toBe('12 VIP Show');
  });
  it('is empty when nothing supplies the value', () => {
    expect(evalBlockText('{{holder.name}}', { roles: {}, brand: 'B' })).toBe('');
  });
  it('refuses a computed field key, so the save-time key check sees every key', () => {
    expect(textProblem('{{fields[x]}}')).toBe('fields takes a plain key.');
    expect(textProblem('{{fields.x}}')).toBeNull();
    expect(evalBlockText('{{fields[x]}}', { roles: {}, fields: { a: 'v' }, brand: 'B' })).toBe('');
  });
});
