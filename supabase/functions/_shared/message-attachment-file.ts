// QA-622 / B-D02: server-side checks for files sent in messages.
//
// - The real type comes from the file's first bytes, never from its name or the browser:
//   PDF, JPEG, PNG or HEIC only.
// - Location (GPS) data is removed from photos before they are stored:
//   * JPEG and HEIC: the GPS block of the EXIF data is wiped in place (same file length, so the
//     image and its other details such as rotation stay as they are), and GPS fields in XMP
//     metadata are blanked;
//   * PNG: the EXIF and text metadata chunks are dropped.

export const MESSAGE_ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;

export type MessageAttachmentKind =
  | { mime: 'application/pdf'; ext: 'pdf' }
  | { mime: 'image/jpeg'; ext: 'jpg' }
  | { mime: 'image/png'; ext: 'png' }
  | { mime: 'image/heic'; ext: 'heic' };

const PDF: MessageAttachmentKind = { mime: 'application/pdf', ext: 'pdf' };
const JPEG: MessageAttachmentKind = { mime: 'image/jpeg', ext: 'jpg' };
const PNG: MessageAttachmentKind = { mime: 'image/png', ext: 'png' };
const HEIC: MessageAttachmentKind = { mime: 'image/heic', ext: 'heic' };

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const HEIC_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis']);

const startsWith = (bytes: Uint8Array, signature: number[], offset = 0) =>
  bytes.length >= offset + signature.length && signature.every((value, index) => bytes[offset + index] === value);

const ascii = (bytes: Uint8Array, start: number, length: number) =>
  String.fromCharCode(...bytes.subarray(start, start + length));

const u32be = (bytes: Uint8Array, offset: number) =>
  ((bytes[offset] << 24) >>> 0) + (bytes[offset + 1] << 16) + (bytes[offset + 2] << 8) + bytes[offset + 3];

/** The file's real type from its first bytes, or null when it is not an allowed type. */
export function detectMessageAttachmentType(bytes: Uint8Array): MessageAttachmentKind | null {
  if (startsWith(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) return PDF; // "%PDF-"
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return JPEG;
  if (startsWith(bytes, PNG_SIGNATURE)) return PNG;

  if (bytes.length >= 16 && ascii(bytes, 4, 4) === 'ftyp') {
    const boxEnd = Math.min(u32be(bytes, 0), bytes.length);
    const brands = [ascii(bytes, 8, 4)];
    for (let offset = 16; offset + 4 <= boxEnd; offset += 4) {
      brands.push(ascii(bytes, offset, 4));
    }
    if (brands.some((brand) => HEIC_BRANDS.has(brand))) return HEIC;
  }

  return null;
}

// --- EXIF GPS -------------------------------------------------------------------------------

const TIFF_TYPE_SIZES: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8 };
const GPS_IFD_POINTER_TAG = 0x8825;

function wipeGpsInTiff(out: Uint8Array, tiff: number): boolean {
  const little = out[tiff] === 0x49 && out[tiff + 1] === 0x49 && out[tiff + 2] === 0x2a && out[tiff + 3] === 0x00;
  const big = out[tiff] === 0x4d && out[tiff + 1] === 0x4d && out[tiff + 2] === 0x00 && out[tiff + 3] === 0x2a;
  if (!little && !big) return false;

  const end = out.length;
  const u16 = (at: number) => (little ? out[at] | (out[at + 1] << 8) : (out[at] << 8) | out[at + 1]);
  const u32 = (at: number) =>
    little
      ? (out[at] | (out[at + 1] << 8) | (out[at + 2] << 16) | (out[at + 3] << 24)) >>> 0
      : u32be(out, at);
  const inside = (at: number, length: number) => at >= tiff && at + length <= end;

  let wiped = false;
  let ifdOffset = u32(tiff + 4);
  // IFD0, then IFD1 (the thumbnail); a GPS pointer is normally only in IFD0.
  for (let ifdIndex = 0; ifdIndex < 2 && ifdOffset; ifdIndex += 1) {
    const ifd = tiff + ifdOffset;
    if (!inside(ifd, 2)) break;
    const count = u16(ifd);
    if (!inside(ifd + 2, count * 12 + 4)) break;

    for (let entryIndex = 0; entryIndex < count; entryIndex += 1) {
      const entry = ifd + 2 + entryIndex * 12;
      if (u16(entry) !== GPS_IFD_POINTER_TAG) continue;
      const gps = tiff + u32(entry + 8);
      if (!inside(gps, 2)) continue;
      const gpsCount = u16(gps);
      if (!inside(gps + 2, gpsCount * 12)) continue;

      for (let gpsIndex = 0; gpsIndex < gpsCount; gpsIndex += 1) {
        const gpsEntry = gps + 2 + gpsIndex * 12;
        const size = (TIFF_TYPE_SIZES[u16(gpsEntry + 2)] ?? 0) * u32(gpsEntry + 4);
        if (size > 4) {
          const data = tiff + u32(gpsEntry + 8);
          if (inside(data, size)) out.fill(0, data, data + size);
        }
      }
      // An empty GPS block: count 0 and every former entry zeroed.
      out.fill(0, gps, Math.min(gps + 2 + gpsCount * 12 + 4, end));
      wiped = true;
    }

    ifdOffset = u32(ifd + 2 + count * 12);
  }
  return wiped;
}

