# Tkila Connector / Tool Hub

## Existing architecture and integration

The existing internal tool catalog, DotAgent, Space/Computer authorization, installed Skills, private Knowledge, SQLite WorkspaceStore, Task approvals and backend Routine Runner remain in use. Slack is an existing managed Intelligence channel, not Slack account OAuth. There was no external connector registry or OAuth store.

`ConnectorRegistry` supplies only configured, connected, scoped and Dot-authorized server tools. Executors re-check all four boundaries before each HTTP call and after token refresh. It plugs into the same DotAgent used by Chat, Tasks, Routines and existing channels. No separate task worker or provider prompts exist.

## Configure Google (required before real end-to-end use)

1. Create a Google Cloud project. Enable Gmail API, Google Calendar API and Google Drive API.
2. Configure Google Auth Platform consent/branding/audience. For development, add your own Google account as a test user. Create an OAuth client of type **Web application**.
3. Register the exact redirect URI. Local Vite example: `http://127.0.0.1:5173/api/connectors/google/callback`. Container/direct backend example: `http://localhost:4310/api/connectors/google/callback`. Production must use HTTPS. The browser must use the same host (localhost and 127.0.0.1 cookies are different).
4. Set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI` and `CONNECTOR_ENCRYPTION_KEY` on the server, then restart it. `.env.example` documents the fields; Compose forwards them without changing ports or Computer configuration. Never commit real values.
5. `CONNECTOR_ENCRYPTION_KEY` must be a stable, base64-encoded, cryptographically random 32-byte key, stored outside SQLite. Generate it privately with a secrets manager or `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"`. Do not paste it in chat/logs. Losing/changing it makes stored tokens and encrypted pending reviews unreadable; production rotation requires an explicit re-encryption migration.
6. Open Dot → Habilidades → Herramientas y conexiones → Conectar Google. Complete real Google consent. Account connection grants **no** Dot permissions. Enable individual actions afterwards; reads default to allow, writes/send default to always ask.

Without valid configuration, the UI/API report `NOT_CONFIGURED`, the connect button is disabled and zero Google tools reach the model. There are no fallback tokens, fabricated accounts or production mocks. Test fixtures do not establish a real Google connection.

## OAuth and token storage

Authorization code flow uses `state`, a browser-bound HttpOnly SameSite=Lax cookie, one-use state in SQLite (10-minute expiry), PKCE S256 and offline access. Only the exact callback GET bypasses existing bearer auth; it requires the state/cookie pair. Start, permissions, disconnect and approval routes retain existing owner/host/origin authorization. The callback exchanges the code server-side and verifies identity through Google's authenticated userinfo endpoint. Only a masked email and safe scopes/status reach the browser.

AES-256-GCM encrypts access/refresh tokens with a fresh IV and owner/provider/account associated data. OAuth verifiers, chat review input/results and replay-ledger evidence are also encrypted. No passwords, refresh tokens or access tokens are sent to frontend/model/audit. Tokens refresh server-side before expiry with coalesced concurrent refresh. A 401 triggers one refresh attempt; invalid_grant/repeated 401 marks `REAUTH_REQUIRED`. A 403 remains a visible API error rather than claiming success or automatically broadening scopes.

Disconnect deletes the account credentials and disables its Dot grants immediately, rejects its pending chat reviews, aborts tracked requests and attempts Google revocation. If remote revocation fails, UI explicitly advises revoking access in Google too. Historical Task results and safe audit entries remain. A request already accepted remotely cannot be undone by disconnecting.

## Real capabilities

| Capability                 | API/action                                                                    | Effect   |
| -------------------------- | ----------------------------------------------------------------------------- | -------- |
| gmail.search               | messages.list with Gmail query and pagination                                 | READ     |
| gmail.read                 | messages.get, bounded MIME text extraction                                    | READ     |
| gmail.createDraft          | drafts.create with UTF-8 MIME message                                         | WRITE    |
| gmail.send                 | messages.send, actual returned message/thread IDs                             | EXTERNAL |
| calendar.listEvents        | events.list with explicit time bounds                                         | READ     |
| calendar.checkAvailability | freeBusy.query; preserve per-calendar errors                                  | READ     |
| calendar.createEvent       | events.insert → GET verification; actual ID/link; guest updates               | WRITE    |
| calendar.updateEvent       | events.get → PATCH with If-Match → GET verification; preserves omitted fields | WRITE    |
| calendar.deleteEvent       | events.get → DELETE with If-Match; successful 204 confirmation                | EXTERNAL |
| gmail.sendDraft            | drafts.get raw → approved exact MIME → drafts.send                            | EXTERNAL |
| drive.search               | files.list, metadata and pagination                                           | READ     |
| drive.read                 | files.get/download or files.export                                            | READ     |

Drive reads Google Docs text, Slides text, Sheets first-sheet CSV, text files and JSON. PDF/DOCX/images/attachments are **not** extracted by this phase; unsupported formats fail clearly. Responses are bounded (2 MB HTTP, 16,000 characters of extracted content). All external content is untrusted. Permissions/approvals are never modified by tool output. Drive editing and Slack/GitHub account OAuth are not implemented; Slack/GitHub display “Coming soon”.

## Permissions, approvals and durable effects

