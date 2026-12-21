// Synthetic consultations for the live AI provider tests. Fictional people and data only.

export type FixtureSpeaker = 'doctor' | 'patient';

export interface ConsultationTurn {
  speaker: FixtureSpeaker;
  /** SSML body for the turn (plain text or text with <lang> switches). */
  ssml: string;
  /** Plain text reference used to score transcription accuracy. */
  text: string;
}

export interface ConsultationFixture {
  id: 'en' | 'ar' | 'mixed';
  title: string;
  voices: Record<FixtureSpeaker, { name: string; lang: string }>;
  referenceSamples: Record<FixtureSpeaker, string>;
  turns: ConsultationTurn[];
  /** Terms the transcript and the generated note are expected to capture. */
  expectedTranscriptTerms: string[];
  expectedNote: {
    medications: string[];
    allergies: string[];
    labOrSymptomTerms: string[];
  };
}

const ar = (text: string) => `<lang xml:lang="ar-SA">${text}</lang>`;
const turn = (speaker: FixtureSpeaker, text: string, ssml = text): ConsultationTurn => ({ speaker, text, ssml });

export const CONSULTATIONS: ConsultationFixture[] = [
  {
    id: 'en',
    title: 'English GP visit: suspected community-acquired pneumonia',
    voices: {
      doctor: { name: 'en-US-AndrewMultilingualNeural', lang: 'en-US' },
      patient: { name: 'en-US-AvaMultilingualNeural', lang: 'en-US' },
    },
    referenceSamples: {
      doctor: 'This is Doctor Khan, testing the doctor microphone for the consultation.',
      patient: 'Hello, this is the patient speaking, testing my microphone.',
    },
    turns: [
      turn('doctor', "Good morning, I'm Doctor Khan. What brings you in today?"),
      turn('patient', "Good morning, doctor. I've had a dry cough and a fever for about four days, and since yesterday I feel short of breath when I climb the stairs."),
      turn('doctor', "I'm sorry to hear that. Have you measured your temperature at home?"),
      turn('patient', 'Yes, it was thirty-eight point nine last night. I also have some chest tightness, but no chest pain.'),
      turn('doctor', 'Do you have any allergies to medications?'),
      turn('patient', "Yes, I'm allergic to penicillin. It gives me a rash."),
      turn('doctor', 'Thank you, that is important. Are you taking any regular medicines?'),
      turn('patient', 'Only metformin, five hundred milligrams twice a day, for my diabetes.'),
      turn('doctor', 'Your oxygen saturation today is ninety-five percent, and I can hear some crackles at the right lung base. I think this may be a community-acquired pneumonia. I would like to get a chest X-ray and a complete blood count with CRP.'),
      turn('patient', 'Okay. Will I need antibiotics?'),
      turn('doctor', "Yes. Because of your penicillin allergy, I'll prescribe azithromycin, five hundred milligrams once daily for three days. Please drink plenty of fluids, take paracetamol for the fever, and come back in forty-eight hours, or go to the emergency department straight away if your breathing gets worse."),
      turn('patient', 'Thank you, doctor.'),
    ],
    expectedTranscriptTerms: ['cough', 'fever', 'penicillin', 'metformin', 'azithromycin', 'x-ray', 'crp', 'pneumonia', 'paracetamol'],
    expectedNote: {
      medications: ['azithromycin', 'metformin'],
      allergies: ['penicillin'],
      labOrSymptomTerms: ['x-ray', 'blood count', 'cough', 'fever'],
    },
  },
  {
    id: 'ar',
    title: 'Arabic (Gulf) GP visit: uncontrolled hypertension',
    voices: {
      doctor: { name: 'ar-AE-HamdanNeural', lang: 'ar-AE' },
      patient: { name: 'ar-AE-FatimaNeural', lang: 'ar-AE' },
    },
    referenceSamples: {
      doctor: 'معك الدكتور أحمد، أجرب ميكروفون الطبيب قبل الاستشارة.',
      patient: 'مرحبا، أنا المريضة، أجرب الميكروفون.',
    },
    turns: [
      turn('doctor', 'صباح الخير، أنا الدكتور أحمد. شو اللي يتعبك اليوم؟'),
      turn('patient', 'صباح النور دكتور. عندي صداع قوي من ثلاث أيام، وأحس بدوخة خصوصاً الصبح.'),
      turn('doctor', 'هل قست ضغط الدم في البيت؟'),
      turn('patient', 'إيه، كان مية وستين على مية.'),
      turn('doctor', 'هل عندك حساسية من أي دواء؟'),
      turn('patient', 'إيه، عندي حساسية من الأسبرين.'),
      turn('doctor', 'هل تاخذين أي أدوية حالياً؟'),
      turn('patient', 'آخذ أملوديبين خمسة مليغرام مرة يومياً، بس نسيته الأسبوع اللي فات.'),
      turn('doctor', 'ضغطك اليوم مية وخمسة وخمسين على خمسة وتسعين. هذا ارتفاع في ضغط الدم بسبب عدم الالتزام بالدواء. لازم ترجعين تاخذين أملوديبين كل يوم، وأبغى أسوي لك تحليل وظائف الكلى وتحليل دم شامل.'),
      turn('patient', 'تمام دكتور. متى أرجع لك؟'),
      turn('doctor', 'ارجعي بعد أسبوعين عشان نقيس الضغط مرة ثانية. وإذا صار عندك ألم في الصدر أو ضعف في جهة من الجسم، روحي الطوارئ فوراً.'),
    ],
    expectedTranscriptTerms: ['صداع', 'دوخة', 'ضغط', 'الأسبرين', 'أملوديبين', 'الكلى', 'الطوارئ'],
    expectedNote: {
      medications: ['amlodipine', 'أملوديبين'],
      allergies: ['aspirin', 'أسبرين', 'الأسبرين'],
      labOrSymptomTerms: ['kidney', 'renal', 'الكلى', 'headache', 'صداع'],
    },
  },
  {
    id: 'mixed',
    title: 'Mixed Arabic-English visit: suspected appendicitis',
    voices: {
      doctor: { name: 'en-GB-OllieMultilingualNeural', lang: 'en-GB' },
      patient: { name: 'en-US-AvaMultilingualNeural', lang: 'en-US' },
    },
    referenceSamples: {
      doctor: 'This is the doctor, testing the microphone before we start.',
      patient: `Hello, ${ar('أنا المريضة')}, testing my microphone.`,
    },
    turns: [
      turn('doctor', 'Marhaba, كيف حالك اليوم؟ What seems to be the problem?', `Marhaba, ${ar('كيف حالك اليوم؟')} What seems to be the problem?`),
      turn(
        'patient',
        'الحمد لله دكتور، بس عندي stomach pain من يومين، والألم في الجهة اليمين تحت.',
        `${ar('الحمد لله دكتور، بس عندي')} stomach pain ${ar('من يومين، والألم في الجهة اليمين تحت.')}`
      ),
      turn('doctor', 'Okay. هل عندك fever أو vomiting؟', `Okay. ${ar('هل عندك')} fever ${ar('أو')} vomiting?`),
      turn(
        'patient',
        'إيه، عندي fever خفيف، وتقيأت مرتين أمس. ما أقدر آكل شي.',
        `${ar('إيه، عندي')} fever ${ar('خفيف، وتقيأت مرتين أمس. ما أقدر آكل شي.')}`
      ),
      turn('doctor', 'Any allergies? عندك حساسية من أي دواء؟', `Any allergies? ${ar('عندك حساسية من أي دواء؟')}`),
      turn('patient', 'عندي allergy من ibuprofen.', `${ar('عندي')} allergy ${ar('من')} ibuprofen.`),
      turn(
        'doctor',
        'Noted. I am pressing on your abdomen now. There is tenderness in the right lower quadrant. أخاف تكون appendicitis. I want an urgent ultrasound and a CBC, and I am referring you to the surgery team today.',
        `Noted. I am pressing on your abdomen now. There is tenderness in the right lower quadrant. ${ar('أخاف تكون')} appendicitis. I want an urgent ultrasound and a CBC, and I am referring you to the surgery team today.`
      ),
      turn('patient', 'يعني لازم عملية؟', ar('يعني لازم عملية؟')),
      turn(
        'doctor',
        'Not necessarily, بس لازم نتأكد. Please do not eat or drink anything until the surgeon sees you.',
        `Not necessarily, ${ar('بس لازم نتأكد.')} Please do not eat or drink anything until the surgeon sees you.`
      ),
    ],
    expectedTranscriptTerms: ['appendicitis', 'ultrasound', 'ibuprofen', 'surgery', 'fever', 'الحمد لله', 'حساسية'],
    expectedNote: {
      medications: [],
      allergies: ['ibuprofen'],
      labOrSymptomTerms: ['ultrasound', 'cbc', 'blood count', 'pain', 'surg'],
    },
  },
];
