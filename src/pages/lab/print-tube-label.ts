import type { TFunction } from 'i18next';
import type { LabPortalSample } from '../../hooks';

/**
 * QA-407: "Print Tube Labels" wrote the patient name, doctor and tests into a new window as raw
 * HTML (document.write), so a name containing HTML or a script ran there, and it printed a fake
 * barcode ("▐▌▌▐…"). The label is now built from text nodes only, with the order code as text.
 */
export const printTubeLabel = (sample: LabPortalSample, t: TFunction, language: string): boolean => {
  const labelWindow = window.open('', '_blank');
  if (!labelWindow) return false;
  const doc = labelWindow.document;
  const isArabic = language.startsWith('ar');

  doc.title = t('lab.tubeLabel.windowTitle', { code: sample.orderCode });
  doc.documentElement.lang = isArabic ? 'ar' : 'en';
  doc.documentElement.dir = isArabic ? 'rtl' : 'ltr';

  const style = doc.createElement('style');
  style.textContent = [
    "body { font-family: 'DM Mono', monospace; padding: 24px; }",
    '.label { border: 2px solid #000; padding: 16px; width: 320px; }',
    'h1 { font-size: 18px; margin: 0 0 8px; direction: ltr; text-align: start; }',
    'dl { display: grid; grid-template-columns: 90px 1fr; gap: 4px 12px; font-size: 12px; margin: 0; }',
    'dt { color: #555; }',
    'dd { margin: 0; }',
  ].join('\n');
  doc.head.appendChild(style);

  const label = doc.createElement('div');
  label.className = 'label';
  const heading = doc.createElement('h1');
  heading.textContent = sample.orderCode;
  label.appendChild(heading);

  const list = doc.createElement('dl');
  const rows: Array<[string, string]> = [
    [t('lab.tubeLabel.patient'), sample.patientName],
    [t('lab.tubeLabel.doctor'), sample.doctorName ?? '—'],
    [t('lab.tubeLabel.priority'), t(`lab.priority.${sample.priority}`)],
    [t('lab.tubeLabel.tests'), sample.testNames.join(', ') || '—'],
    [t('lab.tubeLabel.specimen'), sample.specimenSummary ?? '—'],
  ];
  for (const [name, value] of rows) {
    const term = doc.createElement('dt');
    term.textContent = name;
    const detail = doc.createElement('dd');
    detail.textContent = value;
    list.append(term, detail);
  }
  label.appendChild(list);
  doc.body.replaceChildren(label);

  labelWindow.focus();
  labelWindow.print();
  return true;
};
