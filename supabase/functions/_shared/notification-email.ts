// The email that says "something new is waiting for you", sent through Resend. QA-634.
// The text is fixed here and never comes from the database, so no health data can leave with it. It is in
// English and Arabic, because we don't know which language the person reads their email in.

export interface EmailPerson {
  email: string;
  role: 'patient' | 'doctor';
  /** The same for every attempt of one email; Resend then sends it once. */
  send_key: string;
}

/** 'stop': Resend refuses more for now, or the key is wrong. The rest of the batch would fail too. */
export type EmailOutcome = 'sent' | 'failed' | 'stop';

export const EMAIL_SUBJECT = 'You have a new update in CeenAiX | لديك تحديث جديد في CeenAiX';

const TEXT = {
  en: {
    title: 'You have a new update',
    body: 'Something new is waiting for you in CeenAiX. Sign in to see it. To protect your privacy, this email has no details.',
    button: 'Open CeenAiX',
    off: 'Turn these emails off in Settings › Notifications',
  },
  ar: {
    title: 'لديك تحديث جديد',
    body: 'هناك جديد بانتظارك في CeenAiX. سجّل الدخول للاطلاع عليه. حفاظًا على خصوصيتك، لا تتضمن هذه الرسالة أي تفاصيل.',
    button: 'فتح CeenAiX',
    off: 'يمكنك إيقاف هذه الرسائل من الإعدادات › الإشعارات',
  },
} as const;

/** Only the two portal pages; the site address comes from SITE_URL. */
const linksFor = (role: EmailPerson['role'], siteUrl: string) => {
  const portal = `${siteUrl.trim().replace(/\/+$/, '')}/${role === 'doctor' ? 'doctor' : 'patient'}`;
  return { open: `${portal}/notifications`, settings: `${portal}/settings?section=notifications` };
};

export function buildNotificationEmail(role: EmailPerson['role'], siteUrl: string): { html: string; text: string } {
  const links = linksFor(role, siteUrl);
  const block = (language: 'en' | 'ar') => {
    const t = TEXT[language];
    const align = language === 'ar' ? 'right' : 'left';
    return `<tr>
              <td dir="${language === 'ar' ? 'rtl' : 'ltr'}" lang="${language}" style="padding:28px 32px;text-align:${align};border-top:1px solid #e2e8f0;">
                <h1 style="margin:0 0 12px;font-size:20px;font-weight:700;color:#0f172a;">${t.title}</h1>
                <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#475569;">${t.body}</p>
                <a href="${links.open}" style="display:inline-block;padding:14px 28px;border-radius:10px;background-color:#0d9488;font-size:15px;font-weight:600;color:#ffffff;text-decoration:none;">${t.button}</a>
                <p style="margin:20px 0 0;font-size:12px;line-height:1.5;"><a href="${links.settings}" style="color:#64748b;">${t.off}</a></p>
              </td>
            </tr>`;
  };
  const html = `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${EMAIL_SUBJECT}</title>
  </head>
  <body style="margin:0;padding:0;background-color:#f1f5f9;font-family:Arial,Helvetica,sans-serif;color:#0f172a;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#f1f5f9;padding:32px 16px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;background-color:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #e2e8f0;">
            <tr>
              <td style="background-color:#0f172a;padding:24px 32px;text-align:center;font-size:22px;font-weight:700;color:#ffffff;">CeenAiX</td>
            </tr>
            ${block('en')}
            ${block('ar')}
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
  const text = (['en', 'ar'] as const)
    .map((language) => {
      const t = TEXT[language];
      return `${t.title}\n\n${t.body}\n\n${t.button}: ${links.open}\n\n${t.off}: ${links.settings}`;
    })
    .join('\n\n---\n\n');
  return { html, text };
}

export interface EmailConfig {
  apiKey: string;
  from: string;
  siteUrl: string;
}

export function readEmailConfig(getEnv: (name: string) => string | undefined): EmailConfig | null {
  const env = (name: string) => getEnv(name)?.trim() ?? '';
  const apiKey = env('RESEND_API_KEY');
  const siteUrl = env('SITE_URL');
  if (!apiKey || !/^https?:\/\/[^\s"'<>]+$/.test(siteUrl)) return null;
  return { apiKey, siteUrl, from: env('NOTIFICATION_EMAIL_FROM') || 'CeenAiX <no-reply@mail.ceenaix.com>' };
}

export async function sendNotificationEmail(
  person: EmailPerson,
  config: EmailConfig,
  fetchImpl: typeof fetch,
  log: (message: string) => void
): Promise<EmailOutcome> {
  try {
    const response = await fetchImpl('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        'Content-Type': 'application/json',
        // Resend refuses requests without one.
        'User-Agent': 'ceenaix-notifications/1.0',
        'Idempotency-Key': person.send_key,
      },
      body: JSON.stringify({
        from: config.from,
        to: [person.email],
        subject: EMAIL_SUBJECT,
        ...buildNotificationEmail(person.role, config.siteUrl),
      }),
      signal: AbortSignal.timeout(10_000),
    });
    // Never the address, and not Resend's message either, because it can repeat the address.
    await response.body?.cancel();
    if (response.ok) return 'sent';
    log(`resend ${response.status}`);
    return [401, 403, 429].includes(response.status) ? 'stop' : 'failed';
  } catch (error) {
    log(`resend ${error instanceof Error ? error.name : 'error'}`);
    return 'failed';
  }
}
