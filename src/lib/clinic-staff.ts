import { supabase } from './supabase';

/**
 * QA-620 (B-C04): clinic staff invites (manager decision, Parnia, 24 Dec 2026). Clinic admin and
 * super admin only; a single-use link that expires in 72 hours; a clinic admin can't grant super
 * admin; the last admin can't be removed; deactivating someone ends their sessions at once. The
 * database checks every rule; these are the calls and the plain-language errors.
 */
export const CLINIC_STAFF_ROLES = ['clinic_receptionist', 'clinic_manager', 'clinic_admin'] as const;
export type ClinicStaffRole = (typeof CLINIC_STAFF_ROLES)[number];

export const isClinicStaffRole = (value: unknown): value is ClinicStaffRole =>
  typeof value === 'string' && (CLINIC_STAFF_ROLES as readonly string[]).includes(value);

export interface ClinicStaffMember {
  memberId: string;
  userId: string;
  fullName: string | null;
  email: string | null;
  role: ClinicStaffRole;
  isActive: boolean;
  memberSince: string;
  isMe: boolean;
}

export type ClinicInviteStatus = 'pending' | 'expired' | 'accepted' | 'cancelled';

export interface ClinicStaffInvite {
  id: string;
  email: string;
  fullName: string | null;
  role: ClinicStaffRole;
  status: ClinicInviteStatus;
  expiresAt: string;
  invitedByName: string | null;
  acceptedAt: string | null;
  cancelledAt: string | null;
  createdAt: string;
}

export interface CreatedClinicInvite {
  id: string;
  token: string;
  expiresAt: string;
}

export type ClinicInvitePreview =
  | { state: 'invalid' }
  | {
      state: 'valid' | 'used' | 'cancelled' | 'expired';
      clinicName: string | null;
      role: ClinicStaffRole;
      email: string;
      fullName: string | null;
      expiresAt: string;
    };

interface StaffRow {
  member_id: string;
  user_id: string;
  full_name: string | null;
  email: string | null;
  portal_role: string;
  is_active: boolean;
  member_since: string;
  is_me: boolean;
}

interface InviteRow {
  id: string;
  email: string;
  full_name: string | null;
  portal_role: string;
  status: 'pending' | 'accepted' | 'cancelled';
  expires_at: string;
  invited_by_name: string | null;
  accepted_at: string | null;
  cancelled_at: string | null;
  created_at: string;
}

const asRole = (value: string): ClinicStaffRole => (isClinicStaffRole(value) ? value : 'clinic_receptionist');

/** A pending invite past its 72 hours shows as expired (the link no longer works). */
export const inviteStatus = (row: Pick<InviteRow, 'status' | 'expires_at'>, now: number = Date.now()): ClinicInviteStatus =>
  row.status === 'pending' && Date.parse(row.expires_at) <= now ? 'expired' : row.status;

export async function loadClinicStaff(): Promise<ClinicStaffMember[]> {
  const { data, error } = await supabase.rpc('clinic_list_staff');
  if (error) throw error;
  return ((data ?? []) as StaffRow[]).map((row) => ({
    memberId: row.member_id,
    userId: row.user_id,
    fullName: row.full_name,
    email: row.email,
    role: asRole(row.portal_role),
    isActive: row.is_active,
    memberSince: row.member_since,
    isMe: row.is_me,
  }));
}

export async function loadClinicInvites(): Promise<ClinicStaffInvite[]> {
  const { data, error } = await supabase
    .from('clinic_staff_invitations')
    .select('id, email, full_name, portal_role, status, expires_at, invited_by_name, accepted_at, cancelled_at, created_at')
    .order('created_at', { ascending: false })
    .limit(50);
  if (error) throw error;
  const now = Date.now();
  return ((data ?? []) as InviteRow[]).map((row) => ({
    id: row.id,
    email: row.email,
    fullName: row.full_name,
    role: asRole(row.portal_role),
    status: inviteStatus(row, now),
    expiresAt: row.expires_at,
    invitedByName: row.invited_by_name,
    acceptedAt: row.accepted_at,
    cancelledAt: row.cancelled_at,
    createdAt: row.created_at,
  }));
}

