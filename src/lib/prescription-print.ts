import { createPdfReport, drawPdfFooters, drawPdfHeader, hasArabicLetters, type PdfReport } from './pdf-report';
import { savePdf } from './save-file';
import { qrMatrix, qrSvg } from './qr-matrix';
import { formatScanCodeForReading } from './scan-codes';

/**
 * QA-137: one prescription layout for both "Print now" and "Download PDF".
 *
 * - Print: renders only the prescription in a hidden frame and opens the browser print window
 *   (window.print() on the page printed the whole screen behind the dialog).
 * - PDF: uses the shared Arabic-capable PDF builder (QA-069), wraps long text and starts a new
 *   page when the medicines don't fit, instead of running into the footer.
 *
 * All text arrives already translated, so this file has no language logic of its own.
 * QA-145: the lab order print/PDF on Lab Referrals uses the same layout, with an optional tone that
 * colours a critical or abnormal test.
 */

export interface PrescriptionPrintItem {
  /** Name shown first (the Arabic name in Arabic when there is one). */
  name: string;
  /** Second line, e.g. the canonical Latin name when the first line is Arabic. */
  secondaryName?: string | null;
  /** Dose, frequency and duration, already joined and translated. */
  detail: string;
  quantity?: string | null;
  instructions?: string | null;
  /** Colours the box: red for a critical lab result, amber for an abnormal one. */
  tone?: 'critical' | 'abnormal' | null;
}

export interface PrescriptionPrintContent {
  language: string;
  brand: string;
  title: string;
  /** Patient name, date, doctor, licence, prescription ID. */
  details: Array<{ label: string; value: string }>;
  medicationsHeading: string;
  quantityLabel: string;
  instructionsLabel: string;
  items: PrescriptionPrintItem[];
  disclaimer: string;
  footerNote: string;
  pageLabel: (page: number, total: number) => string;
  fileName: string;
  /** QA-626 (B-P01): the pharmacy scans this QR code (digits only: the prescription id + check digit). */
  scanCode?: string | null;
  /** "Pharmacy code": the words next to the QR code. */
  scanCodeLabel?: string;
}

const isRtl = (language: string) => language.toLowerCase().startsWith('ar');

export const escapeHtml = (value: string): string =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

export function prescriptionPrintHtml(content: PrescriptionPrintContent): string {
  const dir = isRtl(content.language) ? 'rtl' : 'ltr';
  const details = content.details
    .map(
      (row) =>
        `<div class="row"><span class="label">${escapeHtml(row.label)}:</span> <bdi>${escapeHtml(row.value)}</bdi></div>`
    )
    .join('');
  const items = content.items
    .map((item, index) => {
      const lines = [
        `<div class="name"><bdi>${index + 1}. ${escapeHtml(item.name)}</bdi></div>`,
        item.secondaryName ? `<div class="secondary"><bdi dir="ltr">${escapeHtml(item.secondaryName)}</bdi></div>` : '',
        `<div class="detail"><bdi>${escapeHtml(item.detail)}</bdi></div>`,
        item.quantity
          ? `<div class="detail">${escapeHtml(content.quantityLabel)}: <bdi>${escapeHtml(item.quantity)}</bdi></div>`
          : '',
        item.instructions
          ? `<div class="detail">${escapeHtml(content.instructionsLabel)}: <bdi>${escapeHtml(item.instructions)}</bdi></div>`
          : '',
      ];
      const toneClass = item.tone ? ` ${item.tone}` : '';
      return `<li class="item${toneClass}">${lines.join('')}</li>`;
    })
    .join('');

  // QA-626 (B-P01): the scan code is digits only (checked), so the SVG holds no outside text.
  const scanBlock =
    content.scanCode && /^\d+$/.test(content.scanCode)
      ? `<div class="scan">${qrSvg(content.scanCode, 3)}<div><div class="label">${escapeHtml(content.scanCodeLabel ?? '')}</div><div class="digits" dir="ltr">${escapeHtml(formatScanCodeForReading(content.scanCode))}</div></div></div>`
      : '';

  return `<!DOCTYPE html>
<html lang="${escapeHtml(content.language)}" dir="${dir}">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(content.title)}</title>
<style>
  @page { margin: 16mm; }
  body { font-family: system-ui, -apple-system, "Segoe UI", Tahoma, Arial, sans-serif; color: #0f172a; margin: 0; }
  .brand { background: #0d9488; color: #fff; padding: 8px 12px; font-weight: 700; display: flex; justify-content: space-between; }
  h1 { font-size: 20px; margin: 18px 0 10px; }
  .row { font-size: 13px; color: #475569; margin: 3px 0; }
  .label { font-weight: 600; color: #0f172a; }
  h2 { font-size: 14px; margin: 18px 0 8px; border-top: 1px solid #e2e8f0; padding-top: 12px; }
  ol { list-style: none; padding: 0; margin: 0; }
  .item { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 10px 12px; margin-bottom: 8px; break-inside: avoid; }
  .item.critical { background: #fef2f2; border-color: #fecaca; }
  .item.abnormal { background: #fffbeb; border-color: #fde68a; }
  .item.critical .name { color: #b91c1c; }
  .item.abnormal .name { color: #92400e; }
  .name { font-weight: 700; font-size: 14px; }
  .secondary { font-size: 12px; color: #64748b; }
  .detail { font-size: 12px; color: #475569; margin-top: 3px; overflow-wrap: anywhere; }
  .disclaimer { font-size: 11px; color: #94a3b8; font-style: italic; margin-top: 16px; }
  .scan { display: flex; align-items: center; gap: 12px; margin-top: 12px; break-inside: avoid; }
  .scan svg { width: 96px; height: 96px; }
  .scan .digits { font-family: ui-monospace, monospace; font-size: 10px; color: #475569; overflow-wrap: anywhere; max-width: 260px; }
  .footer { font-size: 10px; color: #94a3b8; margin-top: 12px; border-top: 1px solid #e2e8f0; padding-top: 6px; }
</style>
</head>
<body>
<div class="brand"><span>${escapeHtml(content.brand)}</span><span>${escapeHtml(content.title)}</span></div>
<h1>${escapeHtml(content.title)}</h1>
${details}
${scanBlock}
<h2>${escapeHtml(content.medicationsHeading)}</h2>
<ol>${items}</ol>
<p class="disclaimer">${escapeHtml(content.disclaimer)}</p>
<div class="footer">${escapeHtml(content.footerNote)}</div>
</body>
</html>`;
}

