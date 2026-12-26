# Broadcast Desk UX audit and implementation status

This roadmap describes the operational features implemented in the current release and the enhancements intentionally deferred to a later phase. The implementation reuses the existing Supabase schema; no additional database migration is required.

## Implemented in this release

### Contact management
- Create a single contact manually or import a CSV.
- Search contacts server-side across the complete database, with 50-row pagination.
- Load the distinct contact-tag list in stable, 1,000-row pages so tag filters are not truncated by the database API row limit.
- Filter by active consent state and contact tag.
- Edit contact name, email and tags without changing consent state.
- Explicitly opt a contact out; the opt-out timestamp is retained and the worker excludes the contact from future sends.
- Export all contacts matching the current filters, with spreadsheet-formula injection protection and a 50,000-row safety limit.
- Download a CSV header template, preview the first five CSV rows before import and download a report of invalid/skipped rows after import.
- Show exact database-wide totals for contacts and active marketing consent.

### Campaign safety and operation
- Select all active opted-in contacts or a tag-based audience segment.
- Block campaign creation while the WhatsApp Cloud API credentials are not configured.
- Preview the exact eligible recipient count and an example recipient.
- Preview numbered template body substitutions using the example contact.
- Require an extra confirmation when the audience contains 100 or more recipients; the server independently enforces this threshold.
- Compare the final server-side audience count with the preview count and stop queueing if the audience changed before confirmation.
- Inspect recipient-level campaign status, attempts, timestamps and failure reasons.
- View queued, processing, sent, delivered, read, failed and cancelled totals.
- Export campaign recipient results, including the Meta message ID and failure reason.
- Retry only failed recipients that have no WhatsApp message ID. Already accepted sends are not retried, to reduce duplicate-message risk.
- Cancel remaining queued campaign work. A message whose request is already in flight may still complete.
- The worker rechecks active consent before sending each message.

### Inbox productivity
- Use quick-reply snippets while the 24-hour customer-service window is open.
- Send an approved template to a contact with active recorded consent, including when the 24-hour window is closed.
- Enter numbered body-template variables and confirm consent before sending.

## Deferred to a later phase

### Template compatibility and richer messaging
- Full template preview of headers, footer, buttons and media.
- Media header uploads and WhatsApp media sending.
- Dynamic URL/button parameter mapping and named template variables.

### Inbox and operator workflow
- Saved, editable quick-reply libraries.
- Contact tags and consent details in the conversation header.
- Conversation assignment, labels, internal notes and advanced inbox filters.
- Read-receipt/window-expiry timer polish.

### Operations and scale
- Worker heartbeat and last-webhook-received health indicators. These require a durable heartbeat/status design and should not be inferred from Meta connectivity.
- Campaign list pagination beyond the latest 250 campaigns.
- Inbox conversation pagination beyond the latest 200 conversations and message-history pagination beyond the latest 300 messages.
- Advanced rate controls, scheduling, A/B tests, automation journeys and saved segments.
- More comprehensive report exports and analytics.

## Implementation notes

- No schema changes were made in this release.
- Contact opt-out is a suppression action, not deletion. Contact edits cannot restore consent.
- Template sends and campaigns are real WhatsApp sends. Use only recipients with valid permission and templates approved by Meta.
- Campaign retry is deliberately conservative: recipients with a recorded WhatsApp message ID are never automatically resent.
- The 100-recipient confirmation is a UI and server-side safeguard, not a WhatsApp sending quota or a substitute for reviewing the actual audience.
