/**
 * QA-647: connecting WHOOP from the app. Finishing needs the patient's CeenAiX sign-in, which only the
 * app's portal has. The app opens WHOOP's sign-in page in a sign-in sheet; the WHOOP return page,
 * signed out there, hands code and state to ceenaix://whoop/callback. The sheet then closes by itself
 * and the app opens /whoop/callback with them in its signed-in portal, which finishes the connection.
 */
export const WHOOP_RETURN_PATH = 'whoop/callback';

/** WHOOP's sign-in page, where the portal sends the patient after they agree to the consent text. */
export function isWhoopSignInUrl(url: string): boolean {
  try {
    const { protocol, host, pathname } = new URL(url);
    return protocol === 'https:' && host === 'api.prod.whoop.com' && pathname.startsWith('/oauth/oauth2/auth');
  } catch {
    return false;
  }
}

/** The address the WHOOP return page hands to the app, such as ceenaix://whoop/callback?code=…&state=…. */
export function whoopReturnUrl(scheme: string): string {
  return `${scheme}://${WHOOP_RETURN_PATH}`;
}

export function isWhoopReturnLink(url: string, scheme: string): boolean {
  const base = whoopReturnUrl(scheme);
  const lower = url.toLowerCase();
  return lower === base || lower.startsWith(`${base}?`);
}
