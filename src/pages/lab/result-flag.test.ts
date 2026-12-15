import { describe, expect, it } from 'vitest';
import { autoResultFlag, initialFlagChoice } from './result-flag';

describe('result flag (QA-415)', () => {
  const range = { referenceMin: '3.5', referenceMax: '5.0' };

  it('works out H / L / N from the reference range, like the database', () => {
    expect(autoResultFlag('5.6', range)).toBe('H');
    expect(autoResultFlag('3.1', range)).toBe('L');
    expect(autoResultFlag('4.2', range)).toBe('N');
    expect(autoResultFlag(' 5.0 ', range)).toBe('N');
  });

  it('gives no flag without a range or for text results', () => {
    expect(autoResultFlag('88', { referenceMin: null, referenceMax: null })).toBeNull();
    expect(autoResultFlag('Dark yellow', range)).toBeNull();
    expect(autoResultFlag('', range)).toBeNull();
  });

  it('keeps a saved critical flag (the lab chose it), otherwise starts on Auto', () => {
    expect(initialFlagChoice({ flag: 'HH' })).toBe('HH');
    expect(initialFlagChoice({ flag: 'LL' })).toBe('LL');
    expect(initialFlagChoice({ flag: 'H' })).toBe('');
    expect(initialFlagChoice({ flag: null })).toBe('');
  });
});
