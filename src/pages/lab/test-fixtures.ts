import type { LabPortalCriticalValue, LabPortalData } from '../../hooks';

/** Test data for the lab portal pages (made-up names only). */
export const labCriticalValue = (overrides: Partial<LabPortalCriticalValue> = {}): LabPortalCriticalValue => ({
  id: 'critical-1',
  patientName: 'Test Patient One',
  testName: 'Potassium',
  valueLabel: '6.8 mEq/L',
  notifiedInMinutes: null,
  status: 'pending',
  observedAt: '2026-12-04T05:45:00.000Z',
  ...overrides,
});

export const labPortalData = (overrides: Partial<LabPortalData> = {}): LabPortalData => ({
  facility: { id: 'lab-1', slug: 'qa-lab', name: 'QA Test Lab', city: 'Dubai', address: null, phone: null, email: null },
  facilityMeta: null,
  samples: [],
  rejectedSamples: [],
  imagingStudies: [],
  equipment: [],
  qcRuns: [],
  nabidhEvents: [],
  settings: [],
  criticalValues: [],
  topLabTests: [],
  topImagingStudies: [],
  volumeTrends: [],
  metrics: {
    labQueue: 0,
    labOrders: 0,
    labResults: 0,
    qualityWarnings: 0,
    imagingQueue: 0,
    imagingOrders: 0,
    radiologyReports: 0,
    imagingEquipmentWarnings: 0,
    labEquipmentWarnings: 0,
    nabidhPending: 0,
    nabidhSubmitted: 0,
    nabidhFailed: 0,
    criticalUnnotified: 0,
    completedToday: 0,
    sampleCountToday: 0,
    studyCountToday: 0,
  },
  ...overrides,
});
