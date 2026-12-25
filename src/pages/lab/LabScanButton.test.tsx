import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import i18n from '../../i18n';
import { LabScanButton } from './LabScanButton';
import { labSample } from './test-fixtures';

const Where = () => {
  const location = useLocation();
  return <p data-testid="where">{location.pathname + location.search}</p>;
};

const samples = [
  labSample({ id: 's-collected', orderCode: 'LAB-20260407-002847', patientId: 'a1b2c3d4-0000-0000-0000-000000000000', patientName: 'Test Patient One', status: 'collected' }),
  labSample({ id: 's-ordered', orderCode: 'LAB-1A2B3C4D', patientName: 'Test Patient Two', status: 'ordered' }),
];

const renderButton = () =>
  render(
    <MemoryRouter initialEntries={['/lab/dashboard']}>
      <Routes>
        <Route path="*" element={<><LabScanButton samples={samples} /><Where /></>} />
      </Routes>
    </MemoryRouter>,
  );

afterEach(async () => {
  await i18n.changeLanguage('en');
});

describe('Lab "Scan sample" (QA-626, B-P01)', () => {
  it('shows the scanned sample with two patient identifiers and opens its results', async () => {
    const user = userEvent.setup();
    renderButton();
    await user.click(screen.getByRole('button', { name: 'Scan sample' }));
    await user.type(screen.getByLabelText('Scan or type the code'), '1202604070028470{Enter}');

    const found = screen.getByTestId('scan-found-sample');
    expect(within(found).getByText('LAB-20260407-002847')).toBeInTheDocument();
    expect(within(found).getByText('Test Patient One')).toBeInTheDocument();
    expect(within(found).getByText('A1B2C3D4')).toBeInTheDocument();
    await user.click(within(found).getByRole('button', { name: 'Open results' }));
    expect(screen.getByTestId('where')).toHaveTextContent('/lab/results?order=s-collected');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('finds a short-code sample still to collect and sends it to the queue', async () => {
    const user = userEvent.setup();
    renderButton();
    await user.click(screen.getByRole('button', { name: 'Scan sample' }));
    await user.type(screen.getByLabelText('Scan or type the code'), '304390411011{Enter}');
    await user.click(within(screen.getByTestId('scan-found-sample')).getByRole('button', { name: 'Open sample queue' }));
    expect(screen.getByTestId('where')).toHaveTextContent('/lab/queue');
  });

  it('opens nothing for a valid code that is not in this lab list', async () => {
    const user = userEvent.setup();
    renderButton();
    await user.click(screen.getByRole('button', { name: 'Scan sample' }));
    await user.type(screen.getByLabelText('Scan or type the code'), '1202612060000011{Enter}');
    expect(screen.getByRole('alert')).toHaveTextContent("No sample with this code is in your lab's list.");
    expect(screen.queryByTestId('scan-found-sample')).not.toBeInTheDocument();
  });
});
