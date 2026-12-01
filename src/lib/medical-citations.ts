export interface MedicalCitation {
  id: string;
  title: string;
  publisher: string;
  url: string;
}

interface CitationTopic {
  pattern: RegExp;
  citations: MedicalCitation[];
}

const cite = (id: string, title: string, publisher: string, url: string): MedicalCitation => ({
  id,
  title,
  publisher,
  url,
});

const MEDLINEPLUS = 'MedlinePlus (U.S. National Library of Medicine)';
const NHS = 'NHS';
const WHO = 'World Health Organization';

export const GENERAL_HEALTH_CITATIONS: MedicalCitation[] = [
  cite('medlineplus-topics', 'Health Topics', MEDLINEPLUS, 'https://medlineplus.gov/healthtopics.html'),
  cite('who-topics', 'Health topics', WHO, 'https://www.who.int/health-topics'),
];

export const LAB_RESULT_CITATIONS: MedicalCitation[] = [
  cite(
    'medlineplus-understand-labs',
    'How to Understand Your Lab Results',
    MEDLINEPLUS,
    'https://medlineplus.gov/lab-tests/how-to-understand-your-lab-results/'
  ),
  cite('medlineplus-lab-tests', 'Medical Tests', MEDLINEPLUS, 'https://medlineplus.gov/lab-tests/'),
];

