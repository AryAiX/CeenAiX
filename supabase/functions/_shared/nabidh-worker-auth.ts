// Who may run the NABIDH worker: the service role key as Bearer token, or the shared
// NABIDH_WORKER_SECRET in the x-nabidh-worker-secret header. Pure code so vitest can import it.

const secretsMatch = (given: string, expected: string) => {
  const encoder = new TextEncoder();
  const a = encoder.encode(given);
  const b = encoder.encode(expected);
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  }
  return diff === 0;
};

export const isAuthorizedWorkerRequest = (
  headers: Headers,
  secrets: { serviceRoleKey?: string | null; workerSecret?: string | null }
): boolean => {
  const bearer = headers.get('Authorization')?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim() ?? '';
  const workerHeader = headers.get('x-nabidh-worker-secret')?.trim() ?? '';
  const serviceRoleKey = secrets.serviceRoleKey?.trim() ?? '';
  const workerSecret = secrets.workerSecret?.trim() ?? '';

  if (serviceRoleKey && bearer && secretsMatch(bearer, serviceRoleKey)) return true;
  if (workerSecret && workerHeader && secretsMatch(workerHeader, workerSecret)) return true;
  return false;
};
