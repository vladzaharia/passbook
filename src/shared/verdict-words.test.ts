import { describe, expect, it } from 'vitest';
import { ScanReasonSchema } from './contracts/scan-reasons.ts';
import {
  fold,
  hasRefusalWord,
  REASON_WORDS,
  REFUSAL_WORDS,
  usableVerdictWord,
  verdictLineIssue,
  verdictSetIssue,
  verdictWordIssue,
} from './verdict-words.ts';

describe('verdictWordIssue', () => {
  it.each([
    ['Welcome, {name}', 'in'],
    ['Come on in', 'in'],
    ['Enjoy', 'value'],
    ['Please wait', 'hold'],
    ['See a staff member', 'desk'],
    ['See the desk', 'desk'],
  ] as const)('allows %s on %s', (word, slot) => {
    expect(verdictWordIssue(word, slot)).toBeNull();
  });

  it('allows any plain word without a slot', () => {
    expect(verdictWordIssue('Welcome')).toBeNull();
  });

  it('caps characters and words', () => {
    expect(verdictWordIssue('a'.repeat(21))).toMatch(/20 characters/);
    expect(verdictWordIssue('a b c d e')).toMatch(/4 words/);
    expect(verdictWordIssue('a'.repeat(20))).toBeNull();
  });

  it.each(['Denied', 'Entry refused', 'Invalid pass', 'Sorry', "Can't enter", 'CANNOT ENTER'])(
    'refuses a refusal word: %s',
    (word) => {
      expect(verdictWordIssue(word)).toMatch(/refused/);
    },
  );

  it.each(['Low balance', 'Payment due', 'Membership', 'Ticket needed', 'Too young for age'])(
    'keeps a reason off a desk or hold word: %s',
    (word) => {
      expect(verdictWordIssue(word, 'desk')).toMatch(/reason/);
      expect(verdictWordIssue(word, 'hold')).toMatch(/reason/);
    },
  );
  it('allows a reason word on a go word', () => {
    expect(verdictWordIssue('Ticket scanned', 'in')).toBeNull();
  });

  it('names a reason only through the allowlisted phrase', () => {
    expect(verdictWordIssue('See a staff member', 'hold')).toBeNull();
    expect(verdictWordIssue('See a staff member', 'desk')).toBeNull();
    expect(verdictWordIssue('See a member', 'desk')).toMatch(/reason/);
  });

  it('allows {name} only on in and out', () => {
    expect(verdictWordIssue('Hi {name}', 'out')).toBeNull();
    expect(verdictWordIssue('Hi {name}', 'value')).toMatch(/\{name\}/);
    expect(verdictWordIssue('Hi {name}', 'desk')).toMatch(/\{name\}/);
  });

  it('refuses unknown placeholders and stray braces', () => {
    expect(verdictWordIssue('Hi {email}', 'in')).toMatch(/\{name\}/);
    expect(verdictWordIssue('Hi {', 'in')).toMatch(/\{name\}/);
  });

  it('refuses a time on a hold word, not elsewhere', () => {
    expect(verdictWordIssue('Back in 5', 'hold')).toMatch(/time/);
    expect(verdictWordIssue('Wait 2 minutes', 'hold')).toMatch(/time/);
    expect(verdictWordIssue('Enjoy 2 hours', 'value')).toBeNull();
  });

  it.each(['Hi 😀', 'a@b.co', 'https://x.test', 'www.x.com', 'x.com', '<b>Hi</b>', '👋'])(
    'refuses emoji, links, handles and markup: %s',
    (word) => {
      expect(verdictWordIssue(word)).toMatch(/plain text/);
    },
  );
});

describe('verdictSetIssue', () => {
  it('needs the check-in and desk words to differ by first word', () => {
    expect(verdictSetIssue({ in: 'Welcome', desk: 'Welcome' })).not.toBeNull();
    expect(verdictSetIssue({ in: 'Please enter', desk: 'Please wait' })).not.toBeNull();
    expect(verdictSetIssue({ in: 'Welcome', desk: 'See the desk' })).toBeNull();
  });
  it('passes while either word is absent', () => {
    expect(verdictSetIssue({ in: 'Welcome' })).toBeNull();
    expect(verdictSetIssue({ desk: 'See the desk' })).toBeNull();
    expect(verdictSetIssue({})).toBeNull();
  });
});

describe('refusal words, folded', () => {
  it.each([
    'D\u0435nied',
    '\uFF24\uFF45\uFF4E\uFF49\uFF45\uFF44',
    'Inval\u00ADid pass',
    'Voided',
    'Not valid',
    'Already used',
    'Refunded',
    'Cancelled',
    'D\u00E9nied',
    'Can\u2019t enter',
  ])('refuses the look-alike %s', (word) => {
    expect(verdictWordIssue(word)).toMatch(/refused/);
  });
  it('folds accents, width, case and Cyrillic look-alikes to the same text', () => {
    expect(fold('D\u0435N\u00ECed')).toBe('denied');
  });
  it('shares one list between the template lint and the settings lint', () => {
    expect(REFUSAL_WORDS).toContain('denied');
    expect(hasRefusalWord('Entry denied')).toBe(true);
    expect(hasRefusalWord('Welcome')).toBe(false);
  });
});

describe('REASON_WORDS', () => {
  it('names every reason of the scan reason enum', () => {
    for (const reason of ScanReasonSchema.options) {
      const phrase = reason.replaceAll('_', ' ');
      if (['live pass', 'test pass', 'choose'].includes(phrase)) continue;
      expect(REASON_WORDS.some((word) => word.includes(phrase))).toBe(true);
    }
  });
});

describe('verdictLineIssue', () => {
  it('allows a plain line up to 32 characters', () => {
    expect(verdictLineIssue('Enjoy the show')).toBeNull();
    expect(verdictLineIssue('a'.repeat(33))).toMatch(/32 characters/);
  });
  it('runs the word rules on a line', () => {
    expect(verdictLineIssue('Entry denied')).toMatch(/refused/);
    expect(verdictLineIssue('Payment due', 'desk')).toMatch(/reason/);
  });
});

describe('usableVerdictWord', () => {
  it('keeps a word that passes the lint', () => {
    expect(usableVerdictWord('Welcome', 'in', 'Hello')).toBe('Welcome');
  });
  it('falls back only when the stored word now fails', () => {
    expect(usableVerdictWord('Denied', 'in', 'Hello')).toBe('Hello');
    expect(usableVerdictWord(undefined, 'in', 'Hello')).toBe('Hello');
  });
});
