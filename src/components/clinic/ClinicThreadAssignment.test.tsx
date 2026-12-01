import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ClinicInboxStaffMember } from '../../hooks/use-clinic-inbox-staff';
import { ClinicThreadAssignment } from './ClinicThreadAssignment';

const STAFF: ClinicInboxStaffMember[] = [
  { userId: 'admin-1', fullName: 'Amal Admin', portalRole: 'clinic_admin' },
  { userId: 'recep-1', fullName: 'Rami Reception', portalRole: 'clinic_receptionist' },
];
const THREAD = {
  facilityId: 'f1',
  facilityName: 'Marina Clinic',
  assignedStaffId: null,
  assignedStaffName: null,
  staffView: true,
};

describe('ClinicThreadAssignment (CLN-06)', () => {
  it('lets a clinic admin assign the thread to anyone in the clinic', () => {
    const onAssign = vi.fn();
    render(<ClinicThreadAssignment thread={THREAD} currentUserId="admin-1" staff={STAFF} disabled={false} onAssign={onAssign} />);
    expect(screen.getByText('Shared with Marina Clinic staff')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Assigned to'), { target: { value: 'recep-1' } });
    expect(onAssign).toHaveBeenCalledWith('recep-1');
    fireEvent.change(screen.getByLabelText('Assigned to'), { target: { value: '' } });
    expect(onAssign).toHaveBeenLastCalledWith(null);
  });

  it('lets a receptionist only take the thread or hand back their own', () => {
    const onAssign = vi.fn();
    const { rerender } = render(
      <ClinicThreadAssignment thread={THREAD} currentUserId="recep-1" staff={STAFF} disabled={false} onAssign={onAssign} />
    );
    expect(screen.queryByLabelText('Assigned to')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Assign to me' }));
    expect(onAssign).toHaveBeenCalledWith('recep-1');

    rerender(
      <ClinicThreadAssignment
        thread={{ ...THREAD, assignedStaffId: 'recep-1', assignedStaffName: 'Rami Reception' }}
        currentUserId="recep-1"
        staff={STAFF}
        disabled={false}
        onAssign={onAssign}
      />
    );
    expect(screen.getByText('Assigned to Rami Reception')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Unassign me' }));
    expect(onAssign).toHaveBeenLastCalledWith(null);
  });

  it('names a thread still assigned to someone who left the clinic', () => {
    render(
      <ClinicThreadAssignment
        thread={{ ...THREAD, assignedStaffId: 'gone-1', assignedStaffName: null }}
        currentUserId="recep-1"
        staff={STAFF}
        disabled={false}
        onAssign={vi.fn()}
      />
    );
    expect(screen.getByText('Assigned to Former staff member')).toBeInTheDocument();
  });
});
