import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildWhoopAuthorizeUrl, readWhoopConfig } from '../../supabase/functions/_shared/whoop.ts';
import { isPreviewPinExemptPath, isPreviewPinGateEnabled } from './preview-access';
import { WHOOP_APP_RETURN_URL, isPhoneBrowser, whoopAppReturnLink } from './whoop';

// QA-647: finishing a WHOOP connection needs the CeenAiX sign-in. Signed out (the phone browser the
// app opens WHOOP in), /whoop/callback hands WHOOP's answer to the app, which finishes it signed in.

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('WHOOP hand-off to the app (web side)', () => {
  it('builds the app link with only code, state and error', () => {
    expect(whoopAppReturnLink(new URLSearchParams('code=abc&state=s-1&scope=x&next=https://evil.example'))).toBe(
      'ceenaix://whoop/callback?code=abc&state=s-1',
    );
    expect(whoopAppReturnLink(new URLSearchParams('error=access_denied&state=s-1'))).toBe(
      'ceenaix://whoop/callback?state=s-1&error=access_denied',
    );
    expect(whoopAppReturnLink(new URLSearchParams(''))).toBe(WHOOP_APP_RETURN_URL);
  });

  it('opens the app automatically only on phones and tablets', () => {
    expect(isPhoneBrowser('Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15')).toBe(true);
    expect(isPhoneBrowser('Mozilla/5.0 (Linux; Android 16; Pixel 10) AppleWebKit/537.36 Chrome/140 Mobile')).toBe(true);
    expect(isPhoneBrowser('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140')).toBe(false);
    expect(isPhoneBrowser('Mozilla/5.0 (Macintosh; Intel Mac OS X 15_0) AppleWebKit/605.1.15 Safari/605.1.15')).toBe(false);
  });

  it('lets the WHOOP return page open without the preview PIN (the phone browser has none)', () => {
    expect(isPreviewPinExemptPath('/whoop/callback')).toBe(true);
    expect(isPreviewPinExemptPath('/whoop/callback/')).toBe(true);
    expect(isPreviewPinExemptPath('/privacy')).toBe(true);
    expect(isPreviewPinExemptPath('/patient/records')).toBe(false);
    expect(isPreviewPinExemptPath('/whoop')).toBe(false);

    vi.stubGlobal('location', { hostname: 'www.ceenaix.com', pathname: '/whoop/callback' });
    expect(isPreviewPinGateEnabled()).toBe(false);
    vi.stubGlobal('location', { hostname: 'www.ceenaix.com', pathname: '/patient/records' });
    expect(isPreviewPinGateEnabled()).toBe(true);
  });
});

// The phone app is outside this test run (its own Expo project), so its side is checked from the source.
const readApp = (path: string) => readFileSync(resolve(__dirname, '../../mobile/src', path), 'utf8');

describe('WHOOP hand-off to the app (app side)', () => {
  it('waits for the same app link the web page sends', () => {
    expect(readApp('config.ts')).toContain("export const APP_SCHEME = 'ceenaix';");
    expect(readApp('whoop-auth.ts')).toContain("export const WHOOP_RETURN_PATH = 'whoop/callback';");
    expect(WHOOP_APP_RETURN_URL).toBe('ceenaix://whoop/callback');
  });

  it('opens WHOOP sign-in in a sheet that closes itself on that link, then finishes in the signed-in portal', () => {
    const app = readApp('App.tsx');
    expect(app).toContain('if (isWhoopSignInUrl(url)) openWhoopSignIn(url);');
    expect(app).toContain('WebBrowser.openAuthSessionAsync(url, whoopReturnUrl(APP_SCHEME))');
    expect(app).toContain("if (result.type === 'success') openDeepLink(result.url);");
    expect(readApp('whoop-auth.ts')).toContain("host === 'api.prod.whoop.com' && pathname.startsWith('/oauth/oauth2/auth')");
    // ...which is where the server sends the patient.
    const env: Record<string, string> = { WHOOP_CLIENT_ID: 'id', WHOOP_CLIENT_SECRET: 'secret', WHOOP_REDIRECT_URI: 'https://www.ceenaix.com/whoop/callback' };
    const config = readWhoopConfig((name) => env[name]);
    expect(config && buildWhoopAuthorizeUrl(config, 'state-123')).toMatch(/^https:\/\/api\.prod\.whoop\.com\/oauth\/oauth2\/auth\?/);
  });
});
