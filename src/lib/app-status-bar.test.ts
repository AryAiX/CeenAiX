import { describe, expect, it } from 'vitest';
import { overlayColorOnWhite, stackedColorOnWhite } from './app-status-bar';

describe('overlayColorOnWhite (QA-102)', () => {
  it('blends the overlay over white', () => {
    expect(overlayColorOnWhite('rgba(0, 0, 0, 0.4)')).toBe('#999999');
    expect(overlayColorOnWhite('rgba(0, 0, 0, 0.5)')).toBe('#808080');
    expect(overlayColorOnWhite('rgb(15 23 42 / 0.4)')).toBe('#9fa2aa');
    expect(overlayColorOnWhite('rgb(15 23 42 / 40%)')).toBe('#9fa2aa');
  });

  it('ignores invisible or unreadable colours', () => {
    expect(overlayColorOnWhite('rgba(0, 0, 0, 0)')).toBeNull();
    expect(overlayColorOnWhite('transparent')).toBeNull();
  });
});

describe('stackedColorOnWhite (white strip under dark screens)', () => {
  it('uses the first solid layer', () => {
    expect(stackedColorOnWhite(['rgba(0, 0, 0, 0)', 'rgb(15, 23, 42)', 'rgb(255, 255, 255)'])).toBe('#0f172a');
  });

  it('blends a see-through layer over the layers below it', () => {
    expect(stackedColorOnWhite(['rgba(0, 0, 0, 0.5)', 'rgb(15, 23, 42)'])).toBe('#080c15');
    expect(stackedColorOnWhite(['rgba(0, 0, 0, 0.4)'])).toBe('#999999');
  });

  it('falls back to white when nothing is painted', () => {
    expect(stackedColorOnWhite([])).toBe('#ffffff');
    expect(stackedColorOnWhite(['transparent', 'rgba(0, 0, 0, 0)'])).toBe('#ffffff');
  });
});
