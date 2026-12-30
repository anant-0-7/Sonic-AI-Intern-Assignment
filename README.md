# AcmeCorp Accounts Receivable

## Setup

Install Git, Node.js 22.16 or later with npm, and Docker with Compose v2 or later. Start Docker before continuing.

Use a terminal on macOS or Linux, or PowerShell on Windows. If PowerShell blocks `npm`, use `npm.cmd` in its place.

### 1. Clone the repository and install dependencies

```sh
git clone https://github.com/anant-0-7/Sonic-AI-Intern-Assignment.git
cd Sonic-AI-Intern-Assignment
npm ci --prefix backend
npm ci --prefix frontend
```

### 2. Configure Gmail and Gemini

Create `.env` in the project root if it doesn't already exist. Run the command for your system.

**macOS or Linux**

```sh
cp -n .env.example .env
```

**Windows PowerShell**

```powershell
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
```

Open `.env` in a text editor, update these five existing entries and save the file. Leave the other settings unchanged. Use two dedicated Gmail accounts you control. The app sends real email.

| Variable | Value |
|---|---|
| `MAIL_MODE` | `live` |
| `ORG_EMAIL` | Gmail address that sends reminders and reads replies |
| `MAIL_PASSWORD` | [App password](https://myaccount.google.com/apppasswords) for that account, without spaces. Enable 2-Step Verification first. |
| `TEST_CUSTOMER_EMAIL` | Second Gmail address for replying as Kestrel Foods |
| `GEMINI_API_KEY` | API key from [Google AI Studio](https://aistudio.google.com/apikey) |

### 3. Start MongoDB and the backend

In the same terminal, run the following commands. The backend loads the supplied data on first startup.

```sh
docker compose up -d --wait
npm --prefix backend run dev
```

Keep this terminal open and copy the **temporary local operator password** it prints.

### 4. Start the frontend and sign in

Open a second terminal in the cloned `Sonic-AI-Intern-Assignment` folder.

```sh
npm --prefix frontend run dev
```

Open [http://127.0.0.1:5173](http://127.0.0.1:5173) and sign in with the password from step 3.

## API documentation

Base URL `http://127.0.0.1:4000/api`. All paths below are relative to this URL.

- Send `X-Acme-Action: 1` on every `POST`, `PATCH` and `DELETE`, including login. Use JSON except for CSV uploads.
- Sign in with `POST /session` and keep the `acme_sid` cookie for subsequent requests. Sessions last eight hours. Only login and the health check are public.
- API amounts use integer minor units (₹59,000 = `5900000`). CSV amounts use major units. Dates use `YYYY-MM-DD` in the Asia/Kolkata time zone.

| Endpoint | Request and result |
|---|---|
| `GET /health` | Checks MongoDB and returns `{"status":"ok"}`. |
| `POST /session` | Send `{"password":"<operator password>"}`. Sets the session cookie and returns 204. |
| `DELETE /session` | Ends the session and returns 204. |
| `GET /organization` | Returns organization details, policies, bank details and integration status. |
| `GET /customers` | Lists customers with outstanding and overdue totals. |
| `GET /customers/:id` | Returns a customer and their invoices. |
| `PATCH /customers/:id/email` | Updates the address with `{"email":"<test address>","consent":true}`. Set consent only with the recipient’s permission. |
| `GET /invoices` | Lists invoices. Filter by `customer_id`, `currency`, `status` or `overdue` (`true` or `false`). |
| `GET /invoices/:number` | Returns the invoice, its version and payment history. |
| `POST /invoices/:number/reminders` | Sends a reminder for an overdue invoice. Limited to one attempt per invoice every 24 hours. |
| `POST /collections/run` | Processes overdue invoices and returns the result for each. |
| `POST /inbox/check` | Checks for new replies and returns the processed count. The first check skips existing mail. |
| `GET /conversations` | Lists threads. Filter by `customer_id` or `state` (`active`, `review`, `ignored`). |
| `GET /conversations/:id` | Returns the thread, messages and any draft. |
| `POST /conversations/:id/reply` | Sends a reviewed reply with `{"last_id":"<latest message ID>","body":"Here is your balance. {{balance}}"}`. Use `{{payment}}` for bank details. |
| `POST /statements` | Upload a [CSV](data/bank_statement_sample.csv) as multipart field `file` (up to 1 MiB and 1,000 rows). Returns the same rows as the statement detail endpoint. |
| `GET /statements` | Lists uploaded statements. |
| `GET /statements/:id/rows` | Returns rows, current suggestions and approved payments. A credit can include `payment_emails` when a known customer reports payment using its unique bank reference. Each email includes the sender, subject, body, time, thread ID and invoice numbers. |
| `POST /receipts/:id/approve` | Applies the allocations below and returns the payment and updated invoices. |
| `POST /receipts/:id/reject` | Rejects a pending receipt without changing balances. |
| `POST /demo/reset` | Send `{"confirm":true}` to restore the initial data and clear edits, conversations, statements and payments. Returns 204. |

### Payment approval

```json
{
  "allocations": [
    { "invoice_number": "INV-1004", "amount": 5900000, "version": 1 }
  ]
}
```

Use the current invoice version. For a split payment, allocations must belong to one customer and total the receipt amount. For a short payment, add `"decision":"leave_open"` or `"decision":"tds"` to the allocation. TDS applies to eligible Indian invoices when the shortfall is 10% of the subtotal. Flagged duplicates require `"confirm_duplicate":true` at the top level.
