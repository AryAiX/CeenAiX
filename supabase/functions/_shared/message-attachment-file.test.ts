import { describe, expect, it } from 'vitest';
import { detectMessageAttachmentType, removePhotoLocation } from './message-attachment-file';

const bytesOf = (text: string) => Uint8Array.from(text, (char) => char.charCodeAt(0));
const concat = (...parts: (Uint8Array | number[])[]) => {
  const arrays = parts.map((part) => (part instanceof Uint8Array ? part : Uint8Array.from(part)));
  const out = new Uint8Array(arrays.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of arrays) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
};
const text = (bytes: Uint8Array) => String.fromCharCode(...bytes);

/**
 * A TIFF (EXIF) block with Orientation = 6 and a GPS block holding latitude "N" 25/1 12/1 30/1.
 * Layout: header 8, IFD0 at 8 (2 entries: 2 + 24 + 4 = 30), GPS IFD at 38 (2 entries: 30), latitude data at 68.
 */
function tiffWithGps(littleEndian: boolean): Uint8Array {
  const buffer = new ArrayBuffer(92);
  const view = new DataView(buffer);
  const le = littleEndian;
  const bytes = new Uint8Array(buffer);
  bytes.set(littleEndian ? [0x49, 0x49, 0x2a, 0x00] : [0x4d, 0x4d, 0x00, 0x2a], 0);
  view.setUint32(4, 8, le);
  view.setUint16(8, 2, le);
  // Orientation (SHORT, 1) = 6
  view.setUint16(10, 0x0112, le);
  view.setUint16(12, 3, le);
  view.setUint32(14, 1, le);
  view.setUint16(18, 6, le);
  // GPS pointer (LONG, 1) = 38
  view.setUint16(22, 0x8825, le);
  view.setUint16(24, 4, le);
  view.setUint32(26, 1, le);
  view.setUint32(30, 38, le);
  view.setUint32(34, 0, le);
  // GPS IFD
  view.setUint16(38, 2, le);
  view.setUint16(40, 0x0001, le); // GPSLatitudeRef ASCII 2 "N\0"
  view.setUint16(42, 2, le);
  view.setUint32(44, 2, le);
  bytes.set([0x4e, 0x00], 48);
  view.setUint16(52, 0x0002, le); // GPSLatitude RATIONAL 3 at 68
  view.setUint16(54, 5, le);
  view.setUint32(56, 3, le);
  view.setUint32(60, 68, le);
  view.setUint32(64, 0, le);
  [25, 1, 12, 1, 30, 1].forEach((value, index) => view.setUint32(68 + index * 4, value, le));
  return bytes;
}

function jpegWithGps(littleEndian = true, xmp = '') {
  const exif = concat(bytesOf('Exif\0\0'), tiffWithGps(littleEndian));
  const app1 = concat([0xff, 0xe1, (exif.length + 2) >> 8, (exif.length + 2) & 0xff], exif);
  const xmpBytes = bytesOf(`http://ns.adobe.com/xap/1.0/\0${xmp}`);
  const app1Xmp = xmp ? concat([0xff, 0xe1, (xmpBytes.length + 2) >> 8, (xmpBytes.length + 2) & 0xff], xmpBytes) : new Uint8Array();
  return concat([0xff, 0xd8], app1, app1Xmp, [0xff, 0xda, 0x00, 0x04, 0x12, 0x34, 0xff, 0xd9]);
}

const exifStart = (bytes: Uint8Array) => text(bytes).indexOf('Exif\0\0') + 6;

function pngChunk(type: string, data: number[] | Uint8Array) {
  const body = data instanceof Uint8Array ? data : Uint8Array.from(data);
  const length = body.length;
  return concat([length >>> 24, (length >> 16) & 0xff, (length >> 8) & 0xff, length & 0xff], bytesOf(type), body, [1, 2, 3, 4]);
}
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function heic(brand: string, compatible: string[], tail: Uint8Array = new Uint8Array()) {
  const size = 16 + compatible.length * 4;
  return concat([0, 0, 0, size], bytesOf(`ftyp${brand}`), [0, 0, 0, 0], bytesOf(compatible.join('')), tail);
}

