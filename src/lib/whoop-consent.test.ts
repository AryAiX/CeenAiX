import { describe, expect, it } from 'vitest';
import ar from '../locales/ar/extra.json';
import en from '../locales/en/extra.json';
import { WHOOP_CONSENT_VERSION as SERVER_VERSION } from '../../supabase/functions/_shared/whoop.ts';
import { WHOOP_CONSENT_VERSION, whoopConsentLanguage } from './whoop';

// QA-597: the consent words are Parnia's approved EN / AR text (22 Dec 2026), and each recorded
// consent names its text version. If this test fails because the words changed, get the new text
// approved, give it a new WHOOP_CONSENT_VERSION (in src/lib/whoop.ts and
// supabase/functions/_shared/whoop.ts) and update the words below.

const APPROVED: Record<string, { en: Record<string, string>; ar: Record<string, string> }> = {
  'whoop-consent-2026-12-22': {
    en: {
      title: 'Connect WHOOP',
      intro: 'Before you connect, please read how CeenAiX uses your WHOOP data.',
      what: 'We read your recovery, sleep, strain, resting heart rate and heart rate variability (HRV) from WHOOP.',
      who: 'Only you see this data in CeenAiX. It is not shared with your doctors, clinics or Ask CeenAI.',
      storage:
        'We read it from WHOOP each time you open My Health and do not keep a copy. We store only the secure key that keeps your account connected.',
      stop: 'Connecting is optional. You can disconnect at any time in My Health. We then delete the key and ask WHOOP to remove our access.',
      agree: 'I agree to connect my WHOOP account and to CeenAiX reading and showing me this data as described above.',
      footer: 'Data from WHOOP, shown as WHOOP reports it. It is not medical advice and is not shared with your doctors.',
    },
    ar: {
      title: 'ربط WHOOP',
      intro: 'قبل الربط، يُرجى قراءة كيفية استخدام CeenAiX لبياناتك من WHOOP.',
      what: 'نقرأ من WHOOP بيانات التعافي، والنوم، والإجهاد (Strain)، ومعدل ضربات القلب أثناء الراحة، وتقلّب معدل ضربات القلب (HRV).',
      who: 'أنت وحدك من يرى هذه البيانات في CeenAiX. ولا تتم مشاركتها مع أطبائك أو العيادات أو Ask CeenAI.',
      storage:
        'نقرأ البيانات من WHOOP في كل مرة تفتح فيها صفحة “صحتي”، ولا نحتفظ بنسخة منها. نخزّن فقط المفتاح الآمن الذي يُبقي حسابك مرتبطًا.',
      stop: 'الربط اختياري. يمكنك إلغاء الربط في أي وقت من صفحة “صحتي”. وعندها نحذف المفتاح ونطلب من WHOOP إلغاء صلاحية وصولنا.',
      agree: 'أوافق على ربط حسابي في WHOOP، وعلى أن يقرأ CeenAiX هذه البيانات ويعرضها لي كما هو موضح أعلاه.',
      footer: 'البيانات من WHOOP، ومعروضة كما ترد منه. وهي ليست نصيحة طبية ولا تتم مشاركتها مع أطبائك.',
    },
  },
};

const shown = (locale: typeof en) => {
  const whoop = locale.patient.whoop;
  const { consent } = whoop;
  return {
    title: consent.title,
    intro: consent.intro,
    what: consent.what,
    who: consent.who,
    storage: consent.storage,
    stop: consent.stop,
    agree: consent.agree,
    footer: whoop.footer,
  };
};

describe('WHOOP consent text and version (QA-597)', () => {
  it('the page and the server use the same consent version', () => {
    expect(WHOOP_CONSENT_VERSION).toBe(SERVER_VERSION);
  });

  it('the English words are exactly the approved text for this version', () => {
    expect(shown(en)).toEqual(APPROVED[WHOOP_CONSENT_VERSION]?.en);
  });

  it('the Arabic words are exactly the approved text for this version', () => {
    expect(shown(ar)).toEqual(APPROVED[WHOOP_CONSENT_VERSION]?.ar);
  });

  it('"صحتي" in the consent is the Arabic name of My Health in the menu and on the page', async () => {
    const arCommon = (await import('../locales/ar/common.json')).default as { nav: { myHealth: string } };
    expect(arCommon.nav.myHealth).toBe('صحتي');
    expect(ar.patient.records.title).toBe('صحتي');
    expect(ar.patient.whoop.consent.storage).toContain(`“${arCommon.nav.myHealth}”`);
    expect(ar.patient.whoop.consent.stop).toContain(`“${arCommon.nav.myHealth}”`);
  });

  it('records the language the patient read: Arabic or English', () => {
    expect(whoopConsentLanguage('ar')).toBe('ar');
    expect(whoopConsentLanguage('ar-AE')).toBe('ar');
    expect(whoopConsentLanguage('en')).toBe('en');
    expect(whoopConsentLanguage('en-US')).toBe('en');
    expect(whoopConsentLanguage(undefined)).toBe('en');
  });
});
