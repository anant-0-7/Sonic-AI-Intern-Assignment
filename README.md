# AcmeCorp accounts receivable

React and TypeScript workspace with a separate Express 5 API and MongoDB. It manages invoices, customer email, overdue reminders, inbound mail review and bank reconciliation. The provided fixtures are in [data](data/).

## Start locally without credentials

Use Node.js 22.16+ or 24+ with npm. Run these commands from the project root containing this README. In Windows PowerShell, use `npm.cmd` if scripts are disabled.

```sh
npm ci --prefix backend
npm ci --prefix frontend
npm --prefix frontend run demo
```

Open [the accounts workspace](http://127.0.0.1:5173) and sign in with the temporary operator password printed in the terminal, or the operator password you configured locally. No email credentials are needed. Stop both processes with Ctrl+C. For the API alone, run `npm --prefix backend run dev:local`.

This mode starts an isolated, temporary MongoDB replica set on loopback, loads the fixtures and forces mail to preview. The first run downloads a MongoDB binary into the ignored `backend/.local/mongodb` directory. On Windows the initial download is approximately 756 MB. Subsequent runs reuse that binary. Stopping the process discards this database. No Docker, Atlas, mailbox or model key is needed for this mode.

The API listens on [127.0.0.1:4000](http://127.0.0.1:4000/api/health). It prints a temporary operator password at startup unless you set `OPERATOR_PASSWORD` in the project root `.env`. Use at least 12 characters for a configured password. Keep the terminal and secrets out of recordings.

### Walk through the UI

1. Start on **Overview**. Change currencies to compare the corresponding invoices. The app displays totals for a single currency at a time.
2. Open **Customers**, select Kestrel Foods and edit its email. Give consent only for an inbox whose owner agreed to the test. Editing an address clears the checkbox.
3. In **Invoices**, open INV-1004. If it is overdue, preview its reminder, then open the conversation in **Collections**. In live mode the inbox is polled automatically. Use **Check inbox now** for an immediate check, and **Needs attention** to review replies.
4. In **Reconciliation**, upload [the sample statement](data/bank_statement_sample.csv). Review the Kestrel receipt and approve the suggested allocation. The balance of INV-1004 becomes zero. Try a partial Orbis payment, Quillon TDS closure and the three Saffron Peak invoices.
5. Use **Organization → Reset demo data** to restore the fixtures when finished. Review the confirmation carefully, since it clears the demo history.

### Try the API in a second PowerShell terminal

```powershell
$api = 'http://127.0.0.1:4000/api'
$headers = @{ 'X-Acme-Action' = '1' }
$credentials = Get-Credential -UserName 'operator' -Message 'Enter the API operator password'
$body = @{ password = $credentials.GetNetworkCredential().Password } | ConvertTo-Json
Invoke-RestMethod -Method Post -Uri "$api/session" -ContentType 'application/json' -Headers $headers -Body $body -SessionVariable account
Invoke-RestMethod -Uri "$api/invoices?overdue=true" -WebSession $account
Invoke-RestMethod -Uri "$api/customers/C002" -WebSession $account
```

For a preview of an overdue reminder, use the following command while mail is in preview mode. The supplied INV-1004 becomes overdue after 19 September 2026.

```powershell
Invoke-RestMethod -Method Post -Uri "$api/invoices/INV-1004/reminders" -Headers $headers -WebSession $account
```

In PowerShell 7+, try the sample statement and inspect the first suggestion. No payment is applied by uploading a file.

```powershell
$upload = @{ file = Get-Item -LiteralPath './data/bank_statement_sample.csv' }
$statement = Invoke-RestMethod -Method Post -Uri "$api/statements" -Form $upload -Headers $headers -WebSession $account
$statement.rows | Select-Object narration, credit, state, suggestion
$receipt = $statement.rows[0]
$receipt.suggestion | ConvertTo-Json -Depth 5
```

To approve the first exact match in the local demo, then verify that INV-1004 has a zero balance, run this after reviewing the suggestion.

```powershell
$approval = @{ allocations = $receipt.suggestion.allocations } | ConvertTo-Json -Depth 5
Invoke-RestMethod -Method Post -Uri "$api/receipts/$($receipt._id)/approve" -Headers $headers -ContentType 'application/json' -Body $approval -WebSession $account
Invoke-RestMethod -Uri "$api/invoices/INV-1004" -WebSession $account
```

## Persistent development and live testing

Start from a fresh clone with the two dependency installs above (`npm ci --prefix backend` and `npm ci --prefix frontend`). You can go straight to Docker without downloading the demo database binary.

1. Copy [.env.example](.env.example) to `.env` **at the repository root** if it does not already exist. Keep it private. Use only dedicated test mailboxes, fictional content and consenting recipients.
2. Start Docker Desktop with Linux containers and run `docker compose up -d --wait`. The Compose health check initializes the single-node replica set. MongoDB listens locally on port 27018. Alternatively set `MONGODB_URI` to a dedicated MongoDB replica set or Atlas cluster. The app uses the database `sonic_acme_demo` and automatically seeds an empty instance. Never point it at a shared production database.
3. Stop the disposable demo. Start with `MAIL_MODE=preview` and run `npm --prefix backend run dev`. In another terminal run `npm --prefix frontend run dev` and open [the workspace](http://127.0.0.1:5173). The frontend proxies `/api` to port 4000 by default. The persistent database keeps changes after restart. `npm --prefix backend run seed` initializes a fresh database and preserves an existing seed. The reset endpoint restores the original files plus the current test inbox overrides.
4. To use compiled code run `npm --prefix backend run build` followed by `npm --prefix backend start`. Run only one backend process per mailbox/database. Stop it using Ctrl+C. Use `docker compose down` to stop the Compose stack while keeping its volume.

### Running a second copy

Defaults are fine on a free machine. If another instance is running, choose unused ports. For example, in PowerShell set `$env:API_PORT='4400'` and `$env:WEB_PORT='5573'` before `npm --prefix frontend run demo`. Open [the second workspace](http://127.0.0.1:5573) and use port 4400 for direct API checks.

For a separate persistent test, use a different Compose project name (for example `docker compose -p acmecheck up -d --wait`, then `docker compose -p acmecheck down` to stop it). In that copy's root `.env` set `MONGO_PORT=27028`, replace 27018 with 27028 in `MONGODB_URI`, set `PORT=4400` and `WEB_ORIGIN=http://127.0.0.1:5573`. Run the backend as above. In the frontend terminal set `$env:API_PORT='4400'` and run `npm --prefix frontend run dev -- --port 5573`. Use preview mode for the second copy.

### External accounts

| Setting | What to supply |
|---|---|
| `ORG_EMAIL` | A **new organization test inbox**. This mailbox sends reminders and receives replies. |
| `MAIL_PASSWORD` | The organization mailbox's provider-issued app password. For a personal Gmail test account enable [2-Step Verification and app passwords](https://support.google.com/accounts/answer/185833?hl=en) if available. Do not use your normal account password. |
| `TEST_CUSTOMER_EMAIL` | A **second new test inbox** that you control and consent to use. The seed assigns it to Kestrel Foods, C002. Reply manually from this account. Its password is never required. |
| `SMTP_HOST`, `SMTP_PORT`, `IMAP_HOST`, `IMAP_PORT` | Defaults target Gmail with SMTP over TLS on 465 and IMAP over TLS on 993. For another compatible provider replace the settings. Set `MAIL_USERNAME` only if the login differs from `ORG_EMAIL`. |
| `GEMINI_API_KEY` | A key created in [Google AI Studio](https://aistudio.google.com/apikey). Confirm [free-tier availability](https://aistudio.google.com/docs/pricing) for your account and chosen model. Override `GEMINI_MODEL` if needed. Use fictional email content since a scoped prompt goes to this external service. |

Fill in the existing entries in `.env` once. A second blank assignment can override a populated value. Remove grouping spaces from a Gmail app password.

Run these checks from the repository root. Both work in preview mode and send no email.

| Command | What it checks |
|---|---|
| `npm --prefix backend run verify:live` | Authenticates with SMTP, opens the organization Inbox read-only, then calls Gemini once with a fictional balance question. |
| `npm --prefix backend run verify:workflow` | Uses four live Gemini calls, simulated incoming messages and disposable MongoDB. Checks the balance and bank details, an unverified payment claim, the changed balance after a sample bank approval, and a Gemini draft held for human review on an extension request. No mailbox connection or persistent database is used. |

**Switching to live mail**. Set `MAIL_MODE=live` and restart with `npm --prefix backend run dev`. Use a well-defined test database. If it already existed, use the confirmed reset on disposable data or update the customer's address with consent via the API. Address changes made through the API default to no sending permission. The first inbox check establishes a baseline and skips existing mail. Run `POST /api/inbox/check` successfully before the first test exchange. Subsequent messages are checked every 60 seconds and on demand. Keep `REMINDER_INTERVAL_HOURS=0` for manual reminders only. Live mode can automatically reply to new messages.

Try one reminder to C002, then reply asking for the balance and payment details. Check for INV-1004 and INV-1005 totalling INR 1,18,000. A payment claim should leave both open. Upload the sample statement, approve the first payment and ask again. Only INV-1005 should remain. An extension request should enter the review queue. See [the original data guide](data/data-explanation.md) for the source fields.

If a reply is missing, check Spam in the organization mailbox. The app reads only Inbox. Verify the sender and thread before moving a test reply to Inbox and choosing **Check inbox now**. Check Sent and the customer’s Spam folder before trying another send.

## HTTP contract

The following paths are relative to `/api`. Use JSON except for the CSV upload. Start a session and keep the returned HttpOnly, SameSite=Strict cookie for up to eight hours. Set `X-Acme-Action: 1` on **every** write, including login. The frontend should proxy `/api` to the local backend or use the same hostname for both apps with credentials included. Configure the exact allowed `WEB_ORIGIN`. The local setup is intended for loopback access only.

All monetary values in database records, API responses and approval payloads are **integer minor units**. CSV and seed files use major units. INR 59,000 is 5900000 in the API. Calendar dates use YYYY-MM-DD. The business day is calculated in Asia/Kolkata.

| Method and route | Input and result |
|---|---|
| GET /health | Public database ping. Returns `{"status":"ok"}`. |
| POST /session, DELETE /session | Login with `{"password":"…"}` or log out. Returns 204. |
| GET /organization | Billing policies, bank details, business date and integration configuration flags. |
| GET /customers, GET /customers/:id | Totals per customer or customer details with invoices. |
| PATCH /customers/:id/email | `{"email":"your-test-inbox@example.org","consent":false}`. Use a real, agreed test address and explicit true to allow live mail. |
| GET /invoices | Optional filters `status`, `currency`, `customer_id` and `overdue=true` or `false`. Returns invoices with derived `is_overdue`. |
| GET /invoices/:number | One invoice, version and payment history. |
| POST /invoices/:number/reminders, POST /collections/run | Send or preview one reminder or process all overdue invoices with a 24-hour cooldown. |
| POST /inbox/check | Check new messages now, live only. Returns the processed count. |
| GET /conversations, GET /conversations/:id | Filter by `state=review`, `active`, `ignored` or `customer_id`. Detail includes all messages. |
| POST /conversations/:id/reply | `{"last_id":"<current-message-id>","body":"We will review this. {{balance}}"}`. Only current review threads with identified recipients. Use verified blocks for numeric details. |
| POST /statements | Multipart form field `file` with the sample CSV headers, up to 1 MiB and 1,000 rows. Returns the statement with ranked suggestions or reasons for abstention. |
| GET /statements, GET /statements/:id/rows | Import history and current suggestions for pending rows. |
| POST /receipts/:id/reject | Reject an unapplied credit. No balance change. |
| POST /receipts/:id/approve | Provide the reviewed allocation array. Returns the payment and changed invoices. |
| POST /demo/reset | `{"confirm":true}` clears demo conversations, imports, payments and edits and restores the fixtures. Does not delete anything from the external mailbox. |

An approval can use a suggested allocation or another eligible invoice selected manually. Use the current invoice version. For a short payment add `"decision":"leave_open"` or `"decision":"tds"` to the allocation. TDS requires an eligible Indian invoice and a shortfall equal to 10% of its subtotal. The example below closes Quillon's invoice with INR 3,24,000 cash and INR 30,000 withheld.

```json
{
  "allocations": [
    { "invoice_number": "INV-1007", "amount": 32400000, "version": 1, "decision": "tds" }
  ]
}
```

For split approvals send multiple allocations under the same customer. Their sum must equal the credit. Possible duplicate rows require explicit `"confirm_duplicate":true` on the top-level object. Repeat imports of the same rows reuse the existing records. A pending row is only applied once.

Expect 401 for missing login, 403 for a blocked origin or missing action header, 409 for stale versions, repeat decisions and cooldowns, 422 for validation, and 502 for mail failures. On ambiguous delivery check Sent mail before retrying. If the model is unavailable, messages stay in review.

## Architecture and verification

Express handlers validate input and call services. MongoDB repositories persist the data. Incoming email is scoped to the verified customer and existing thread before any model request. For routine questions Gemini selects ordered response sections. The server renders them with current invoice and organization data. Only payment approval changes balances, in one transaction.

For sensitive or uncertain requests from known senders, Gemini can write an editable acknowledgment. **Collections → Needs attention** identifies these drafts. Model-written prose always requires human approval. The server screens it for numbers, contact details, commitments and other customer names. If the model fails or the text fails screening, the editor offers a standard acknowledgment. Use the editor's verified blocks to insert current financial facts. Unverified senders and suspected disclosures are held separately. The model cannot authorize payments, extensions or sending.

The matcher uses invoice references, payer token overlap, character n-gram TF-IDF cosine similarity, timing, amount, currency and payment descriptions. A one-edit spelling variation needs corroborating name evidence. A shared brand followed by a different business name can lead to a false match, so a lone brand in conflicting text is insufficient. Scores are ranking points. Weak evidence, contradictory identities and close ties are left for review. The bounded combination search considers groups of up to four invoices from a candidate pool of at most 18. Bank statements never go to Gemini.

Run `npm --prefix backend run test -- matching --reporter=verbose --silent=false` to reproduce the [synthetic statement checks](backend/tests/matching.test.ts). The baseline selects a unique exact balance in the right currency issued by the transaction date. Each receipt is scored against the original open ledger before approvals. A split must identify the entire invoice set. Debits are excluded from the counts.

| Synthetic credits | Correct suggestions | Wrong suggestions | Missed matches | Correctly skipped |
|---|---:|---:|---:|---:|
| Challenge and validation, used for tuning (55) | 33 | 0 | 0 | 22 |
| Separate holdout (20) | 13 | 0 | 2 | 5 |

On the holdout the matcher identified 13 of 15 intended matches. A small foreign transfer shortfall had several plausible allocations and a brand written as two words lacked enough name evidence. Both went to manual review. These small fictional examples describe the test cases only. They cannot predict performance on a new bank's statement.

Run `npm --prefix backend run check` for formatting, TypeScript, Vitest/Supertest integration tests and compilation. Tests run a separate disposable MongoDB replica set, freeze the overdue date for deterministic fixtures and inject mail/model doubles. They make no external mail or model calls. The first run needs access to download MongoDB unless the binary is cached.

Run `npm --prefix frontend run check` to verify formatting, types and the production bundle. For browser tests, install Chromium once by running `npx playwright install chromium` from `frontend/`, or set `PLAYWRIGHT_CHROMIUM_EXECUTABLE` to an existing Chromium-compatible executable. From the project root run `npm --prefix frontend run test:e2e`. The suite uses an isolated database and its own preview-only backend on 4193 and Vite on 5193. It never connects to a mailbox or Gemini.

**Current limits.** The scheduler and write queue assume a single backend process. Delivery to the recipient’s Inbox depends on the mail provider. The matcher currently uses lexical similarity and explicit payment rules. Local neural embeddings and linking a payment claim to a bank reference are optional follow-ups.