/** Prints only the prescription: it is rendered in a hidden frame, printed, then removed. */
export function printPrescription(content: PrescriptionPrintContent): void {
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.setAttribute('tabindex', '-1');
  frame.style.position = 'fixed';
  frame.style.right = '0';
  frame.style.bottom = '0';
  frame.style.width = '0';
  frame.style.height = '0';
  frame.style.border = '0';

  let removed = false;
  const remove = () => {
    if (removed) return;
    removed = true;
    frame.remove();
  };

  frame.onload = () => {
    const printWindow = frame.contentWindow;
    if (!printWindow) {
      remove();
      return;
    }
    printWindow.addEventListener('afterprint', () => window.setTimeout(remove, 0), { once: true });
    printWindow.focus();
    printWindow.print();
    // Some browsers never send afterprint; don't leave the frame behind.
    window.setTimeout(remove, 60_000);
  };
  frame.srcdoc = prescriptionPrintHtml(content);
  document.body.appendChild(frame);
}

const ITEM_PADDING = 4;
const LINE_HEIGHT = 5;
const FOOTER_SPACE = 18;
const TOP_AFTER_HEADER = 24;

/**
 * A "Label: value" line. When the value has no Arabic letters (a code, a range, a quantity) it is drawn
 * in its own text() call, as pdf-report asks, so an Arabic label can't flip it ("3.5-5.1" stayed
 * "5.1-3.5" when drawn as one Arabic line). Values with Arabic letters keep the combined line.
 */
interface LabeledLines {
  label: string | null;
  labelWidth: number;
  lines: string[];
}

function layoutLabeledValue(report: PdfReport, label: string, value: string, maxWidth: number): LabeledLines {
  if (hasArabicLetters(value)) {
    return { label: null, labelWidth: 0, lines: report.splitLines(`${label}: ${value}`, maxWidth) };
  }
  const labelText = `${label}:`;
  const labelWidth = report.textWidth(labelText) + 1.5;
  return { label: labelText, labelWidth, lines: report.splitLines(value, maxWidth - labelWidth) };
}