describe('detectMessageAttachmentType', () => {
  it('reads the real type from the first bytes', () => {
    expect(detectMessageAttachmentType(bytesOf('%PDF-1.7\n...'))?.mime).toBe('application/pdf');
    expect(detectMessageAttachmentType(jpegWithGps())?.mime).toBe('image/jpeg');
    expect(detectMessageAttachmentType(concat(PNG_SIGNATURE, pngChunk('IEND', [])))?.mime).toBe('image/png');
    expect(detectMessageAttachmentType(heic('heic', ['mif1', 'heic']))).toEqual({ mime: 'image/heic', ext: 'heic' });
    expect(detectMessageAttachmentType(heic('mif1', ['mif1', 'heic']))?.ext).toBe('heic');
  });

  it('refuses other files, whatever they are called', () => {
    expect(detectMessageAttachmentType(bytesOf('MZ\x90\0 program'))).toBeNull();
    expect(detectMessageAttachmentType(bytesOf('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toBeNull();
    expect(detectMessageAttachmentType(bytesOf('<html><script>alert(1)</script>'))).toBeNull();
    expect(detectMessageAttachmentType(bytesOf('PK\x03\x04 zip or docx'))).toBeNull();
    expect(detectMessageAttachmentType(heic('avif', ['mif1', 'avif']))).toBeNull();
    expect(detectMessageAttachmentType(new Uint8Array())).toBeNull();
  });
});

describe('removePhotoLocation', () => {
  it.each([true, false])('wipes the JPEG GPS block and keeps the rotation (little endian: %s)', (littleEndian) => {
    const original = jpegWithGps(littleEndian);
    const cleaned = removePhotoLocation(original, { mime: 'image/jpeg', ext: 'jpg' });
    expect(cleaned).not.toBeNull();
    const out = cleaned as Uint8Array;
    expect(out.length).toBe(original.length);

    const tiff = exifStart(out);
    const view = new DataView(out.buffer, out.byteOffset + tiff);
    expect(view.getUint16(18, littleEndian)).toBe(6); // Orientation kept
    expect(view.getUint16(38, littleEndian)).toBe(0); // GPS block now empty
    expect(Array.from(out.subarray(tiff + 38, tiff + 92)).every((value) => value === 0)).toBe(true);
    // The original is not changed.
    expect(new DataView(original.buffer, exifStart(original)).getUint32(68, littleEndian)).toBe(25);
    // The picture data is unchanged.
    expect(Array.from(out.subarray(out.length - 8))).toEqual([0xff, 0xda, 0x00, 0x04, 0x12, 0x34, 0xff, 0xd9]);
  });

  it('blanks GPS fields in XMP and keeps the rest', () => {
    const xmp =
      '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:Description exif:GPSLatitude="25,12.3N" tiff:Make="Apple">' +
      '<exif:GPSLongitude>55,16.7E</exif:GPSLongitude></rdf:Description></x:xmpmeta>';
    const original = jpegWithGps(true, xmp);
    const out = removePhotoLocation(original, { mime: 'image/jpeg', ext: 'jpg' }) as Uint8Array;
    const written = text(out);
    expect(out.length).toBe(original.length);
    expect(written).not.toContain('25,12.3N');
    expect(written).not.toContain('55,16.7E');
    expect(written).not.toMatch(/GPS/i);
    expect(written).toContain('tiff:Make="Apple"');
  });

  it('wipes GPS from the EXIF data inside a HEIC photo', () => {
    const exif = concat([0, 0, 0, 6], bytesOf('Exif\0\0'), tiffWithGps(false));
    const original = heic('heic', ['mif1', 'heic'], exif);
    const out = removePhotoLocation(original, { mime: 'image/heic', ext: 'heic' }) as Uint8Array;
    expect(out.length).toBe(original.length);
    const tiff = exifStart(out);
    expect(Array.from(out.subarray(tiff + 38, tiff + 92)).every((value) => value === 0)).toBe(true);
    expect(new DataView(out.buffer, out.byteOffset + tiff).getUint16(18, false)).toBe(6);
  });

  it('drops PNG EXIF and text chunks and keeps the image chunks as they are', () => {
    const ihdr = pngChunk('IHDR', [0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]);
    const idat = pngChunk('IDAT', [9, 9, 9]);
    const iend = pngChunk('IEND', []);
    const original = concat(
      PNG_SIGNATURE,
      ihdr,
      pngChunk('eXIf', tiffWithGps(true)),
      pngChunk('tEXt', bytesOf('Comment\0Dubai Mall')),
      pngChunk('iTXt', bytesOf('XML:com.adobe.xmp\0\0\0\0\0<exif:GPSLatitude>25</exif:GPSLatitude>')),
      idat,
      iend
    );
    const out = removePhotoLocation(original, { mime: 'image/png', ext: 'png' });
    expect(out).toEqual(concat(PNG_SIGNATURE, ihdr, idat, iend));
  });

  it('refuses a broken PNG', () => {
    const truncated = concat(PNG_SIGNATURE, pngChunk('IHDR', [0, 0, 0, 1]).subarray(0, 10));
    expect(removePhotoLocation(truncated, { mime: 'image/png', ext: 'png' })).toBeNull();
    expect(removePhotoLocation(concat(PNG_SIGNATURE, pngChunk('IHDR', [1])), { mime: 'image/png', ext: 'png' })).toBeNull();
  });

  it('leaves PDFs as they are', () => {
    const pdf = bytesOf('%PDF-1.7 Exif\0\0 text');
    expect(removePhotoLocation(pdf, { mime: 'application/pdf', ext: 'pdf' })).toBe(pdf);
  });
});
