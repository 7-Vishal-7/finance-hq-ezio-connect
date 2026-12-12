# Finance HQ and Ezio Connect

[![Synthetic tests](https://github.com/7-Vishal-7/finance-hq-ezio-connect/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/7-Vishal-7/finance-hq-ezio-connect/actions/workflows/ci.yml)

Finance HQ is a personal finance dashboard and installable web app for the 24-month Germany Campaign. Ezio Connect is an Android companion that captures eligible Expatrio card-payment notifications and queues them for reconciliation.

| Project | Source | Setup |
| --- | --- | --- |
| Finance HQ | `finance-hq/` | [Web app setup and testing](finance-hq/README.md) |
| Ezio Connect | `ezio-connect/` | [Android setup and testing](ezio-connect/README.md) |

## Architecture

```mermaid
flowchart LR
 A[Eligible Android notification] --> B[Source verification and validation]
 B --> C[Local SQLite queue]
 C --> D[Supabase ingestion]
 D --> E[Pending reconciliation]
 E --> F[Ledger and dashboard]
```

### Engineering highlights

- Event-driven ingestion, strict payment parsing and deterministic fingerprints.
- Offline queueing and payment-scoped device credentials.
- Revision-based concurrency checks and recovery snapshots.
- Synthetic Java and SQL tests and browser test suites.

## Run the web app

Install Node.js 24 and run these commands from the repository root.

```sh
cd finance-hq
npm ci
npm run dev -- --port 3000
```

Open [localhost:3000](http://localhost:3000). The demo starts with an empty ledger. Use an independently configured Supabase project for sign-in and sync.

To reproduce the synthetic data pipeline without a cloud account, run `node --test tests/backup.test.js tests/database.test.js tests/ezio-database.test.js tests/sync.test.js` from `finance-hq/`. This runs real PostgreSQL-compatible migrations through PGlite and checks scoped capture, replay, reconciliation, recovery, and account isolation. The browser suite uses a built local preview and simulated cloud endpoints. See the [web test instructions](finance-hq/README.md) for Chromium setup and the [Android fixture instructions](ezio-connect/README.md) for the Java parser and SQLite queue.

The original applications are the foundation. The expanded automated tests, CI and release hardening are AI-assisted follow-on changes.

## Database setup

Apply these SQL files in order to a new Supabase project. Apply each migration once. Review the migration history before running SQL on an existing project.

1. [Campaign tables and row-level security](finance-hq/supabase.sql)
2. [Atomic campaign recovery](finance-hq/recovery.sql)
3. [Payment capture and reconciliation](ezio-connect/migration.sql)
4. [Active-session checks](ezio-connect/security-hardening.sql)
5. [Payment-scoped device credentials](ezio-connect/device-scope.sql)
6. [Device status and sync timestamps](ezio-connect/device-dashboard.sql)

For Vercel, set the project root to `finance-hq`. The app uses `npm run build` and publishes `dist`. Set the public Supabase URL and publishable client key for an automatically configured deployment.

## How payment capture works

1. A signed-in Finance HQ user creates a seven-day device code under **Settings & Backup → Ezio Connect**.
2. Ezio Connect stores the payment-scoped credential with Android Keystore protection. It checks the source package and signing certificate before parsing a matching Expatrio card-payment notification.
3. Categorized payments queue locally and sync to Supabase. Payments await reconciliation before eligible personal expenses enter the ledger. Reimbursements stay separate.
4. Finance HQ shows code generation, authenticated Android activity and recent successful sync. **Test connection** waits for a new sync from the paired app.

Keep financial exports, production credentials, device codes, signing keys and APK releases outside Git. See the [security notes](SECURITY.md) for permission and data handling details.