/** Ordered from most to least specific; the first matches win. */
const TOPICS: CitationTopic[] = [
  {
    pattern: /hba1c|a1c|glyc(at)?ed|diabet|glucose|blood sugar|insulin|السكري|سكر الدم|الجلوكوز|الأنسولين/i,
    citations: [
      cite('medlineplus-a1c', 'Hemoglobin A1C (HbA1c) Test', MEDLINEPLUS, 'https://medlineplus.gov/lab-tests/hemoglobin-a1c-hba1c-test/'),
      cite('medlineplus-diabetes', 'Diabetes', MEDLINEPLUS, 'https://medlineplus.gov/diabetes.html'),
    ],
  },
  {
    pattern: /blood pressure|hypertens|hypotens|systolic|diastolic|ضغط الدم|ارتفاع الضغط/i,
    citations: [
      cite('nhs-blood-pressure', 'High blood pressure (hypertension)', NHS, 'https://www.nhs.uk/conditions/high-blood-pressure/'),
      cite('medlineplus-bp', 'High Blood Pressure', MEDLINEPLUS, 'https://medlineplus.gov/highbloodpressure.html'),
    ],
  },
  {
    pattern: /interaction|side effect|\bdos(e|es|age|ing)\b|my (medications?|medicines?|meds|prescriptions?)|taking .*(together|with)|تداخل|الجرعة|آثار جانبية|أدويتي/i,
    citations: [
      cite('fda-interactions', 'Drug Interactions: What You Should Know', 'U.S. Food and Drug Administration', 'https://www.fda.gov/drugs/resources-drugs/drug-interactions-what-you-should-know'),
      cite('medlineplus-drugs', 'Drugs, Herbs and Supplements', MEDLINEPLUS, 'https://medlineplus.gov/druginformation.html'),
    ],
  },
  {
    pattern: /cholesterol|ldl|hdl|triglycer|lipid|الكوليسترول|الدهون الثلاثية/i,
    citations: [cite('medlineplus-cholesterol', 'Cholesterol', MEDLINEPLUS, 'https://medlineplus.gov/cholesterol.html')],
  },
  {
    pattern: /thyroid|tsh|\bt3\b|\bt4\b|الغدة الدرقية/i,
    citations: [cite('medlineplus-tsh', 'TSH (Thyroid-Stimulating Hormone) Test', MEDLINEPLUS, 'https://medlineplus.gov/lab-tests/tsh-thyroid-stimulating-hormone-test/')],
  },
  {
    pattern: /kidney|renal|creatinine|egfr|urea|الكلى|الكرياتينين/i,
    citations: [cite('medlineplus-kidney-tests', 'Kidney Tests', MEDLINEPLUS, 'https://medlineplus.gov/kidneytests.html')],
  },
  {
    pattern: /vitamin d|فيتامين د/i,
    citations: [cite('medlineplus-vitamin-d', 'Vitamin D', MEDLINEPLUS, 'https://medlineplus.gov/vitamind.html')],
  },
  {
    pattern: /anemi|anaemi|hemoglobin|haemoglobin|\bcbc\b|blood count|\biron\b|فقر الدم|الهيموجلوبين|الحديد/i,
    citations: [cite('medlineplus-cbc', 'Complete Blood Count (CBC)', MEDLINEPLUS, 'https://medlineplus.gov/lab-tests/complete-blood-count-cbc/')],
  },
  {
    pattern: /lab result|lab test|blood test|test result|reference range|التحاليل|نتائج المختبر|تحليل الدم|نتيجة التحليل/i,
    citations: LAB_RESULT_CITATIONS,
  },
  {
    pattern: /chest pain|heart attack|palpitation|ألم في الصدر|نوبة قلبية|خفقان/i,
    citations: [cite('medlineplus-chest-pain', 'Chest Pain', MEDLINEPLUS, 'https://medlineplus.gov/chestpain.html')],
  },
  {
    pattern: /fever|temperature|حمى|الحرارة|سخونة/i,
    citations: [cite('nhs-fever', 'High temperature (fever) in adults', NHS, 'https://www.nhs.uk/symptoms/fever-in-adults/')],
  },
  {
    pattern: /headache|migraine|صداع|الشقيقة/i,
    citations: [cite('medlineplus-headache', 'Headache', MEDLINEPLUS, 'https://medlineplus.gov/headache.html')],
  },
  {
    pattern: /cough|cold|flu|influenza|sore throat|سعال|كحة|زكام|الإنفلونزا|التهاب الحلق/i,
    citations: [
      cite('medlineplus-flu', 'Flu', MEDLINEPLUS, 'https://medlineplus.gov/flu.html'),
      cite('medlineplus-cold', 'Common Cold', MEDLINEPLUS, 'https://medlineplus.gov/commoncold.html'),
    ],
  },
  {
    pattern: /anxiety|depress|stress|mental health|panic|suicid|self-harm|القلق|الاكتئاب|التوتر|الصحة النفسية|نوبة هلع/i,
    citations: [
      cite('who-mental-disorders', 'Mental disorders', WHO, 'https://www.who.int/news-room/fact-sheets/detail/mental-disorders'),
      cite('medlineplus-mental-health', 'Mental Health', MEDLINEPLUS, 'https://medlineplus.gov/mentalhealth.html'),
    ],
  },
  {
    pattern: /asthma|wheez|الربو|أزيز/i,
    citations: [cite('medlineplus-asthma', 'Asthma', MEDLINEPLUS, 'https://medlineplus.gov/asthma.html')],
  },
  {
    pattern: /allerg|حساسية/i,
    citations: [cite('medlineplus-allergy', 'Allergy', MEDLINEPLUS, 'https://medlineplus.gov/allergy.html')],
  },
  {
    pattern: /pregnan|الحمل|حامل/i,
    citations: [cite('medlineplus-pregnancy', 'Pregnancy', MEDLINEPLUS, 'https://medlineplus.gov/pregnancy.html')],
  },
  {
    pattern: /sleep|insomnia|النوم|الأرق/i,
    citations: [cite('medlineplus-sleep', 'Sleep Disorders', MEDLINEPLUS, 'https://medlineplus.gov/sleepdisorders.html')],
  },
  {
    pattern: /back pain|ألم الظهر/i,
    citations: [cite('medlineplus-back-pain', 'Back Pain', MEDLINEPLUS, 'https://medlineplus.gov/backpain.html')],
  },
  {
    pattern: /stomach|digest|nausea|diarrh|constipat|vomit|المعدة|الهضم|غثيان|إسهال|إمساك|قيء/i,
    citations: [cite('medlineplus-digestive', 'Digestive Diseases', MEDLINEPLUS, 'https://medlineplus.gov/digestivediseases.html')],
  },
  {
    pattern: /rash|eczema|skin|طفح|الأكزيما|الجلد/i,
    citations: [cite('medlineplus-rashes', 'Rashes', MEDLINEPLUS, 'https://medlineplus.gov/rashes.html')],
  },
  {
    pattern: /diet|nutrition|lifestyle|exercise|physical activity|weight|obes|\bbmi\b|غذائي|التغذية|نمط الحياة|الرياضة|النشاط البدني|الوزن|السمنة/i,
    citations: [
      cite('who-healthy-diet', 'Healthy diet', WHO, 'https://www.who.int/news-room/fact-sheets/detail/healthy-diet'),
      cite('who-physical-activity', 'Physical activity', WHO, 'https://www.who.int/news-room/fact-sheets/detail/physical-activity'),
    ],
  },
  {
    pattern: /prepare for (my|your|the) (next )?(visit|appointment)|pre-visit|questions? to ask|التحضير للموعد|التحضير للزيارة|أسئلة للطبيب/i,
    citations: [cite('medlineplus-talking-doctor', 'Talking With Your Doctor', MEDLINEPLUS, 'https://medlineplus.gov/talkingwithyourdoctor.html')],
  },
];

/**
 * Picks vetted sources for a piece of health text. Matches come from a fixed
 * list rather than the model, so links are never invented; general sources
 * are always appended so every answer has at least one citation.
 */
/** Texts are matched in priority order, so pass the user's question before the reply. */
export function selectMedicalCitations(
  text: string | string[],
  max = 3,
  fallback: MedicalCitation[] = GENERAL_HEALTH_CITATIONS
): MedicalCitation[] {
  const selected: MedicalCitation[] = [];
  const seen = new Set<string>();
  const add = (citation: MedicalCitation) => {
    if (selected.length >= max || seen.has(citation.id)) return;
    seen.add(citation.id);
    selected.push(citation);
  };

  for (const part of Array.isArray(text) ? text : [text]) {
    for (const topic of TOPICS) {
      if (topic.pattern.test(part)) topic.citations.forEach(add);
    }
  }
  fallback.forEach(add);
  return selected;
}

export function selectLabResultCitations(testNames: string[], max = 3): MedicalCitation[] {
  const [primary] = LAB_RESULT_CITATIONS;
  const specific = selectMedicalCitations(testNames, max, LAB_RESULT_CITATIONS).filter(
    (citation) => citation.id !== primary.id
  );
  return [primary, ...specific].slice(0, max);
}