/** Wipes the GPS block of every EXIF record ("Exif\0\0" + TIFF) in place. */
function wipeExifGps(out: Uint8Array): void {
  for (let index = 0; index + 10 <= out.length; index += 1) {
    if (
      out[index] === 0x45 &&
      out[index + 1] === 0x78 &&
      out[index + 2] === 0x69 &&
      out[index + 3] === 0x66 &&
      out[index + 4] === 0 &&
      out[index + 5] === 0
    ) {
      wipeGpsInTiff(out, index + 6);
    }
  }
}

// --- XMP GPS --------------------------------------------------------------------------------

const toLatin1 = (bytes: Uint8Array) => {
  let text = '';
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    text += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return text;
};

const XMP_GPS_ATTRIBUTE = /[A-Za-z][\w-]*:gps\w*\s*=\s*("[^"]*"|'[^']*')/gi;
const XMP_GPS_ELEMENT = /<([A-Za-z][\w-]*:gps\w*)\b[^>]*>[\s\S]*?<\/\1\s*>|<[A-Za-z][\w-]*:gps\w*\b[^>]*\/>/gi;

/** Blanks GPS fields inside XMP packets with spaces (same length, still valid XML). */
function blankXmpGps(out: Uint8Array): void {
  const text = toLatin1(out);
  let searchFrom = 0;
  for (;;) {
    const start = text.indexOf('<x:xmpmeta', searchFrom);
    if (start < 0) return;
    const close = text.indexOf('</x:xmpmeta>', start);
    const end = close < 0 ? text.length : close;
    const packet = text.slice(start, end);
    for (const pattern of [XMP_GPS_ELEMENT, XMP_GPS_ATTRIBUTE]) {
      pattern.lastIndex = 0;
      for (let match = pattern.exec(packet); match; match = pattern.exec(packet)) {
        out.fill(0x20, start + match.index, start + match.index + match[0].length);
      }
    }
    searchFrom = end + 1;
  }
}

// --- PNG ------------------------------------------------------------------------------------

const PNG_METADATA_CHUNKS = new Set(['eXIf', 'tEXt', 'zTXt', 'iTXt']);

/** Drops PNG EXIF and text chunks. Null when the PNG structure is broken. */
function stripPngMetadata(bytes: Uint8Array): Uint8Array | null {
  const parts: Uint8Array[] = [bytes.subarray(0, 8)];
  let offset = 8;
  let sawEnd = false;
  while (offset + 12 <= bytes.length) {
    const length = u32be(bytes, offset);
    const chunkEnd = offset + 12 + length;
    if (chunkEnd > bytes.length) return null;
    const type = ascii(bytes, offset + 4, 4);
    if (!PNG_METADATA_CHUNKS.has(type)) parts.push(bytes.subarray(offset, chunkEnd));
    offset = chunkEnd;
    if (type === 'IEND') {
      sawEnd = true;
      break;
    }
  }
  if (!sawEnd) return null;

  const out = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let position = 0;
  for (const part of parts) {
    out.set(part, position);
    position += part.length;
  }
  return out;
}

/**
 * The file as it will be stored: photos without location data. Null when the file is broken.
 * Never changes the input.
 */
export function removePhotoLocation(bytes: Uint8Array, kind: MessageAttachmentKind): Uint8Array | null {
  if (kind.ext === 'png') return stripPngMetadata(bytes);
  if (kind.ext === 'jpg' || kind.ext === 'heic') {
    const out = bytes.slice();
    wipeExifGps(out);
    blankXmpGps(out);
    return out;
  }
  return bytes;
}