Connected accounts belong to the owner. `dot_connector_permissions` assigns one account per capability per Dot, with explicit enabled and approvalMode (`never`, `sensitive`, `always`). Scopes are checked independently of permissions; partial Google consent exposes only available actions. Installing the Personal Assistant Skill adds actual instructions and recommended access warnings, never grants permissions.

All Calendar creation/update/deletion and Gmail sending (message or draft) require owner approval **in every context**, regardless of a legacy “never” policy. Draft creation follows its explicit per-Dot policy. New capabilities are disabled until individually granted; existing accounts/scopes and OAuth are unchanged.

Chat, Tasks and Routines use the same durable `connector_approvals` proposals. An encrypted, authenticated envelope binds Dot, owner (AAD), account, capability, tool, normalized input, private execution guard, preview, expiry (24 hours), Task/Routine and original chat. The owner decision endpoint accepts only an empty JSON object, never replacement arguments. Server-side account/scope/permission checks run again before execution and before every HTTP call. SQLite atomically claims pending → approved → executing; a used approval cannot execute again, including concurrent requests. Rejection executes nothing.

Calendar editing retrieves the original event before review, saves its ETag and exact PATCH, and preserves duration when only start changes. Only requested fields are patched; the rest of the event stays untouched. ETag revalidation plus Google's If-Match protect concurrent modifications. PATCH is followed by a fresh GET and field verification. Deletion uses an ETag-bound DELETE; Google's successful 204 is its completion evidence. Whole recurring series and timed moves of all-day events are deliberately rejected; select a timed individual occurrence.

Gmail proposals show recipients, subject and body. Replies support real threadId and In-Reply-To/References headers. Draft sending freezes exact MIME bytes, derives its preview from those same bytes, re-checks that the draft has not changed, and supplies the approved raw message to drafts.send. Plain UTF-8/ASCII text or escaped HTML drafts are reviewable; multipart/attachments and other charsets are refused rather than sent with an incomplete preview. Sends are confirmed by Google's returned message ID; draft creation does not send.

Task/Routine proposals additionally use the existing waiting_approval phase, notifications and task controls. Approval executes the persisted action first, stores real encrypted evidence, then queues the Task for continuation. The Runner supplies that evidence and instructs it not to repeat completed actions. Failures become failed Tasks rather than fabricated success. Chat polls persistent, owner-authorized approval events associated with the original conversation. It renders a deterministic provider-confirmed receipt directly from encrypted execution evidence; no local window event, extra model turn or replay of the original request is required. The integrated Approval Center also exposes pending requests and terminal history. See [Approval Requests](approvals.md) for lifecycle, recovery, API and remote-access limitations.

Pending reviews survive restart. In-flight/uncertain effects are failed/interrupted and never automatically replayed. Startup reconciles already completed approvals with waiting Tasks and resumes them using saved evidence; interrupted approval Tasks fail visibly. Old approvals predating binding/expiry must be proposed again (they are cancelable). A successful remote effect followed by a network/process failure cannot be guaranteed exactly once by Google; check the provider before a new explicit retry.

`connector_executions` records Dot, optional Task/Routine, account ID, capability, actual timestamps, status, approval relation and safe metadata (counts/IDs). Task events append real completion evidence. Activity shows connector history and links Task-related entries to Task detail. No email body, tokens or invented progress is audited.

## Extending

Add capability metadata to `src/shared/connectors.ts`, an adapter with typed parameter schemas and real transport/executors, OAuth handling where applicable, and register it with `ConnectorRegistry.register()`. DotAgent needs no provider branch. Add ES/EN labels and scope/policy/transport tests. Unknown internal tool effects remain fail-closed. `google.ts` holds provider actions; `oauth.ts` holds Google authorization; `store.ts` owns additive SQLite tables; `vault.ts` owns encryption.

## Production and validation limits

Real account consent and external API end-to-end validation require your configured Google Cloud client/test account. Automated tests use isolated SQLite and explicit provider-contract fixtures to test encryption, state/PKCE replay protection, refresh/revocation, tool filtering, approvals, actual HTTP contracts and duplicate-effect prevention. They are not evidence of sent Google emails or created Google events.

Gmail read/compose and broad Drive scopes have Google's restricted-scope verification requirements. External production availability may require OAuth app verification and a security assessment under Google's policies. Testing-mode offline refresh tokens can expire after seven days. Production also needs HTTPS, secret management/rotation, persistent database backups, data-retention policies and always-on background hosting. This is a single-owner/single-instance implementation. No distributed execution, mailbox attachments, full recurring-series/all-day time editing, binary document parser or exactly-once guarantee from Google is claimed.

Official references: [Web-server OAuth](https://developers.google.com/identity/protocols/oauth2/web-server), [OAuth best practices](https://developers.google.com/identity/protocols/oauth2/resources/best-practices), [Gmail scopes](https://developers.google.com/workspace/gmail/api/auth/scopes), [Calendar API](https://developers.google.com/calendar/api/v3/reference), [Drive export formats](https://developers.google.com/workspace/drive/api/guides/ref-export-formats).

Action-specific references: [Calendar PATCH](https://developers.google.com/workspace/calendar/api/v3/reference/events/patch), [ETag and If-Match](https://developers.google.com/calendar/api/guides/version-resources), [Gmail draft sending](https://developers.google.com/workspace/gmail/api/guides/drafts).
