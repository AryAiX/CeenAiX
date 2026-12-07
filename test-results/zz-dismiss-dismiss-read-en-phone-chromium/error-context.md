# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: zz-dismiss.spec.ts >> dismiss/read en phone
- Location: e2e/zz-dismiss.spec.ts:5:3

# Error details

```
Error: skeleton flashed after dismiss

expect(received).toBe(expected) // Object.is equality

Expected: 0
Received: 54
```

# Page snapshot

```yaml
- generic [ref=e3]:
  - generic [ref=e4]:
    - button "Open menu" [ref=e5] [cursor=pointer]:
      - img [ref=e6]
    - generic [ref=e7]:
      - button "Dashboard" [ref=e8] [cursor=pointer]:
        - img "CeenAiX" [ref=e9]
      - paragraph [ref=e10]: Notifications
    - button "AI Assistant" [ref=e11] [cursor=pointer]:
      - img [ref=e12]
    - button "Notifications" [ref=e15] [cursor=pointer]:
      - img [ref=e16]
  - main [ref=e20]:
    - generic [ref=e22]:
      - generic [ref=e24]:
        - heading "Notifications" [level=1] [ref=e25]
        - paragraph [ref=e26]: Updates from your care team, all in one place.
      - generic [ref=e27]:
        - generic [ref=e28]: 2 unread
        - button "Refresh" [ref=e30] [cursor=pointer]:
          - img [ref=e31]
          - generic [ref=e36]: Refresh
        - button "Mark all read" [ref=e37] [cursor=pointer]:
          - img [ref=e38]
          - generic [ref=e41]: Mark all read
      - generic [ref=e42]:
        - generic [ref=e44]:
          - generic [ref=e45]:
            - heading "What needs your attention" [level=2] [ref=e46]
            - generic [ref=e47]: Next 2 days
          - generic [ref=e48]:
            - button "Tue 8 Dec Upcoming visit with Dr. Omar Doctor Follow-up consultation Tomorrow · 8:15 AM" [ref=e49] [cursor=pointer]:
              - generic [ref=e50]:
                - generic [ref=e51]: Tue
                - generic [ref=e52]: "8"
                - generic [ref=e53]: Dec
              - generic [ref=e54]:
                - generic [ref=e55]: Upcoming visit with Dr. Omar Doctor
                - generic [ref=e56]: Follow-up consultation
                - emphasis [ref=e57]:
                  - img [ref=e58]
                  - text: Tomorrow · 8:15 AM
              - img [ref=e61]
            - button "New message from Dr. Omar Doctor Your results are ready for review. 1d ago" [ref=e63] [cursor=pointer]:
              - img [ref=e65]
              - generic [ref=e70]:
                - generic [ref=e71]: New message from Dr. Omar Doctor
                - generic [ref=e72]: Your results are ready for review.
                - emphasis [ref=e73]:
                  - img [ref=e74]
                  - text: 1d ago
              - img [ref=e77]
        - generic [ref=e80]:
          - generic [ref=e81]:
            - heading "Notification log" [level=2] [ref=e82]
            - generic [ref=e83]: Newest first
          - generic [ref=e84]:
            - tablist [ref=e85]:
              - tab "All 2" [selected] [ref=e86] [cursor=pointer]
              - tab "Unread 2" [ref=e87] [cursor=pointer]
            - generic [ref=e88]:
              - combobox "Type" [ref=e89]:
                - option "All types" [selected]
                - option "Appointments (1)"
                - option "Medications (0)"
                - option "Lab results (1)"
              - img
          - generic [ref=e90]:
            - generic [ref=e91]: Earlier
            - article [ref=e92]:
              - img [ref=e95]
              - generic [ref=e99]:
                - generic [ref=e100]:
                  - paragraph [ref=e101]: Appointment confirmed!
                  - generic [ref=e102]: Unread
                - paragraph [ref=e103]: Your appointment has been confirmed.
                - generic [ref=e104]:
                  - generic [ref=e105]:
                    - img [ref=e106]
                    - text: 1d ago
                    - generic [ref=e109]: ·
                    - generic [ref=e110]: Appointments
                  - generic [ref=e111]:
                    - button "Open" [ref=e112] [cursor=pointer]
                    - button "Mark read" [ref=e113] [cursor=pointer]:
                      - img [ref=e114]
                      - generic [ref=e117]: Mark read
                    - button "Dismiss" [ref=e118] [cursor=pointer]:
                      - img [ref=e119]
            - article [ref=e122]:
              - img [ref=e125]
              - generic [ref=e130]:
                - generic [ref=e131]:
                  - paragraph [ref=e132]: Lab results ready
                  - generic [ref=e133]: Unread
                - paragraph [ref=e134]: Your HbA1c result is ready.
                - generic [ref=e135]:
                  - generic [ref=e136]:
                    - img [ref=e137]
                    - text: 2d ago
                    - generic [ref=e140]: ·
                    - generic [ref=e141]: Lab results
                  - generic [ref=e142]:
                    - button "Open" [ref=e143] [cursor=pointer]
                    - button "Mark read" [ref=e144] [cursor=pointer]:
                      - img [ref=e145]
                      - generic [ref=e148]: Mark read
                    - button "Dismiss" [ref=e149] [cursor=pointer]:
                      - img [ref=e150]
```

