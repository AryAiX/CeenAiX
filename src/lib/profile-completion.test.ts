import { describe, expect, it } from 'vitest';
import { profileCompletion } from './profile-completion';

describe('profileCompletion', () => {
  it('counts nothing for an empty profile', () => {
    const result = profileCompletion(null, null);
    expect(result.percent).toBe(0);
    expect(result.missing[0]).toBe('fullName');
  });

  it('needs both emergency contact name and phone', () => {
    const result = profileCompletion(
      { full_name: 'A B', date_of_birth: '1990-01-01', gender: 'f', phone: '1', emirates_id: '784', city: 'Dubai' },
      { blood_type: 'O+', emergency_contact_name: 'C', emergency_contact_phone: null }
    );
    expect(result.percent).toBe(88);
    expect(result.missing).toEqual(['emergencyContact']);
  });

  it('is 100 when everything is filled in', () => {
    const result = profileCompletion(
      { full_name: 'A B', date_of_birth: '1990-01-01', gender: 'f', phone: '1', emirates_id: '784', city: 'Dubai' },
      { blood_type: 'O+', emergency_contact_name: 'C', emergency_contact_phone: '2' }
    );
    expect(result).toEqual({ percent: 100, missing: [] });
  });
});
