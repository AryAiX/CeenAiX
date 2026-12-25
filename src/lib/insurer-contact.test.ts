import { describe, expect, it } from 'vitest';
import { insurerContactProblems, normalizeWebsite, safeWebsite, telHref } from './insurer-contact';

const form = (over: Partial<Parameters<typeof insurerContactProblems>[0]>) => ({ phone: '', email: '', website: '', hours: '', ...over });

describe('insurer contact details (QA-640)', () => {
  it('accepts what insurers use, and an empty form', () => {
    expect(insurerContactProblems(form({}))).toEqual([]);
    expect(insurerContactProblems(form({ phone: '+971 (4) 000-0000', email: 'help@insurer.test', website: 'www.insurer.test/help' }))).toEqual([]);
    expect(insurerContactProblems(form({ phone: '800 100' }))).toEqual([]);
  });

  it.each(['12', '800 CARE', '+()-', '1234567890123456', 'tel:800'])('refuses the phone %s', (phone) => {
    expect(insurerContactProblems(form({ phone }))).toEqual(['phone']);
  });

  it.each(['a', 'a@b', 'a@b.test?subject=x'])('refuses the email %s', (email) => {
    expect(insurerContactProblems(form({ email }))).toEqual(['email']);
  });

  it.each(['http://a.test', 'javascript:alert(1)', 'https://bank.test@evil.test', 'https://a', 'mailto:a@b.test'])('refuses the website %s', (website) => {
    expect(insurerContactProblems(form({ website }))).toEqual(['website']);
  });

  it('builds safe links', () => {
    expect(normalizeWebsite(' insurer.test ')).toBe('https://insurer.test');
    expect(telHref('+971 (4) 000-0000')).toBe('tel:+97140000000');
    expect(safeWebsite('javascript:alert(1)')).toBeNull();
    expect(safeWebsite(null)).toBeNull();
    expect(safeWebsite('https://insurer.test')).toBe('https://insurer.test');
  });
});
