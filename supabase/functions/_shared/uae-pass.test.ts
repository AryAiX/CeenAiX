import { describe, expect, it, vi } from 'vitest';
import {
  buildUaePassAuthorizeUrl,
  fetchUaePassIdentity,
  parseUaePassUserInfo,
  readUaePassConfig,
  UaePassError,
} from './uae-pass';

const ENV: Record<string, string> = {
  UAE_PASS_BASE_URL: 'https://stg-id.uaepass.ae/',
  UAE_PASS_CLIENT_ID: 'sandbox_stage',
  UAE_PASS_CLIENT_SECRET: 'secret',
  UAE_PASS_REDIRECT_URI: 'https://app.ceenaix.com/auth/uae-pass/callback',
};
const config = readUaePassConfig((name) => ENV[name])!;

const VERIFIED = {
  sub: 'sub-1',
  uuid: 'uuid-1',
  userType: 'SOP3',
  idn: '784-1990-1234567-1',
  fullnameEN: 'Amna Saeed',
  email: 'Amna@Example.com',
  mobile: '971500000000',
  gender: 'Female',
};

describe('UAE Pass adapter (CLN-02)', () => {
  it('is not configured until all four settings exist', () => {
    expect(readUaePassConfig((name) => (name === 'UAE_PASS_CLIENT_SECRET' ? undefined : ENV[name]))).toBeNull();
    expect(config).toMatchObject({ baseUrl: 'https://stg-id.uaepass.ae', scope: 'urn:uae:digitalid:profile:general' });
  });

  it('builds the authorize URL with state and language', () => {
    const url = new URL(buildUaePassAuthorizeUrl(config, 'state-1234567890abcdef', 'ar'));
    expect(url.origin + url.pathname).toBe('https://stg-id.uaepass.ae/idshub/authorize');
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('state')).toBe('state-1234567890abcdef');
    expect(url.searchParams.get('redirect_uri')).toBe(ENV.UAE_PASS_REDIRECT_URI);
    expect(url.searchParams.get('ui_locales')).toBe('ar');
  });

  it('accepts verified accounts and normalises the Emirates ID', () => {
    expect(parseUaePassUserInfo(VERIFIED)).toEqual({
      uaePassId: 'uuid-1',
      emiratesId: '784199012345671',
      fullName: 'Amna Saeed',
      email: 'amna@example.com',
      mobile: '971500000000',
      gender: 'female',
      userType: 'SOP3',
    });
  });

  it('refuses basic (SOP1) accounts and accounts without an Emirates ID', () => {
    expect(() => parseUaePassUserInfo({ ...VERIFIED, userType: 'SOP1' })).toThrow(
      expect.objectContaining({ code: 'unverified_account' })
    );
    expect(() => parseUaePassUserInfo({ ...VERIFIED, idn: undefined })).toThrow(
      expect.objectContaining({ code: 'no_emirates_id' })
    );
  });

  it('exchanges the code and reads the profile', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ access_token: 'tok' }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(VERIFIED), { status: 200 }));
    const identity = await fetchUaePassIdentity(config, 'code-1', fetchImpl as unknown as typeof fetch);
    expect(identity.emiratesId).toBe('784199012345671');

    const [tokenUrl, tokenInit] = fetchImpl.mock.calls[0];
    expect(tokenUrl).toBe('https://stg-id.uaepass.ae/idshub/token');
    expect(tokenInit.headers.Authorization).toBe(`Basic ${btoa('sandbox_stage:secret')}`);
    expect(new URLSearchParams(tokenInit.body).get('code')).toBe('code-1');
    expect(fetchImpl.mock.calls[1][1].headers.Authorization).toBe('Bearer tok');
  });

  it('reports a failed token exchange', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response('no', { status: 400 }));
    const result = fetchUaePassIdentity(config, 'bad', fetchImpl as unknown as typeof fetch);
    await expect(result).rejects.toBeInstanceOf(UaePassError);
    await expect(result).rejects.toMatchObject({ code: 'token_failed' });
  });
});
