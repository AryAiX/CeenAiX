import type { TFunction } from 'i18next';
import type { LabPortalSample } from '../../hooks';
import { CODE128_QUIET_ZONE, code128Widths } from '../../lib/code128';
import { formatScanCodeForReading, labOrderScanCode } from '../../lib/scan-codes';

const SVG_NS = 'http://www.w3.org/2000/svg';

/** QA-626 (B-P01): the patient's CeenAiX number, the second readable identifier on the label. */
export const patientLabelNumber = (patientId: string): string => patientId.replace(/-/g, '').slice(0, 8).toUpperCase();

/** QA-626 (B-P01): a real Code 128 of the order's scan code, drawn as SVG elements (no HTML strings). */
const appendBarcode = (doc: Document, parent: HTMLElement, code: string) => {
  const widths = code128Widths(code);
  const moduleWidth = 2;
  const height = 48;
  const total = (widths.reduce((sum, width) => sum + width, 0) + CODE128_QUIET_ZONE * 2) * moduleWidth;
  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('width', String(total));
  svg.setAttribute('height', String(height));
  svg.setAttribute('viewBox', `0 0 ${total} ${height}`);
  svg.setAttribute('shape-rendering', 'crispEdges');
  svg.setAttribute('data-testid', 'tube-barcode');
  let x = CODE128_QUIET_ZONE;
  widths.forEach((width, index) => {
    if (index % 2 === 0) {
      const bar = doc.createElementNS(SVG_NS, 'rect');
      bar.setAttribute('x', String(x * moduleWidth));
      bar.setAttribute('y', '0');
      bar.setAttribute('width', String(width * moduleWidth));
      bar.setAttribute('height', String(height));
      svg.appendChild(bar);
    }
    x += width;
  });
  const wrap = doc.createElement('div');
  wrap.className = 'barcode';
  wrap.appendChild(svg);
  const digits = doc.createElement('div');
  digits.className = 'digits';
  digits.textContent = formatScanCodeForReading(code);
  wrap.appendChild(digits);
  parent.appendChild(wrap);
};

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
    '.barcode { margin: 0 0 10px; direction: ltr; }',
    '.barcode svg { display: block; max-width: 100%; }',
    '.digits { font-size: 11px; letter-spacing: 1px; }',
  ].join('\n');
  doc.head.appendChild(style);

  const label = doc.createElement('div');
  label.className = 'label';
  const heading = doc.createElement('h1');
  heading.textContent = sample.orderCode;
  label.appendChild(heading);
  const scanCode = labOrderScanCode(sample.orderCode);
  if (scanCode) appendBarcode(doc, label, scanCode);

  const list = doc.createElement('dl');
  const rows: Array<[string, string]> = [
    [t('lab.tubeLabel.patient'), sample.patientName],
    [t('scanCodes.tubeLabel.patientNumber'), patientLabelNumber(sample.patientId)],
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
