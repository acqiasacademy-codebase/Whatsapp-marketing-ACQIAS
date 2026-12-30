# Broadcast Desk

**Release: 2.1.3 — bulk contact controls, cleaner CRM pipeline and campaign deletion access**

## Interface update (v2.0 — soft-card UI)

The whole interface uses rounded white cards on a quiet canvas, ink-black primary actions, a subtle green accent, pill tabs and tags, and hatched chart tracks. The login page and sidebar are fixed to the device height and never scroll. The interface uses no drop shadows. The Settings page includes a controlled test-message flow for sending one approved template to an opted-in contact and checking webhook delivery status.

Design tokens and component conventions are documented in `docs/design-system.md`. The app uses its own plain CSS (`src/app/globals.css`) and native React controls; there is no Tailwind or component library, and Geist is the only added font package.

### Install and run

```powershell
npm install
npm run check
npm run build
npm run dev
```

Keep your existing `.env` / `.env.local` file and Supabase project. Apply all SQL migrations in `supabase/migrations` in numeric order (`001` through `012`) before deploying this release. Migrations `010` through `012` are required for admin-only data access, CRM leads, campaign reply attribution and atomic campaign recipient queueing. Mark the intended Supabase Auth user with `raw_app_meta_data.role = "admin"` as described in section 3. Run `npm run worker` in a separate terminal or as a persistent worker service.

A private, single-company WhatsApp Marketing Manager. It is intentionally **not** a multi-tenant SaaS product. It is designed for one business, one WhatsApp Business Account and one connected phone number.

## Included in this package

- Admin login using Supabase Auth (no public sign-up screen)
- Dashboard with contact, campaign and message totals
- Manual single-contact creation, CSV contact import, search, tags and consent tracking; contact rows support individual or current-page bulk selection, opt-in, opt-out and permanent deletion
- India-first phone normalization: bare 10-digit Indian mobile numbers are stored with `+91` automatically
- CRM Leads pipeline with automatic WhatsApp conversation lead creation, stages, follow-up dates and internal notes; neutral stage/card borders with restrained stage markers
- Campaign CSV audience matching for existing vs new contacts, individual selection and exact recipient snapshots; safe deletion of completed/failed/cancelled campaigns from the campaign list
- Campaign reply attribution back to the matching contact lead
- Fixed-height WhatsApp-style inbox with independent conversation and message scrolling
- Colour-coded lead pipeline stages and horizontally scrollable summary metrics
- Meta-approved WhatsApp template sync (creating and submitting templates from this app is not implemented in this release)
- Campaign creation using positional body variables such as `{{1}}` and `{{2}}`
- Supabase-backed campaign queue and a separate Node worker for sending
- WhatsApp inbox for incoming conversations and manual text replies
- Settings test-message sender using an approved template and an opted-in contact
- Delivery/read status tracking for test sends through the WhatsApp webhook
- 24-hour customer service-window guard for free-form replies
- Message status webhooks: sent, delivered, read and failed
- Campaign reports and CSV export
- Automatic opt-out handling for exact inbound keywords: STOP, UNSUBSCRIBE, OPT OUT, OPT-OUT, CANCEL, END and QUIT
- SQL schema, worker, environment template and setup guide

## Technology

- Next.js 16 App Router, React 19 and TypeScript
- App-owned CSS design tokens, native React controls and Lucide icons
- Supabase Auth + PostgreSQL
- Meta WhatsApp Cloud API (Graph API version is configurable)
- Supabase RPC-backed queue + a separate Node.js worker (no Redis required)
- Recharts 3 and Papa Parse

## 1. Requirements

- Node.js 22.13+ recommended (or Node 20.19+ / 24+)
- npm
- A Supabase project
- A Meta Developer App with WhatsApp Cloud API enabled
- A WhatsApp Business Account and one registered business phone number
- A public HTTPS URL for Meta webhooks when moving beyond local development

## 2. Install

The interface is maintained locally in `src/app/globals.css` and the native shared primitives in `src/components/ui/`. Extend those components and the `--bd-*` tokens documented in `docs/design-system.md`; no external UI setup step is required.

The project pins ESLint to the 9.x line because the ESLint plugins bundled with the selected Next.js configuration currently declare peer support through ESLint 9. Avoid upgrading this project to ESLint 10 until those plugins declare compatibility.

