/**
 * QA-641: the server name of what an admin typed or pasted: "https://PACS.lab.ae/viewer" gives
 * "pacs.lab.ae". Null when there is no valid name (same rule as admin_set_lab_viewer_address).
 */
export const viewerHostFrom = (value: string): string | null => {
  const host = value
    .trim()
    .replace(/^https:\/\//i, '')
    .replace(/[/?#].*$/, '')
    .toLowerCase()
    .replace(/:443$/, '');
  return /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*\.[a-z]{2,}(:[0-9]{2,5})?$/.test(host) && host.length <= 253
    ? host
    : null;
};
