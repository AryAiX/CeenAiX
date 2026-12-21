import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// QA-593: production (self-hosted Supabase on Azure UAE) gets the WHOOP keys from the VM's .env through
// docker-compose.override.yml (Tooraj, 21 Dec 2026). Without these lines the `whoop` function never
// sees the keys on prod and answers "not_configured".

const root = resolve(__dirname, '../..');
const read = (path: string) => readFileSync(resolve(root, path), 'utf8');
const WHOOP_VARS = ['WHOOP_CLIENT_ID', 'WHOOP_CLIENT_SECRET', 'WHOOP_REDIRECT_URI'];

describe('WHOOP production setup', () => {
  it('passes the WHOOP keys to the functions container as .env references, never literal values', () => {
    const override = read('infra/azure-uae/docker-compose.override.yml');
    const functionsBlock = override.slice(override.indexOf('\n  functions:'), override.indexOf('\nvolumes:'));
    for (const name of WHOOP_VARS) {
      expect(functionsBlock).toContain(`      ${name}: \${${name}:-}`);
    }
  });

  it('lists the WHOOP keys, empty, in the VM .env example', () => {
    const example = read('infra/azure-uae/.env.example');
    for (const name of WHOOP_VARS) {
      expect(example).toMatch(new RegExp(`^${name}=$`, 'm'));
    }
  });

  it('deploys the whoop function with the others', () => {
    const manifest = JSON.parse(read('scripts/non-migration-deployables.manifest.json')) as {
      deployables: Array<{ name: string; path: string }>;
    };
    expect(manifest.deployables).toContainEqual(expect.objectContaining({ name: 'whoop', path: 'supabase/functions/whoop' }));
  });

  it('has a runbook for setting it up', () => {
    expect(existsSync(resolve(root, 'docs/runbooks/whoop-patient-integration.md'))).toBe(true);
    const runbook = read('docs/runbooks/whoop-patient-integration.md');
    for (const name of WHOOP_VARS) expect(runbook).toContain(name);
    expect(runbook).toContain('whoop_integration');
  });
});