# Test source

```ts
  1  | import { test, expect } from '@playwright/test';
  2  | import { installSupabaseMocks, seedAuthenticatedRole } from './support/supabase-mock';
  3  | const d = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
  4  | for (const lang of ['en', 'ar'] as const) for (const [vp, w, h] of [['phone', 390, 844], ['desk', 1280, 900]] as const) {
  5  |   test(`dismiss/read ${lang} ${vp}`, async ({ page }) => {
  6  |     let rows = [
  7  |       { id: 'n1', user_id: 'x', title: 'Appointment confirmed!', body: 'Your appointment has been confirmed.', type: 'appointment', is_read: false, is_deleted: false, action_url: '/patient/appointments', created_at: d(30), updated_at: d(30) },
  8  |       { id: 'n2', user_id: 'x', title: 'Lab results ready', body: 'Your HbA1c result is ready.', type: 'lab_result', is_read: false, is_deleted: false, action_url: '/patient/lab-results', created_at: d(50), updated_at: d(50) },
  9  |       { id: 'n3', user_id: 'x', title: 'Refill reminder', body: 'Metformin has 5 days left.', type: 'medication', is_read: true, is_deleted: false, action_url: null, created_at: d(80), updated_at: d(80) },
  10 |     ];
  11 |     await seedAuthenticatedRole(page, 'patient');
  12 |     await installSupabaseMocks(page, { role: 'patient' });
  13 |     await page.route('**/rest/v1/notifications*', async (r) => {
  14 |       const req = r.request(); const url = new URL(req.url());
  15 |       if (req.method() === 'PATCH') {
  16 |         const body = req.postDataJSON(); const id = url.searchParams.get('id')?.replace('eq.', '');
  17 |         rows = rows.map((n) => (!id || n.id === id) ? { ...n, ...body } : n).filter((n) => !n.is_deleted);
  18 |         return r.fulfill({ status: 204, body: '' });
  19 |       }
  20 |       if (req.method() !== 'GET') return r.fulfill({ status: 204, body: '' });
  21 |       if (req.headers()['prefer']?.includes('count')) return r.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
  22 |       await new Promise((res) => setTimeout(res, 900)); // slow network, like a phone
  23 |       return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(rows) });
  24 |     });
  25 |     await page.addInitScript((l) => window.localStorage.setItem('ceenaix.lang', l), lang);
  26 |     await page.setViewportSize({ width: w as number, height: h as number });
  27 |     await page.goto('/patient/notifications');
  28 |     await expect(page.locator('article')).toHaveCount(3, { timeout: 8000 });
  29 |     const watch = async (label: string) => {
  30 |       let sk = 0; const t0 = Date.now();
  31 |       while (Date.now() - t0 < 2200) { sk += await page.locator('main .animate-pulse').count(); await page.waitForTimeout(40); }
> 32 |       expect(sk, `skeleton flashed after ${label}`).toBe(0);
     |                                                     ^ Error: skeleton flashed after dismiss
  33 |     };
  34 |     // Dismiss the read row (n3): its X is in the last article.
  35 |     await page.locator('article').nth(2).locator('button').last().click();
  36 |     await page.waitForTimeout(120);
  37 |     await page.screenshot({ path: `/tmp/nv/dis-mid-${lang}-${vp}.png` });
  38 |     await watch('dismiss');
  39 |     await expect(page.locator('article')).toHaveCount(2);
  40 |     // Mark read on first row
  41 |     await page.locator('article').first().locator('button').nth(1).click();
  42 |     await watch('mark read');
  43 |     await expect(page.locator('article').first().locator('button')).toHaveCount(2);
  44 |     // Mark all read
  45 |     await page.locator('main button:visible').filter({ hasText: /Mark all read|تعليم الكل/ }).first().click();
  46 |     await watch('mark all read');
  47 |     // Dismiss the last remaining rows -> empty state, no skeleton
  48 |     await page.locator('article').first().locator('button').last().click();
  49 |     await watch('dismiss 2');
  50 |     await page.locator('article').first().locator('button').last().click();
  51 |     await watch('dismiss 3');
  52 |     await expect(page.locator('article')).toHaveCount(0);
  53 |     await page.screenshot({ path: `/tmp/nv/dis-end-${lang}-${vp}.png` });
  54 |   });
  55 | }
  56 | 
```