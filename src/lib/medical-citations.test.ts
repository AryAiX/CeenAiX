import { describe, expect, it } from 'vitest';
import {
  GENERAL_HEALTH_CITATIONS,
  LAB_RESULT_CITATIONS,
  selectLabResultCitations,
  selectMedicalCitations,
} from './medical-citations';

describe('selectMedicalCitations', () => {
  it('returns topic-specific sources first', () => {
    const citations = selectMedicalCitations('What does my HbA1c of 7.2 mean for diabetes?');
    expect(citations[0].url).toMatch(/a1c|diabetes/i);
    expect(citations.length).toBeLessThanOrEqual(3);
  });

  it('matches Arabic questions', () => {
    const citations = selectMedicalCitations('ما هو ضغط الدم الطبيعي؟');
    expect(citations.some((citation) => /blood-?pressure/i.test(citation.url))).toBe(true);
  });

  it('falls back to general sources when no topic matches', () => {
    expect(selectMedicalCitations('hello there')).toEqual(GENERAL_HEALTH_CITATIONS);
  });

  it('never returns duplicates and only https links', () => {
    const citations = selectMedicalCitations('blood pressure hypertension diabetes cholesterol', 10);
    expect(new Set(citations.map((citation) => citation.id)).size).toBe(citations.length);
    citations.forEach((citation) => expect(citation.url).toMatch(/^https:\/\//));
  });
});

describe('selectLabResultCitations', () => {
  it('always starts with the lab results guide', () => {
    const citations = selectLabResultCitations(['Vitamin D, 25-Hydroxy', 'TSH']);
    expect(citations[0]).toEqual(LAB_RESULT_CITATIONS[0]);
    expect(citations.length).toBe(3);
  });
});

describe('citation priority', () => {
  it('ranks the question topic ahead of words in a generic reply', () => {
    const citations = selectMedicalCitations([
      'What is a normal blood pressure?',
      'List all medications and supplements you take before your visit.',
    ]);
    expect(citations.every((citation) => /blood-?pressure|healthtopics|health-topics/i.test(citation.url))).toBe(true);
  });
});
