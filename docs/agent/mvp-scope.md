# MVP Scope (Phase 1)

> What to build NOW. If a feature is not listed here, it is Phase 2+. Do NOT implement Phase 2+ features unless explicitly asked.

## Roles in MVP

Guest, Patient, Doctor, Super Admin (minimal).

## Public Pages

- `/` — Landing page (hero, features, CTA)
- `/ai-chat` — AI Health Agent (guest mode, no login required)
- `/find-doctor` — Search doctors by specialty, location, availability (data from Supabase)
- `/find-clinic` — Browse clinic profiles
- `/insurance` — Browse insurance plans (read-only)
- `/health-education` — Health articles (static content)

## Auth Pages

- `/auth/login` — Email/password + mobile OTP login
- `/auth/register` — Multi-step: method → OTP → role selection → profile → dashboard
- `/auth/forgot-password` — Email → reset link → new password
- `/auth/verify-otp` — Shared OTP input screen
- `/auth/onboarding` — Post-registration guided setup (skippable)

## Patient Pages

- `/patient/dashboard` — Health overview, upcoming appointments, medication reminders, AI chat entry point
- `/patient/ai-chat` — Full AI chat with patient context, document upload, pre-visit assessment
- `/patient/appointments` — List upcoming/past; book in-person appointments; cancel/reschedule
- `/patient/appointments/book` — Booking flow: select doctor → date → time → confirm
- `/patient/appointments/:id` — Appointment detail
- `/patient/records` — Personal health record (manual entry): conditions, allergies, medications, vaccinations
- `/patient/lab-results` — View doctor-uploaded results; AI plain-language explanation
- `/patient/prescriptions` — View active/past prescriptions (doctor-issued)
- `/patient/messages` — Secure text messaging with doctors
- `/patient/messages/:id` — Conversation detail
- `/patient/notifications` — Notification center
- `/patient/profile` — Personal info, Emirates ID, notification preferences

## Doctor Pages

- `/doctor/dashboard` — Today's appointments, patient queue, unread messages
- `/doctor/patients` — Search patients, view health records (with consent)
- `/doctor/patients/:id` — Patient profile and records
- `/doctor/appointments` — View schedule, manage availability (in-person only)
- `/doctor/appointments/:id` — Appointment detail
- `/doctor/prescriptions` — View/create digital prescriptions
- `/doctor/prescriptions/new` — Create prescription form
- `/doctor/lab-orders` — Create lab orders (stored in patient record; lab integration Phase 3)
- `/doctor/lab-orders/new` — Create lab order form
- `/doctor/schedule` — Availability and calendar management
- `/doctor/messages` — Secure messaging with patients
- `/doctor/messages/:id` — Conversation detail
- `/doctor/notifications` — Notification center
- `/doctor/profile` — Professional profile, bio, availability

## Admin Pages (Minimal)

- `/admin/dashboard` — Basic platform overview
- `/admin/users` — Create/edit/suspend user accounts
- `/admin/insurance` — CRUD insurance plans

## Database Tables for MVP

See `docs/agent/schema-reference.md` — use only tables marked **Phase 1**.

## Infrastructure

- Supabase Auth: email + phone (OTP) providers
- Supabase Storage: buckets for `avatars`, `documents`, `medical-files`
- Edge Functions: `ai-chat` (chat completion + streaming), `ai-document-analyze` (OCR/vision), `ai-embed` (embeddings)
- RLS policies on all tables scoped by `auth.uid()` and role
- CI/CD: GitHub Actions → lint + typecheck + build → deploy to Vercel

## Current Code State (Bolt Prototype)

> The UI was prototyped using Bolt. This section tracks what exists in code vs what still needs to be built. See `docs/agent/bolt-code-audit.md` for detailed conflict analysis.

### What Bolt Has Built

**Working with Supabase (but wrong schema)**:
- FindDoctor — queries `doctors` (needs migration to `doctor_profiles` + `user_profiles`)
- FindClinic — queries `hospitals` (Phase 3 table; hardcode for MVP)
- PatientAppointments — queries `appointments` + `doctors` + `doctor_ratings` (schema mismatch)
- PatientPrescriptions — queries `prescriptions` + `doctors` (flat vs normalized)
- DoctorProfile — queries `profiles` (needs migration to `user_profiles`)
- BookingModal — inserts into `appointments` (column mismatch)

**UI-only (static/mock data)**:
- Home, Insurance, HealthEducation, Pharmacy, Laboratories
- PatientDashboard, PatientRecords, PatientMessages, PatientProfile
- DoctorDashboard, DoctorAppointments, DoctorPatients, DoctorPrescriptions, DoctorMessages
- AIChat (local rule-based, no Edge Functions)

**Extra pages not in MVP spec**:
- `/pharmacy` — defer to Phase 3
- `/laboratories` — defer to Phase 3
- `/appointment-showcase` — design demo, remove

