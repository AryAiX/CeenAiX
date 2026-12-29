import { describe, expect, it } from 'vitest';
import { CODE128_PATTERNS, code128Svg, code128Values, code128Widths } from './code128';

describe('Code 128 (QA-626, B-P01)', () => {
  it('has 106 symbols of 11 modules each', () => {
    expect(CODE128_PATTERNS).toHaveLength(106);
    CODE128_PATTERNS.forEach((pattern) => {
      expect(Array.from(pattern, Number).reduce((sum, width) => sum + width, 0)).toBe(11);
    });
  });

  it('packs an even run of digits two per symbol (set C), anything else in set B', () => {
    expect(code128Values('1202604070028470')).toEqual([105, 12, 2, 60, 40, 70, 2, 84, 70]);
    expect(code128Values('123')).toEqual([104, 17, 18, 19]);
    expect(code128Values('PJJ123C')).toEqual([104, 48, 42, 42, 17, 18, 19, 35]);
    expect(() => code128Values('')).toThrow();
    expect(() => code128Values('مختبر')).toThrow();
  });

  it('matches widths a real barcode decoder read back', () => {
    // Decoded by zxing-cpp as "912345678904" while building QA-626.
    expect(code128Widths('912345678904')).toEqual([
      2, 1, 1, 2, 3, 2, 4, 1, 2, 1, 2, 1, 3, 1, 2, 1, 3, 1, 1, 1, 3, 1, 2, 3, 1, 4, 1, 1, 2, 2, 2, 1, 2, 1, 4, 1, 1, 2, 1, 3,
      2, 2, 1, 2, 4, 1, 1, 2, 2, 3, 3, 1, 1, 1, 2,
    ]);
    // Start, 8 data symbols, check, stop: 10 x 11 + 13 modules.
    expect(code128Widths('1202604070028470').reduce((sum, width) => sum + width, 0)).toBe(123);
  });

  it('draws an SVG with quiet zones and no outside text', () => {
    const svg = code128Svg('912345678904', { moduleWidth: 1, height: 40 });
    // Start, 6 data symbols and check (8 x 11), stop (13), quiet zones (2 x 10).
    expect(svg).toContain('width="121"');
    expect(svg.match(/<rect x=/g)).toHaveLength(code128Widths('912345678904').filter((_, index) => index % 2 === 0).length);
    expect(svg).not.toContain('912345678904');
  });
});
