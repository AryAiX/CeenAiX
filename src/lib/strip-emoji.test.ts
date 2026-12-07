import { describe, expect, it } from 'vitest';
import { stripEmoji } from './strip-emoji';

describe('stripEmoji', () => {
  it('removes a leading emoji and the space after it', () => {
    expect(stripEmoji('📅 Appointment confirmed!')).toBe('Appointment confirmed!');
    expect(stripEmoji('✅ Picked up')).toBe('Picked up');
  });

  it('removes emoji anywhere, including joined and skin-tone emoji', () => {
    expect(stripEmoji('تم تأكيد الموعد! 🎉')).toBe('تم تأكيد الموعد!');
    expect(stripEmoji('Hello 👋🏽 doctor 👩‍⚕️ team')).toBe('Hello doctor team');
    expect(stripEmoji('Fasting 🍽️ reminder')).toBe('Fasting reminder');
  });

  it('keeps normal text, digits and symbols', () => {
    expect(stripEmoji('Metformin 500 MG · 2 left © ®')).toBe('Metformin 500 MG · 2 left © ®');
    expect(stripEmoji('موعدك ١١:٣٠')).toBe('موعدك ١١:٣٠');
  });
});
