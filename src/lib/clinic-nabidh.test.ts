import { describe, expect, it } from 'vitest';
import { nabidhExpiryNotice, nabidhSubmissionLabel, parseUnsentHours, validateNabidhCredentials, validateNabidhSetup } from './clinic-nabidh';

describe('validateNabidhSetup (QA-231)', () => {
  it('needs a facility code to turn NABIDH on', () => {
    expect(validateNabidhSetup(true, '  ')).toBe('codeRequired');
    expect(validateNabidhSetup(false, '')).toBeNull();
    expect(validateNabidhSetup(true, 'CLINIC-A_1.2')).toBeNull();
  });

  it('refuses codes the database would refuse', () => {
    expect(validateNabidhSetup(false, 'has space')).toBe('codeInvalid');
    expect(validateNabidhSetup(true, 'x'.repeat(65))).toBe('codeInvalid');
  });
});

describe('parseUnsentHours', () => {
  it('accepts whole hours from 1 to 720', () => {
    expect(parseUnsentHours('48')).toEqual({ ok: true, value: 48 });
    expect(parseUnsentHours(' 720 ')).toEqual({ ok: true, value: 720 });
  });

  it.each(['0', '721', '', '1.5', '-3', 'abc'])('refuses %j', (value) => {
    expect(parseUnsentHours(value)).toEqual({ ok: false, error: 'hoursRange' });
  });
});

describe('validateNabidhCredentials', () => {
  it('needs client id, secret and an expiry that has not passed', () => {
    expect(validateNabidhCredentials({ clientId: ' ', clientSecret: '', expiry: '2026-11-29' }, '2026-11-30')).toEqual({
      clientId: 'clientIdRequired',
      clientSecret: 'clientSecretRequired',
      expiry: 'expiryRequired',
    });
    expect(validateNabidhCredentials({ clientId: 'a', clientSecret: 'b', expiry: '2026-11-30' }, '2026-11-30')).toEqual({});
  });
});

describe('nabidhSubmissionLabel', () => {
  const base = { attempts: 0, maxAttempts: 8, lastOutcome: null } as const;

  it('labels each state without claiming more than happened', () => {
    expect(nabidhSubmissionLabel({ ...base, status: 'blocked' })).toEqual({ key: 'blocked' });
    expect(nabidhSubmissionLabel({ ...base, status: 'queued' })).toEqual({ key: 'queued' });
    expect(nabidhSubmissionLabel({ ...base, status: 'queued', lastOutcome: 'not_configured' })).toEqual({ key: 'notConfigured' });
    expect(nabidhSubmissionLabel({ ...base, status: 'queued', lastOutcome: 'failed', attempts: 2 })).toEqual({
      key: 'retrying', values: { attempts: 2, max: 8 },
    });
    expect(nabidhSubmissionLabel({ ...base, status: 'sent' })).toEqual({ key: 'sent' });
    expect(nabidhSubmissionLabel({ ...base, status: 'accepted' })).toEqual({ key: 'accepted' });
    expect(nabidhSubmissionLabel({ ...base, status: 'failed', attempts: 8, lastOutcome: 'failed' })).toEqual({
      key: 'failed', values: { attempts: 8 },
    });
    expect(nabidhSubmissionLabel({ ...base, status: 'failed', attempts: 1, lastOutcome: 'rejected' })).toEqual({ key: 'rejected' });
  });
});

describe('nabidhExpiryNotice (QA-600)', () => {
  it('says expired before the clinic day, soon within 30 days, and nothing later or without a date', () => {
    expect(nabidhExpiryNotice('2026-12-22', '2026-12-23')).toBe('expired');
    expect(nabidhExpiryNotice('2026-12-23', '2026-12-23')).toBe('soon');
    expect(nabidhExpiryNotice('2027-01-22', '2026-12-23')).toBe('soon');
    expect(nabidhExpiryNotice('2027-01-23', '2026-12-23')).toBeNull();
    expect(nabidhExpiryNotice(null, '2026-12-23')).toBeNull();
    expect(nabidhExpiryNotice('not a date', '2026-12-23')).toBeNull();
  });
});
