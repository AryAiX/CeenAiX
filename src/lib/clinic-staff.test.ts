import { describe, expect, it } from 'vitest';
import { clinicInviteLink, clinicStaffErrorKey, inviteStatus } from './clinic-staff';
import { safeInternalPath } from './safe-internal-path';

describe('clinic staff helpers (QA-620)', () => {
  it('shows a pending invite past its 72 hours as expired', () => {
    const now = Date.parse('2026-12-24T08:00:00Z');
    expect(inviteStatus({ status: 'pending', expires_at: '2026-12-24T07:59:59Z' }, now)).toBe('expired');
    expect(inviteStatus({ status: 'pending', expires_at: '2026-12-24T08:00:01Z' }, now)).toBe('pending');
    expect(inviteStatus({ status: 'accepted', expires_at: '2026-12-01T00:00:00Z' }, now)).toBe('accepted');
  });

  it('builds the join link from the token', () => {
    expect(clinicInviteLink('abc', 'https://dev.ceenaix.com')).toBe('https://dev.ceenaix.com/clinic/join?token=abc');
  });

  it('maps database refusals to plain messages', () => {
    expect(clinicStaffErrorKey({ code: '42501', message: "Super admin can't be granted from a clinic." })).toBe('clinicTeam.errors.noSuperAdmin');
    expect(clinicStaffErrorKey({ code: 'P0001', message: 'A clinic needs at least one active admin. Make someone else admin first.' })).toBe('clinicTeam.errors.lastAdmin');
    expect(clinicStaffErrorKey({ code: '42501', message: 'Sign in with the invited email address.' })).toBe('clinicTeam.errors.wrongAccount');
    expect(clinicStaffErrorKey({ code: 'P0001', message: 'This invite link has expired. Ask the clinic admin for a new link.' })).toBe('clinicTeam.errors.expired');
    expect(clinicStaffErrorKey({ code: 'P0002', message: 'This invite link is not valid.' })).toBe('clinicTeam.errors.invalid');
    expect(clinicStaffErrorKey({ code: '42501', message: 'Only a clinic admin or a super admin can invite clinic staff.' })).toBe('clinicTeam.errors.notAllowed');
    expect(clinicStaffErrorKey(new Error('network'))).toBe('clinicTeam.errors.failed');
  });

  it('follows a "redirect" only to a page on this site', () => {
    expect(safeInternalPath('/clinic/join?token=abc')).toBe('/clinic/join?token=abc');
    expect(safeInternalPath('https://evil.example')).toBeNull();
    expect(safeInternalPath('//evil.example')).toBeNull();
    expect(safeInternalPath('/\\evil.example')).toBeNull();
    expect(safeInternalPath('javascript:alert(1)')).toBeNull();
    expect(safeInternalPath(null)).toBeNull();
  });
});
