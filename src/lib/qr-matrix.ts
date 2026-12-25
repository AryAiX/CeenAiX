import QRCode from 'qrcode';

// QA-626 / B-P01: a prescription's QR code drawn without waiting (print window and PDF), from the
// qrcode library's module matrix. The text is our digits-only scan code.

export interface QrMatrix {
  size: number;
  isDark: (row: number, col: number) => boolean;
}

export const qrMatrix = (text: string): QrMatrix => {
  const { modules } = QRCode.create(text, { errorCorrectionLevel: 'M' });
  return { size: modules.size, isDark: (row, col) => modules.data[row * modules.size + col] === 1 };
};

/** The QR code as an SVG string with a 4-module quiet zone. */
export const qrSvg = (text: string, moduleSize = 3): string => {
  const { size, isDark } = qrMatrix(text);
  const quiet = 4;
  const total = (size + quiet * 2) * moduleSize;
  const cells: string[] = [];
  for (let row = 0; row < size; row += 1) {
    for (let col = 0; col < size; col += 1) {
      if (isDark(row, col)) {
        cells.push(`<rect x="${(col + quiet) * moduleSize}" y="${(row + quiet) * moduleSize}" width="${moduleSize}" height="${moduleSize}"/>`);
      }
    }
  }
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${total}" height="${total}" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges">` +
    `<rect width="100%" height="100%" fill="#fff"/><g fill="#000">${cells.join('')}</g></svg>`
  );
};
