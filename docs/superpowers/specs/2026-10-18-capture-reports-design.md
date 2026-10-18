# Report incorrect question and mark-scheme captures

Students can report a bad capture without signing in. Reports reach a private inbox in the existing owner area, where the owner can open the affected question and mark scheme and mark the report as resolved.

## Student flow

A small flag button labelled “Report a problem” appears in each question card footer and the mark-scheme panel. It opens an accessible dialog with a required choice: “Question image”, “Mark scheme”, or “Both”. The entry point selects the relevant choice. An optional note, limited to 1,000 characters, lets the student explain missing pages, clipping, or a mismatched question. The question ID is visible and attached automatically.

Submitting disables the submit button while the request runs. The dialog confirms receipt only after the server saves the report. Network, rate-limit and storage failures retain the student's choices and note, explain the failure and allow retrying. No student account, email address or screenshot upload is required. Reports and notes are private. Existing answers and practice-set state are untouched.

Classic question and answer pages provide report links into the corresponding app topic, opening the same dialog for that question and report type. Practice and results screens that use the existing question card receive the same reporting control.

## Server and owner flow

A public POST endpoint accepts a question ID, report type and optional note. It validates the ID against published topic content and derives the subject, topic and source links from trusted repository data. It enforces a small JSON-body limit, checks same-origin submissions and applies shared per-address and global rate limits before storing anything. IP addresses are used for abuse limits, not included in report records or the inbox.

Reuse the existing Redis REST configuration and owner authentication. Production never falls back to ephemeral storage or falsely acknowledges receipt. Local runs use the existing development-store pattern. The report store supports atomic insertion, paginated newest-first retrieval and resolving a report without overwriting concurrent submissions. Tests cover both local-store behaviour and Redis command behaviour.

The authenticated owner area gains a “Reports” link and page. Each report shows its date, question ID, selected problem type and optional note, with links to the app question and official PDFs. The owner can mark it resolved. The page has loading, empty, failed-load and failed-resolution states. Retrieval and resolution require the existing owner session and same-origin protection for mutations; reports are never returned by the public endpoint.

## Scope and verification

Use the existing Radix dialog, Lucide flag icon, theme tokens, HTTP helpers, rate-limit helpers and owner API patterns. Add no dependencies or external messaging service. Use British English throughout.

Verify validation, unknown IDs, oversized and invalid JSON, cross-origin requests, shared rate limits, unavailable storage, concurrent submissions, authenticated inbox access and resolution. Browser checks cover question and mark-scheme entry points, keyboard focus, mobile layout, successful submission, recoverable failure, classic links and owner review. Run the production build and existing owner tests before completion.

Alternatives considered: GitHub issue links require a GitHub account and expose notes publicly; browser-only flags do not reach the owner. The private inbox is recommended because it fits the site's existing authenticated owner area and shared store.