export async function createClinicInvite(input: { email: string; fullName: string; role: ClinicStaffRole }): Promise<CreatedClinicInvite> {
  const { data, error } = await supabase.rpc('clinic_create_staff_invitation', {
    p_email: input.email.trim(),
    p_full_name: input.fullName.trim() || null,
    p_portal_role: input.role,
  });
  if (error) throw error;
  const row = data as { id: string; token: string; expires_at: string };
  return { id: row.id, token: row.token, expiresAt: row.expires_at };
}

export async function cancelClinicInvite(id: string): Promise<void> {
  const { error } = await supabase.rpc('clinic_cancel_staff_invitation', { p_invitation_id: id });
  if (error) throw error;
}

export async function setClinicStaffRole(memberId: string, role: ClinicStaffRole): Promise<void> {
  const { error } = await supabase.rpc('clinic_set_staff_role', { p_member_id: memberId, p_portal_role: role });
  if (error) throw error;
}

export async function setClinicStaffActive(memberId: string, active: boolean): Promise<void> {
  const { error } = await supabase.rpc('clinic_set_staff_active', { p_member_id: memberId, p_active: active });
  if (error) throw error;
}

export async function previewClinicInvite(token: string): Promise<ClinicInvitePreview> {
  const { data, error } = await supabase.rpc('clinic_staff_invitation_preview', { p_token: token });
  if (error) throw error;
  const row = (data ?? { state: 'invalid' }) as {
    state: ClinicInvitePreview['state'];
    clinic_name?: string | null;
    portal_role?: string;
    email?: string;
    full_name?: string | null;
    expires_at?: string;
  };
  if (row.state === 'invalid' || !row.email) return { state: 'invalid' };
  return {
    state: row.state,
    clinicName: row.clinic_name ?? null,
    role: asRole(row.portal_role ?? ''),
    email: row.email,
    fullName: row.full_name ?? null,
    expiresAt: row.expires_at ?? '',
  };
}

export async function acceptClinicInvite(token: string): Promise<void> {
  const { error } = await supabase.rpc('clinic_accept_staff_invitation', { p_token: token });
  if (error) throw error;
}

/** The link the admin copies and sends. The token is shown only once, when the invite is made. */
export const clinicInviteLink = (token: string, origin: string = window.location.origin): string =>
  `${origin}/clinic/join?token=${encodeURIComponent(token)}`;

export const clinicJoinPath = (token: string): string => `/clinic/join?token=${encodeURIComponent(token)}`;

/** Database messages → translation keys under clinicTeam.errors. */
export const clinicStaffErrorKey = (error: unknown): string => {
  const raw = error as { code?: string; message?: string } | null;
  const message = raw?.message ?? '';
  const code = raw?.code ?? '';
  const K = 'clinicTeam.errors';
  if (message.includes('Super admin')) return `${K}.noSuperAdmin`;
  if (message.includes('at least one active admin')) return `${K}.lastAdmin`;
  if (message.includes('already on the clinic team')) return `${K}.alreadyMember`;
  if (message.includes('your own role')) return `${K}.ownRole`;
  if (message.includes('deactivate yourself')) return `${K}.self`;
  if (message.includes('valid email')) return `${K}.email`;
  if (message.includes('another clinic')) return `${K}.otherClinic`;
  if (message.includes('invited email')) return `${K}.wrongAccount`;
  if (message.includes('health records')) return `${K}.patientWithData`;
  if (message.includes('another kind of account')) return `${K}.otherAccountType`;
  if (message.includes('already used')) return `${K}.used`;
  if (message.includes('cancelled')) return `${K}.cancelled`;
  if (message.includes('expired')) return `${K}.expired`;
  if (message.includes('not valid') || code === 'P0002') return `${K}.invalid`;
  if (message.includes('not active')) return `${K}.clinicInactive`;
  if (code === '42501') return `${K}.notAllowed`;
  return `${K}.failed`;
};