On npm versions that ask for install-script approval, approve `esbuild` before running the separate worker if npm reports that its postinstall script was skipped:

```powershell
npm install-scripts approve esbuild
npm rebuild esbuild
```


```bash
npm install
cp .env.example .env.local
```

On Windows PowerShell, use:

```powershell
Copy-Item .env.example .env.local
```

Open `.env.local` and fill in the values described below. Never commit this file to Git.

## India-first phone numbers and CRM

Indian 10-digit mobile numbers are automatically normalized and stored as `+91XXXXXXXXXX` when contacts are added manually, imported from CSV, uploaded in a campaign audience, or received through the WhatsApp webhook. Numbers with an explicit international country code are preserved. Existing legacy `+<10-digit>` Indian numbers are normalized by migration 011 where no canonical duplicate exists.

Migration 011 creates one lead per contact and automatically creates/links a lead when a WhatsApp conversation is first received. The Leads page supports stage changes, follow-up dates and internal notes. Inbound replies received within seven days of a sent campaign recipient are attributed to that campaign for lead history; this is an attribution heuristic, not proof that the campaign caused the reply. Migration 012 queues a campaign and its exact recipient snapshot atomically.

## 3. Configure Supabase

1. Create a Supabase project.
2. Open **Project Settings → API** (or the project's Connect/API-key panel).
3. Copy the Project URL into `NEXT_PUBLIC_SUPABASE_URL`.
4. Copy the publishable key into `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`.
5. Copy the server-side service-role/secret key into `SUPABASE_SERVICE_ROLE_KEY`. This key must never be exposed to the browser.
6. Open **SQL Editor** and run `supabase/migrations/001_initial_schema.sql`, followed by each unapplied migration in order: `002_worker_recovery.sql` through `012_atomic_campaign_audience_queue.sql`. Migration 010 removes broad authenticated read policies, restricts storage uploads to admin claims, deduplicates webhook status events, makes inbox unread counters atomic and installs the authoritative dashboard send ledger. Migration 011 creates the Leads CRM and campaign-reply attribution. Migration 012 adds transactional campaign queueing for the exact selected audience and any newly imported contacts. Do not rerun migration 001 on an existing database.
7. Open **Authentication → Users** and create one administrator user with email and password. Public sign-up is not implemented in this app.
8. Set the intended user's server-controlled `app_metadata.role` to `admin` using the Supabase SQL Editor (replace the email):

   ```sql
   UPDATE auth.users
   SET raw_app_meta_data = COALESCE(raw_app_meta_data, '{}'::jsonb) || '{"role":"admin"}'::jsonb
   WHERE email = 'admin@example.com';
   ```

   Do not use `user_metadata` for this role; users can edit their own user metadata. Sign out and sign in again after changing the role.
9. In Supabase Auth URL Configuration, add your local URL (for example `http://localhost:3000`) and your production URL to the allowed redirect/site URL configuration.

The API routes verify that the signed-in user has the server-controlled `app_metadata.role = admin` claim, then use the server-only service key for database operations. The service-role key must never be exposed to the browser.

## 4. Configure Meta / WhatsApp Cloud API

In your Meta Developer App:

1. Add the **WhatsApp** product and complete the WhatsApp Business Platform onboarding.
2. Connect the business's single WhatsApp phone number. If that number is already active in the WhatsApp Business mobile app, check Meta's current coexistence/migration eligibility and implications before onboarding it to the Platform.
3. Create a System User in Meta Business Settings and generate a long-lived/permanent token with the required WhatsApp permissions: `whatsapp_business_messaging` and `whatsapp_business_management`.
4. Copy the token into `WHATSAPP_ACCESS_TOKEN`.
5. Copy the registered **Phone Number ID** into `WHATSAPP_PHONE_NUMBER_ID` (not the visible phone number).
6. Copy the **WhatsApp Business Account ID** into `WHATSAPP_BUSINESS_ACCOUNT_ID`.
7. Copy your Meta App Secret into `META_APP_SECRET`. The webhook route uses it to validate `X-Hub-Signature-256`.
8. Set `WHATSAPP_WEBHOOK_VERIFY_TOKEN` to a long random string of your choice. You will enter the same value in Meta's webhook verification form.
9. Confirm the Graph API version in Meta's current documentation and set `WHATSAPP_GRAPH_API_VERSION` accordingly. The sample defaults to `v27.0`; Meta versions change over time.

The app uses the official Cloud API endpoint for sending messages. It does not automate WhatsApp Web and it does not use unofficial browser sessions.

### Webhook configuration

The callback URL is:

```text
https://YOUR_PUBLIC_DOMAIN/api/webhooks/whatsapp
```

The verify token is the value from `WHATSAPP_WEBHOOK_VERIFY_TOKEN`.

In the Meta Developer App, configure the `whatsapp_business_account` webhook object and enable the `messages` field. That field carries both inbound messages and outbound message-status notifications. Also subscribe the app to the WhatsApp Business Account using the same access token, for example:

```bash
curl -X POST "https://graph.facebook.com/v27.0/YOUR_WHATSAPP_BUSINESS_ACCOUNT_ID/subscribed_apps" \
  -H "Authorization: Bearer YOUR_ACCESS_TOKEN"
```

Use the Graph API version configured in `.env.local` instead of `v27.0` if Meta has moved on. In local development, Meta cannot reach `localhost`; expose it through an HTTPS tunnel such as ngrok or Cloudflare Tunnel and use that temporary public URL for webhook testing.

### Templates

Create and submit message templates for review in Meta Business Manager. In Broadcast Desk, open **Templates → Sync from Meta**. The sync reads every page from the configured WABA and stores the returned templates in Supabase. Pending and rejected templates remain visible for status tracking; only templates with status `APPROVED` can start campaigns.

Campaign sending supports Meta-approved templates with:

- A text body and positional/numeric body placeholders such as `{{1}}`, `{{2}}`
- Synced header, body, footer and CTA button structure from Meta
- Image, video and document media headers (files are uploaded to a private Supabase Storage bucket, then uploaded to Meta by the worker)
- Static CTA buttons included by the approved Meta template
- Dynamic URL CTA buttons with one numbered placeholder, mapped to a per-contact field

Dynamic text header variables and named or multi-part dynamic URL placeholders are not supported yet. The app does not create or edit templates. Manage template creation and approval in Meta.

## 5. Run locally

Use two terminals from the project root.

Terminal 1 — web app:

```bash
npm run dev
```

Open `http://localhost:3000` and sign in using the administrator you created in Supabase.

Terminal 2 — message worker:

```bash
npm run worker
```

The worker claims eligible recipients from Supabase, sends messages sequentially through Meta, and records the returned WhatsApp message IDs on each campaign recipient before secondary conversation-history writes. If Meta has accepted a message, a later local persistence error is logged and recovered without marking the recipient failed or blindly retrying a possible duplicate. Campaigns remain queued while the worker is stopped. Keep the worker running while campaigns are being sent.

The worker reads `.env.local` and `.env` directly through `dotenv`.

## 6. Contact CSV format

A minimal CSV can look like this:

```csv
name,phone,email,tags,opted_in,city
Asha Rao,+919876543210,asha@example.com,customers,yes,Bhubaneswar
Rohan Das,+14155550123,rohan@example.com,leads,no,San Francisco
```

- `phone` is required. Use an international number with country calling code (E.164 format recommended), for example `+919876543210`.
- `name`, `email`, `tags`, and `opted_in` are optional.
- `tags` can contain multiple values separated by commas or semicolons. If commas are used inside a CSV value, quote the cell.
- `opted_in` accepts yes/true/1 or no/false/0.
- Any other columns are stored in `custom_fields`. Use a mapping such as `custom_fields.city` for a template variable.
- The import dialog includes a confirmation checkbox. Do not confirm consent unless the business has a valid basis/permission to send the relevant WhatsApp messages.
- Re-importing a CSV without consent values does not revoke previously stored consent. Explicit no/false values do revoke it.
- An exact inbound STOP/UNSUBSCRIBE/OPT OUT/CANCEL/END/QUIT keyword automatically marks the contact as opted out.

Contacts without active recorded marketing consent are excluded from campaign audiences. A customer sending a regular inbound message is not automatically treated as having opted in to promotional campaigns.

## 7. Test a WhatsApp message

1. Sync approved templates from the Templates page.
2. Make sure the intended test recipient exists in Contacts and has active, recorded WhatsApp consent.
3. Open Settings, choose the opted-in contact and an approved template, and enter any required numbered body variables.
4. Confirm the recipient has agreed to receive messages, then send the test.
5. The app shows Meta acceptance immediately and updates to delivered, read or failed when the `messages` webhook event arrives.

This is a real WhatsApp send, not a sandbox preview. The test tool only lists contacts marked opted-in and not unsubscribed. It does not send arbitrary free-form text; approved templates are used so the test can start a business-initiated conversation outside the 24-hour customer service window. Delivery-status tracking requires the Meta webhook `messages` field to be subscribed and reachable over HTTPS.

## 8. Campaign flow

1. Import contacts and record their marketing consent.
2. Sync approved templates from Meta.
3. Open Campaigns and create a campaign.
4. Enter a campaign name and choose an approved template.
5. Map each numbered body variable to `name`, `phone`, `email` or a custom CSV field such as `custom_fields.city`.
6. Queue the campaign. The worker sends the template once per eligible contact.
7. Meta sends webhook notifications. The app updates the per-recipient message state and campaign totals.

Current implementation supports all active opted-in contacts or a selected contact tag as the audience. Campaigns can be cancelled, safely retry eligible failures and deleted after they are no longer queued or processing. Scheduling and pause/resume are not implemented.

## 9. Reporting and list behavior

- Contacts and campaigns use server-side pagination and search, so older records are not hidden behind a fixed first-page result set.
- The dashboard uses `get_dashboard_overview_v2()` from migration 010 to load all-time totals and the last-seven-days chart in one request. The outbound count ledger includes campaign recipient sends and standalone inbox/template sends. Ambiguous send outcomes are kept separate from accepted, delivered, read and failed messages.
- The Reports page uses `get_campaign_report()` to aggregate all campaigns while returning the latest 250 campaigns in its table and CSV export. Campaign rows display an `unknown` outcome count where Meta's acceptance could not be confirmed.
- Campaign deletion preserves message history and analytics rows by clearing their campaign/recipient foreign-key references; campaign recipient rows are removed. Active or still-processing campaigns cannot be deleted.

## 10. Inbox rules

- Incoming WhatsApp messages create/update a contact, conversation and message record.
- The inbox displays text messages and a descriptive placeholder for received media messages. Incoming media is not yet downloaded or previewed, and the manual composer currently sends text only.
- Manual text replies are allowed only when the most recent inbound message is within the 24-hour customer service window. The latest inbound timestamp is fetched separately from the 300-message display history so older long conversations are checked correctly.
- Manual text and template replies are written to the `messages` table as `sending` before the Cloud API request. Confirmed Meta acceptance updates the existing row and reconciles any delivery/read webhook that arrived early. A definite Meta 4xx rejection is marked `failed`; network failures, Meta 5xx responses, missing IDs or interrupted persistence are marked `unknown` and must not be blindly retried. This avoids losing the local conversation record and reduces duplicate-send risk, but no external API can provide exactly-once delivery when the provider response is ambiguous.
- Outside that window, use an approved template to initiate contact. This is required by the WhatsApp Business Platform and is not an app-side restriction that can be safely bypassed.
- The app does not include chatbot flows or automatic AI replies; customer messaging is operator-driven.
- The inbox currently supports text messages and approved text-header templates. It does not yet download/preview inbound media, send attachments, provide voice/video calling, or paginate all message history beyond the latest 300 messages per conversation and latest 200 conversations in the inbox list.

## 11. Production deployment (Cloudflare)

The web app deploys to **Cloudflare Workers** using the [OpenNext Cloudflare adapter](https://opennext.js.org/cloudflare) (`@opennextjs/cloudflare`). Cloudflare's current Next.js path is Workers with static assets; Cloudflare Pages is not used for server-rendered Next.js apps, and the Git-connected dashboard flow is Workers Builds. The arrangement is:

- **Next.js app:** Cloudflare Workers (this repository, `wrangler.jsonc` and `open-next.config.ts`).
- **Supabase:** hosted Supabase project.
- **Worker:** a persistent Node.js service on Railway, Render, Fly.io or a VPS. It cannot run on Cloudflare Workers because it is a long-running polling process.

### Files added for Cloudflare

| File | Purpose |
| --- | --- |
| `wrangler.jsonc` | Worker name, entry (`.open-next/worker.js`), static assets and the `nodejs_compat` flag |
| `open-next.config.ts` | OpenNext configuration (no incremental cache is needed; every route is dynamic) |
| `scripts/copy-proxy-to-standalone.mjs` | Build helper that copies the compiled `proxy.ts` into Next.js standalone output, which the adapter needs on Next.js 16.5 |
| `.dev.vars.example` | Template for local secrets used by `npm run preview` |

### Scripts

```powershell
npm run preview   # build for Cloudflare and run locally in the Workers runtime
npm run deploy    # build for Cloudflare and deploy with Wrangler
npm run upload    # build and upload a new version without deploying it
```

Keep using `npm run dev` for everyday development. `npm run build` is still the plain Next.js build and `npm run lint` / `npm run typecheck` are unchanged.

### First deployment

1. Sign in once: `npx wrangler login`.
2. Add the variables below in the Cloudflare dashboard (Workers & Pages, your Worker, Settings, Variables and Secrets). Add the three secrets with `npx wrangler secret put NAME`, or in the dashboard as type Secret.
   - Secrets: `SUPABASE_SERVICE_ROLE_KEY`, `WHATSAPP_ACCESS_TOKEN`, `META_APP_SECRET`, `WHATSAPP_WEBHOOK_VERIFY_TOKEN`.
   - Plain variables: `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_BUSINESS_ACCOUNT_ID`, `WHATSAPP_GRAPH_API_VERSION`.
3. `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` and `NEXT_PUBLIC_APP_NAME` are inlined at **build time**. Put them in `.env.local` when deploying from your computer, or in the build variables of Workers Builds when deploying from Git.
4. Run `npm run deploy`. Wrangler prints the `*.workers.dev` URL; attach your own domain under Settings, Domains and Routes.

For Git deployments use Workers Builds with build command `npx opennextjs-cloudflare build` and deploy command `npx opennextjs-cloudflare deploy`.

Set the same Supabase and WhatsApp server-side values in the worker's own environment. The worker must run continuously.

After deploying, update the Meta webhook callback to `https://YOUR_DOMAIN/api/webhooks/whatsapp`, verify it, and subscribe to `messages`. Test with a small internal opted-in list and a template before sending to a larger audience.

## 12. Important operational notes

- WhatsApp pricing, template categories, messaging limits, token rules and Graph API versions are controlled by Meta and may change. Check Meta's current documentation before launch.
- Delivery status is event-driven and may not be immediate. “Sent” means accepted by the API; it is not equivalent to delivered.
- Some recipients may not return read receipts. Do not interpret missing read status as a confirmed failure.
- The campaign page shows aggregated counts. Per-recipient statuses and error details are stored in `campaign_recipients` and `messages` in Supabase.
- Treat the Meta token, Meta App Secret and Supabase service key as production secrets. Rotate them if exposed.

## 13. Troubleshooting

**Turbopack warns that it found a lockfile in the parent Windows user folder**  
This project sets `turbopack.root` to its own working directory in `next.config.ts`. Make sure you run `npm run dev` from the extracted project folder (the same folder that contains `package.json`). If the warning appears after replacing the config, stop and restart the dev server.

**Next.js creates `AGENTS.md` or upgrade instructions**  
The project disables those optional generated files in `next.config.ts`. Restart the dev server after updating the configuration; remove any generated `AGENTS.md` file manually if it was created before this update and you do not need it.

**`npm install` says esbuild's install script was not approved**  
Run `npm install-scripts approve esbuild` and then `npm rebuild esbuild`. This is an npm install-script security prompt, not an application error.


**The terminal shows `GET / 307`, `GET /dashboard 307`, then `GET /login 200`**  
This is expected before the first login: `/` redirects to the dashboard, and the protected dashboard redirects unauthenticated visitors to `/login`. After signing in with the administrator account created in Supabase, `/dashboard` should load. If it keeps returning to `/login` after a successful sign-in, check the Supabase URL/key, Auth site URL settings, browser cookies and the admin user's credentials.

**Login redirects back to the login page**  
Check the Supabase URL and publishable key, confirm the user exists in Supabase Auth, and restart Next.js after changing `.env.local`.

**Templates do not sync**  
Check the WABA ID, access token, `whatsapp_business_management` permission and whether the app/system user has access to the WhatsApp Business Account.

**Campaign stays queued**  
Make sure `npm run worker` is running and the worker has the same Supabase and WhatsApp credentials.

**Messages fail**  
Open Supabase `campaign_recipients` and inspect `error_message`. Check template approval, recipient phone format, recipient eligibility, token permissions and Meta account messaging limits.

**Template sync fails or imports zero templates**  
Confirm that `WHATSAPP_BUSINESS_ACCOUNT_ID` is the WABA ID (not the Phone Number ID or Business Portfolio ID), that the templates appear under that same account in WhatsApp Manager, and that the server-side token has `whatsapp_business_management` permission and access to the WABA. Only approved templates can be used to start campaigns; pending and rejected templates remain visible for status tracking. See the [Meta message templates API reference](https://developers.facebook.com/docs/graph-api/reference/whats-app-business-account/message_templates/).

**Template sync reports a Supabase permission error**  
Run `supabase/migrations/003_service_role_table_privileges.sql` in the Supabase SQL Editor. The server-side `service_role` needs PostgreSQL table privileges in addition to RLS bypass.

**Webhook verification fails**  
The verify token must match exactly. For POST signature validation, `META_APP_SECRET` must be the Meta app's App Secret. Use a public HTTPS callback URL.

---

This package is an implementation starter for a real Meta Cloud API integration. Meta account provisioning, number verification, business approval, template approval, consent collection and production secrets are business-side setup steps and are not completed by source code alone.


### Campaign media uploads

Campaigns with Meta-approved IMAGE, VIDEO or DOCUMENT headers support file selection directly in the campaign composer. The selected asset is uploaded to the private Supabase Storage bucket `campaign-media`; the campaign stores its object path and the background worker uploads the file to the WhatsApp Cloud API `/media` endpoint before sending. Meta media IDs are cached on the campaign and refreshed before they expire, while the original file remains in Supabase for future retries.

Apply migrations `004_campaign_media_headers.sql`, `005_contact_deletion_and_history.sql`, `006_campaign_button_variables.sql`, `007_supabase_campaign_media_uploads.sql`, `008_campaign_media_storage_rls.sql`, `009_reporting_and_performance.sql` and `010_admin_access_and_data_integrity.sql` in order if they have not already been applied. If migrations 004–006 are already applied in your project, run only `007_supabase_campaign_media_uploads.sql`. Migration 007 creates/configures the private `campaign-media` bucket and adds media path, file metadata and Meta media-ID cache columns. No public bucket, public media URL or external object-storage provider is required.

Supported campaign uploads: JPG/PNG images (5 MB maximum), MP4 video (16 MB maximum), and PDF documents (100 MB maximum). The Supabase project's global Storage upload limit must also permit the selected file size. The worker requires the existing `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `WHATSAPP_ACCESS_TOKEN` and `WHATSAPP_PHONE_NUMBER_ID` environment variables.


### Campaign media storage permissions

Apply `supabase/migrations/008_campaign_media_storage_rls.sql` and then `010_admin_access_and_data_integrity.sql`. The current storage policy permits uploads only by an account carrying the server-controlled admin role and only into that user's UUID folder in the private `campaign-media` bucket. The browser sends its Supabase session JWT for TUS uploads; anonymous uploads remain disabled.


### Inbox reply-window behaviour (release 2.1.2)

The inbox calculates the 24-hour customer-service window from the latest inbound WhatsApp message saved by the webhook and compares it against the server clock. A normal text reply is available only before the 24-hour window closes. At or after the 24-hour boundary, choose an approved template. The contact must have active recorded consent and must not be opted out; an inbound message alone is not treated as marketing consent. If the inbox says the window is closed unexpectedly, compare the timestamp shown in the conversation with the customer's actual latest message and verify the Meta webhook subscription and inbound message records.

The inbox and Leads pipeline use viewport-sized work areas. Conversation history and thread list scroll independently; the Leads metric strip scrolls horizontally and each pipeline stage scrolls vertically.