### What Still Needs to Be Built

| Category | Items | Priority |
|---|---|---|
| Database | Supabase migrations for all Phase 1 tables, RLS policies | Highest |
| Auth | `auth-context.tsx`, login, register, OTP, forgot-password, onboarding, route guards | Highest |
| Shared types | `src/types/` matching spec schema | High |
| Custom hooks | `src/hooks/` for Supabase queries | High |
| Schema migration | Rewire existing Bolt queries to use spec tables | High |
| AI backend | Edge Functions (ai-chat, ai-document-analyze, ai-embed) | High |
| Missing pages | Admin (dashboard, users, insurance), patient (ai-chat, lab-results, notifications, emergency-profile, booking flow), doctor (patient detail, create prescription, lab orders, schedule, notifications) | High |
| System pages | 404, 500, maintenance, access-denied | Medium |
| Storage | Supabase Storage buckets (avatars, documents, medical-files) | Medium |
| CI/CD | GitHub Actions pipeline | Medium |

### Guiding Principle

Bolt's UI components are the **visual reference** — preserve their look and feel. Replace data-fetching, types, and business logic to match the spec. See `AGENTS.md` for the full rule.

## Decisions Added 2026-11-30 (Clinic Portal Q&A, Slack #aryaix_ceenaix)

These decisions moved items out of Phase 3 into the current build. Source: Parnia's answers to Tooraj's open questions (QA-192, QA-216, QA-221, QA-231, QA-238, #131).

- **Identity**: Emirates ID via UAE Pass is the master identifier for patient, doctor, and clinic staff accounts. Mobile is a contact field only and is never used as an identifier or for search.
- **Walk-in lookup (QA-192)**: exact full Emirates ID match only. Unmatched IDs create a provisional patient that merges on UAE Pass login. Every lookup is logged (staff, clinic, time) and rate-limited. Record access requires patient consent via UAE Pass (in-app approval or QR at reception).
- **Service prices (QA-216)**: clinic service prices feed booking now. The price is copied onto the appointment at booking. Billing and insurance claims remain later.
- **Clinic inbox (QA-221)**: shared clinic inbox. Threads belong to the clinic with an assigned staff member. Access comes from UAE Pass identity plus role at that clinic. Removing staff removes their role; conversations stay with the clinic.
- **NABIDH for clinics (QA-231)**: each clinic is the submitting facility with its own DHA facility licence and NABIDH credentials. Only verified Emirates IDs are submitted. Each encounter has a tracked status (sent / accepted / failed) and failures retry from a queue. Alerts: failed submissions, encounters blocked by unverified Emirates ID, unsent encounters after 48 hours, licence or credentials expiring.
- **DHA licence badge (QA-238)**: `dha_status` enum `pending | active | expired | suspended | rejected`. For doctors, the Emirates ID (via UAE Pass) is the key to their DHA professional licence on Sheryan. Super admin verifies against the Emirates ID and records licence number, expiry, evidence, verifier, and time. Badge shows only when `active` and not expired. Nightly job sets `expired`. Automatic DHA lookup by Emirates ID waits for DHA API access.
- **Doctor portal (#131)**: medication-change review is in scope. Changes from pharmacies, patients, or the AI Scribe require doctor approval recorded against the doctor's UAE Pass identity. Consultation fee is owned by clinic and admin (doctors view only) for clinic-affiliated doctors; independent doctors manage their own fee.

External blockers: UAE Pass credentials and NABIDH sandbox/production credentials are required before live integration. Build behind an adapter so the flows can be tested without them.

Open points to confirm with product:

- QA-238 was raised for the **clinic facility** badge (`facilities.dha_status`, currently treated as licensed only when the value is `'licensed'`), but the answer describes the **doctor** professional licence (currently `doctor_profiles.dha_license_verified` boolean). Confirm the same enum and verification fields apply to facilities.
- Phone OTP sign-in (`supabase.auth.signInWithOtp` in `src/lib/auth-context.tsx`) uses the mobile number as a login identifier, which conflicts with "mobile is never an identifier". Confirm whether phone OTP stays as a sign-in method until UAE Pass ships.
- `user_profiles.emirates_id` is plain text typed by the patient and is not verified or encrypted. "Verified Emirates ID" (needed for NABIDH and the walk-in merge) only exists once UAE Pass is connected.

## NOT in MVP

- Virtual consultation (video/audio) — Phase 2
- Live AI transcription / recording — Phase 2
- Family member accounts — Phase 2
- Payments (Stripe) — Phase 2
- Arabic / RTL — Phase 2
- Push notifications (FCM) — Phase 2
- Nurse, Pharmacy, Lab, Facility Admin roles — Phase 3
- DHA Salama integration, DHA Practitioner/Facility registry APIs, Shafafiya eClaims — Phase 3
- Insurance claims processing — Phase 3
- Emergency access — Phase 3
- Analytics dashboards — Phase 4
