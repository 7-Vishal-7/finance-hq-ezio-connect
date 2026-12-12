# FINANCE HQ — The Germany Campaign

A personal finance dashboard covering every day from **1 December 2026 through 30 November 2028**. The app includes a daily ledger and calendar, reserve and shopping controls, a Germany rent projection and India debt tracker, and a 24-month reconciliation dashboard.

## Run and test

Use Node.js 24 and npm.

```sh
npm ci
npm run build
npm run preview -- --port 3000
```

Run `npm test` in a second terminal. With the production preview running, the browser suite uses Chromium at `/usr/bin/chromium`. Override this with `CHROMIUM_PATH` when needed. The tests use synthetic fixtures, a simulated Supabase HTTP endpoint, and an embedded PostgreSQL instance for the real SQL policies. Run the browser suite against another locally hosted build with `FINANCE_TEST_URL`. The auth simulation expects a build where you can configure a Supabase URL manually.

## Connect a Supabase Free project

1. Apply the [database migrations](../README.md#database-setup) in the intended project’s SQL Editor. The base migration grants the authenticated role access to its own campaign row via row-level security.
2. In Authentication URL Configuration, set the Site URL to the production app. Add exact development or preview callback URLs only if needed. Confirmation and recovery links should be opened on the same browser that requested them.
3. For an automatically configured build, set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` from the project's public API settings, or copy `.env.example` to `.env.local` for local development. Alternatively, enter those same two values in **Settings & backup** on each device. Never use a secret or service-role key.
4. Sign in with email and password. If creating the owner account from the app, enable email signup and confirm the email first. For a personal site, disable new signups after setting up the owner account in Supabase if desired.
5. Sign in on the second device with the same account. Changes save automatically. An active second device checks for changes every 15 seconds and on focus. **Sync now** also checks immediately. A revision mismatch stops updates until you export any unsynced work and choose **Load cloud version**.

Signed-in campaign data is held in page memory and saved to Supabase. Sign-out clears the page. The app stores unsent drafts in browser-local storage under the signed-in account. On a trusted device, use Settings to recover a draft against the same cloud revision or export it if the cloud changed. Keep the tab open until it says **Synced with Supabase** whenever possible. The demo is for sample entries and resets on reload.

## Backups and Google Sheets

- **JSON** restores the whole campaign and accepts the starter's version 1 backup format. Restore is available once the account has loaded. It replaces that account's campaign after confirmation.
- **Transactions CSV** exports or appends ledger rows. Import previews skip matching entries by stable ID or legacy content; a matching legacy row can be ambiguous if two separate purchases have identical details. Daily check-ins, settings, and monthly reviews are included in JSON.
- **Daily CSV** exports 731 rows plus the header for independent Google Sheets tracking. The app has no Sheets write access.
- Keep private backups outside this source tree. Choose the file from **Settings & backup** after signing in. Backup files are parsed in the browser. The resulting campaign is sent only to that account's Supabase database.

## Vercel Hobby and PWA

Set the Vercel project root to `finance-hq`. Vercel uses `npm run build` and publishes `dist`. The build emits the manifest, app icons, and service worker. Deploy only the application source or the built site. Exclude database exports, backups, environment files, and test fixtures.

Install from the app button or browser menu on supported browsers. On iOS, use Safari's **Share → Add to Home Screen**. The service worker caches static application assets. Sign-in and cloud data loading require a connection.

## Financial model

Wallet balances are manual snapshots. Reserve amounts are allocations and are excluded from the wallet total. Pending family support remains separate from confirmed balances. The rent scenario uses six months of initial rent, eighteen months of later rent, constant allowance and other expenses, and four months of whey savings. It excludes prepaid December transport from the simulator adjustment. Editing a reconciled month's transactions or daily check-ins reopens that month.

### Recovery history

Apply `recovery.sql` after `supabase.sql` to enable private recovery history. The replacement RPC saves the full prior campaign and retains the ten newest recovery snapshots in the same transaction as the replacement. JSON imports replace the campaign, while transaction CSV imports append to the ledger. Older v1 JSON exports are supported, and their export date is shown as unavailable if the file did not include it.

See the [release runbook](../RELEASE.md) for backend validation, preview and rollback instructions.
