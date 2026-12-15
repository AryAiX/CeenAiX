import { describe, expect, it } from 'vitest';
import type { LabPortalNabidhEvent } from '../../hooks';
import { nabidhDepartment, summarizeNabidh } from './dashboard-figures';

const event = (resourceType: string, referenceCode: string, status: LabPortalNabidhEvent['status']): LabPortalNabidhEvent => ({
  id: `${resourceType}-${referenceCode}`,
  labId: 'lab-1',
  resourceType,
  referenceCode,
  patientName: 'Test Patient',
  status,
  reason: null,
  submittedAt: null,
  createdAt: '2026-12-04T06:00:00.000Z',
});

describe('NABIDH figures (QA-387)', () => {
  it('puts each record in its department', () => {
    expect(nabidhDepartment(event('Observation', 'LAB-1', 'pending'))).toBe('lab');
    expect(nabidhDepartment(event('DiagnosticReport', 'LAB-2', 'pending'))).toBe('lab');
    expect(nabidhDepartment(event('DiagnosticReport', 'RAD-3', 'pending'))).toBe('radiology');
    expect(nabidhDepartment(event('ImagingStudy', 'MRI-4', 'pending'))).toBe('radiology');
    expect(nabidhDepartment(event('Patient', 'P-5', 'pending'))).toBeNull();
  });

  it('counts lab and radiology separately, failed records included', () => {
    const summary = summarizeNabidh([
      event('Observation', 'LAB-1', 'submitted'),
      event('Observation', 'LAB-2', 'pending'),
      event('DiagnosticReport', 'LAB-3', 'failed'),
      event('ImagingStudy', 'CT-1', 'submitted'),
    ]);

    expect(summary.lab).toEqual({ submitted: 1, total: 3, percent: 33 });
    expect(summary.radiology).toEqual({ submitted: 1, total: 1, percent: 100 });
    expect(summary).toMatchObject({ total: 4, pending: 1, failed: 1 });
  });

  it('shows 100% when everything was sent, and no percent when there is nothing', () => {
    const summary = summarizeNabidh([event('Observation', 'LAB-1', 'submitted')]);

    expect(summary.lab.percent).toBe(100);
    expect(summary.radiology).toEqual({ submitted: 0, total: 0, percent: null });
  });
});
