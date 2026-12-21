const parseEnvFile = (text: string): Record<string, string> =>
  Object.fromEntries(
    text
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith('#') && line.includes('='))
      .map((line) => {
        const index = line.indexOf('=');
        return [line.slice(0, index).trim(), line.slice(index + 1).trim().replace(/^['"]|['"]$/g, '')];
      })
  );

/** Process environment layered over the local secrets file (never committed). */
export const loadTestEnv = (): Record<string, string | undefined> => {
  const path = Deno.env.get('CEENAIX_AI_TEST_ENV') ?? `${Deno.env.get('HOME')}/.ceenaix-azure-ai-test.env`;
  let fileEnv: Record<string, string> = {};
  try {
    fileEnv = parseEnvFile(Deno.readTextFileSync(path));
  } catch {
    fileEnv = {};
  }
  return { ...fileEnv, ...Deno.env.toObject() };
};

export const outputDir = (env: Record<string, string | undefined>) => env.CEENAIX_AI_TEST_DIR ?? '/tmp/ceenaix-ai-live';
