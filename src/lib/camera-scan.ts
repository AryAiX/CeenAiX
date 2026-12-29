import wasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url';
import { prepareZXingModule, readBarcodes, type ReaderOptions } from 'zxing-wasm/reader';

// QA-650 / B-P01 part 2: reads a code from a camera picture, on this device. Loaded only when a person
// opens the camera. The reader's file comes from our own site (the library's default is another company's).

export type CameraCodes = 'packs' | 'our-codes';

const FORMATS: Record<CameraCodes, ReaderOptions['formats']> = {
  packs: ['DataMatrix', 'EAN13', 'EAN8'],
  'our-codes': ['QRCode', 'Code128'],
};

prepareZXingModule({ overrides: { locateFile: () => wasmUrl } });

/** The text of the code in this picture, or null. In a pack code the GS separators are kept. */
export async function readCodeFromPicture(picture: ImageData, codes: CameraCodes): Promise<string | null> {
  const found = await readBarcodes(picture, { formats: FORMATS[codes], textMode: 'Plain', maxNumberOfSymbols: 1 });
  return found.find((code) => code.isValid && code.text)?.text ?? null;
}
