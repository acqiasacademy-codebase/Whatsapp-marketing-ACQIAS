# Broadcast Desk UX audit and improvement roadmap

This audit is based on the current application source code and existing Supabase schema. It distinguishes improvements already included in this update from recommended follow-up work.

## Included in this update

- **Manual single-contact creation:** Add a contact from the Contacts page without creating a CSV. The form accepts name, international phone number, email and comma-separated tags.
- **Consent-safe defaults:** A manually added contact is not eligible for marketing by default. The operator must explicitly confirm that valid permission has been obtained.
- **Duplicate protection:** The API rejects a phone number that already exists and returns a helpful conflict message instead of silently overwriting the existing record.
- **Validation:** International phone number format, email length/format and tag count/length are checked by the server.
- **Accurate consent totals:** Contacts page KPI cards use exact database counts rather than calculating totals from the 2,000 most recent rows loaded in the table.
- **Import feedback:** The success notification reports invalid rows skipped and duplicate rows merged.
- **Discoverability:** The manual-add action is available next to Import Contacts and in the Contacts empty state. The Dashboard quick action now points users to manage contacts, not only import a CSV.

## Recommended next improvements

### P1 — Contact list pagination and server-side search

The Contacts API currently returns the 2,000 most recent contacts, and searching/filtering happens in the browser over that result. Users cannot reliably find older records once the database grows beyond this limit. Add server-side search, consent filters, tag filters, pagination and total/result counts. Keep the default page size modest (for example, 50 or 100 rows).

### P1 — Edit contact and manage consent

The Contacts page is currently list/import/export oriented; it has no direct edit action. Add a contact detail/edit drawer for name, email and tags, plus a distinct **Mark as opted out** action. Do not use hard deletion as the normal way to suppress a recipient. Record consent source and timestamps, and require an explicit action before changing consent to opted in.

### P1 — Campaign audience selection and pre-send review

Campaign creation currently queues all contacts that have active recorded marketing consent. Add tag-based audiences or saved segments, show the exact eligible recipient count, preview template substitutions using sample contacts, and require a final review before queueing. Make exclusions (unsubscribed, no consent, invalid phone) visible.

### P1 — Campaign detail and delivery recovery

Campaigns currently show aggregate counts in the list and reports. Add a campaign detail view with recipient-level status, failure reason, timestamps and export. Provide a safe retry for failed recipients only, with idempotency checks so already accepted messages are not resent.

### P2 — Better CSV import review

Add a pre-import preview with a sample of parsed rows, detected phone/name/email columns, duplicate counts and invalid-row reasons. After importing, offer a downloadable CSV of skipped rows with a reason column. The current UI reports totals but does not let an operator inspect or download every invalid row.

### P2 — Inbox workflow improvements

The inbox currently sends plain-text replies only while the WhatsApp 24-hour customer-service window is open. Add approved one-to-one template sending when the window is closed, canned replies, clearer window-expiry timing and a contact summary (tags and consent state). Add media sending only after the relevant upload and WhatsApp media API flow is implemented end to end.

### P2 — Template compatibility and preview

The current campaign/test sending flow supports numbered body variables and text headers, while rejecting some media headers and dynamic URL button parameters. Display a full template preview (header, body, footer, buttons and language) and show compatibility before a user starts a campaign. Add media and button-parameter support as a separate tested enhancement.

### P2 — Operational health and worker visibility

Settings checks the WhatsApp/Meta connection, but operators also need to know whether the webhook is receiving status updates and whether the background campaign worker is alive. Add a last-webhook-received timestamp, last-worker-heartbeat timestamp, queue depth and a clear recovery action. Do not present Meta connectivity as proof that the worker or webhook is healthy.

### P3 — Scale list screens

Several list endpoints are intentionally bounded: Contacts (2,000), Campaigns (200), Inbox conversations (200) and conversation messages (300). Add pagination or cursor-based loading before these datasets grow large. Reports should also clearly state whether totals cover all campaigns or only the currently loaded page.

### P3 — Small interaction polish

Add copy-phone actions, clear-filter controls, loading/empty states for every filter combination, keyboard focus management for dialogs, and confirmation before queueing a large campaign. Keep error messages actionable and preserve user-entered form values after a failed submission.

## Suggested implementation order

1. Contact pagination/search and edit/opt-out controls.
2. Campaign audience segments, exact audience preview and final confirmation.
3. Campaign detail, recipient-level failures and safe retry.
4. CSV import preview and skipped-row report.
5. Inbox template replies and quick replies.
6. Webhook/worker health indicators and scaled list pagination.
