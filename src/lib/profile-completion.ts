import type { PatientProfile, UserProfile } from '../types';

/** The profile details the patient can fill in on the Profile page, in the order we suggest them. */
export type ProfileField =
  | 'fullName'
  | 'dateOfBirth'
  | 'gender'
  | 'phone'
  | 'emiratesId'
  | 'city'
  | 'bloodType'
  | 'emergencyContact';

const filled = (value: string | null | undefined) => Boolean(value && value.trim());

/**
 * Front-end only: reads the profile the app already loads and counts which details are filled in.
 * Nothing is saved; the Profile page stays the place to change them.
 */
export const profileCompletion = (
  profile: Pick<UserProfile, 'full_name' | 'date_of_birth' | 'gender' | 'phone' | 'emirates_id' | 'city'> | null,
  patientProfile: Pick<PatientProfile, 'blood_type' | 'emergency_contact_name' | 'emergency_contact_phone'> | null
): { percent: number; missing: ProfileField[] } => {
  const checks: Array<[ProfileField, boolean]> = [
    ['fullName', filled(profile?.full_name)],
    ['dateOfBirth', filled(profile?.date_of_birth)],
    ['gender', filled(profile?.gender)],
    ['phone', filled(profile?.phone)],
    ['emiratesId', filled(profile?.emirates_id)],
    ['city', filled(profile?.city)],
    ['bloodType', filled(patientProfile?.blood_type)],
    [
      'emergencyContact',
      filled(patientProfile?.emergency_contact_name) && filled(patientProfile?.emergency_contact_phone),
    ],
  ];
  const done = checks.filter(([, ok]) => ok).length;
  return {
    percent: Math.round((done / checks.length) * 100),
    missing: checks.filter(([, ok]) => !ok).map(([field]) => field),
  };
};