/** Builds and saves the prescription PDF, wrapping long text and adding pages when needed. */
export async function downloadPrescriptionPdf(content: PrescriptionPrintContent): Promise<void> {
  const report = await createPdfReport(content.language);
  const { doc, pageWidth, pageHeight, margin } = report;
  const contentWidth = pageWidth - margin * 2;
  const textWidth = contentWidth - ITEM_PADDING * 2;

  const newPage = () => {
    doc.addPage();
    drawPdfHeader(report, content.brand, content.title);
    return TOP_AFTER_HEADER;
  };
  const ensureSpace = (y: number, needed: number) => (y + needed > pageHeight - FOOTER_SPACE ? newPage() : y);

  drawPdfHeader(report, content.brand, content.title);
  let y = 26;

  doc.setTextColor(15, 23, 42);
  doc.setFontSize(16);
  report.setWeight('bold');
  report.text(content.title, margin, y);
  y += 9;

  doc.setFontSize(10);
  for (const row of content.details) {
    report.setWeight('bold');
    doc.setTextColor(15, 23, 42);
    const label = `${row.label}:`;
    report.text(label, margin, y);
    report.setWeight('normal');
    doc.setTextColor(71, 85, 105);
    const valueX = margin + report.textWidth(label) + 2;
    report.text(report.fitLine(row.value, contentWidth - (valueX - margin)), valueX, y);
    y += 6;
  }

  // QA-626 (B-P01): the pharmacy's QR code under the details (the same side as the text).
  if (content.scanCode && /^\d+$/.test(content.scanCode)) {
    const { size, isDark } = qrMatrix(content.scanCode);
    const box = 26;
    const cell = box / size;
    // Drawn with doc.rect, not report.rect, so an Arabic page never mirrors the code itself.
    const left = report.rtl ? pageWidth - margin - box : margin;
    doc.setFillColor(0, 0, 0);
    for (let row = 0; row < size; row += 1) {
      for (let col = 0; col < size; col += 1) {
        if (isDark(row, col)) doc.rect(left + col * cell, y + row * cell, cell, cell, 'F');
      }
    }
    doc.setFontSize(9);
    report.setWeight('bold');
    doc.setTextColor(15, 23, 42);
    report.text(content.scanCodeLabel ?? '', margin + box + 4, y + 8);
    report.setWeight('normal');
    doc.setFontSize(7);
    doc.setTextColor(71, 85, 105);
    report.text(formatScanCodeForReading(content.scanCode), margin + box + 4, y + 14);
    y += box + 4;
  }

  y += 2;
  doc.setDrawColor(226, 232, 240);
  report.line(margin, y, pageWidth - margin);
  y += 9;

  doc.setTextColor(15, 23, 42);
  doc.setFontSize(11);
  report.setWeight('bold');
  report.text(content.medicationsHeading, margin, y);
  y += 8;

  content.items.forEach((item, index) => {
    doc.setFontSize(11);
    report.setWeight('bold');
    const nameLines = report.splitLines(`${index + 1}. ${item.name}`, textWidth);
    doc.setFontSize(9);
    report.setWeight('normal');
    const secondaryLines = item.secondaryName ? report.splitLines(item.secondaryName, textWidth) : [];
    const detailLines = report.splitLines(item.detail, textWidth);
    const quantity = item.quantity ? layoutLabeledValue(report, content.quantityLabel, item.quantity, textWidth) : null;
    const instructions = item.instructions
      ? layoutLabeledValue(report, content.instructionsLabel, item.instructions, textWidth)
      : null;
    const bodyLines =
      secondaryLines.length + detailLines.length + (quantity?.lines.length ?? 0) + (instructions?.lines.length ?? 0);
    const boxHeight = ITEM_PADDING * 2 + nameLines.length * 5.5 + bodyLines * LINE_HEIGHT;

    y = ensureSpace(y, boxHeight + 4);

    if (item.tone === 'critical') doc.setFillColor(254, 242, 242);
    else if (item.tone === 'abnormal') doc.setFillColor(255, 251, 235);
    else doc.setFillColor(248, 250, 252);
    report.roundedRect(margin, y, contentWidth, boxHeight, 2);

    let lineY = y + ITEM_PADDING + 4;
    doc.setFontSize(11);
    report.setWeight('bold');
    if (item.tone === 'critical') doc.setTextColor(185, 28, 28);
    else if (item.tone === 'abnormal') doc.setTextColor(146, 64, 14);
    else doc.setTextColor(15, 23, 42);
    report.text(nameLines, margin + ITEM_PADDING, lineY, { lineHeight: 5.5 });
    lineY += nameLines.length * 5.5;

    doc.setFontSize(9);
    report.setWeight('normal');
    doc.setTextColor(100, 116, 139);
    for (const lines of [secondaryLines, detailLines]) {
      if (lines.length === 0) continue;
      report.text(lines, margin + ITEM_PADDING, lineY, { lineHeight: LINE_HEIGHT });
      lineY += lines.length * LINE_HEIGHT;
      doc.setTextColor(71, 85, 105);
    }
    for (const block of [quantity, instructions]) {
      if (!block) continue;
      if (block.label) report.text(block.label, margin + ITEM_PADDING, lineY);
      report.text(block.lines, margin + ITEM_PADDING + block.labelWidth, lineY, { lineHeight: LINE_HEIGHT });
      lineY += block.lines.length * LINE_HEIGHT;
    }

    y += boxHeight + 4;
  });

  doc.setFontSize(8);
  report.setWeight('normal');
  doc.setTextColor(148, 163, 184);
  const disclaimerLines = report.splitLines(content.disclaimer, contentWidth);
  y = ensureSpace(y + 4, disclaimerLines.length * 4 + 2);
  report.text(disclaimerLines, margin, y, { lineHeight: 4 });

  drawPdfFooters(report, content.footerNote, content.pageLabel);
  await savePdf(doc, content.fileName);
}
