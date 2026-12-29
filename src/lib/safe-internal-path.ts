/**
 * QA-620: a "redirect" query value is used only when it is a path on this site (never another
 * host, a protocol-relative "//host" or a "javascript:" link).
 */
export const safeInternalPath = (value: string | null | undefined): string | null => {
  const path = (value ?? '').trim();
  if (!path.startsWith('/') || path.startsWith('//') || path.startsWith('/\\')) return null;
  return path;
};
