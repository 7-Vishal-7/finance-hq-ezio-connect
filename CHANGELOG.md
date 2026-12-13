# Changelog

## Finance HQ 1.1.0 and Ezio Connect 1.3.3

### Finance HQ

- Preserve nullable India education-loan and family-repayment fields in campaign v1 across unrelated saves, imports, exports and recovery.
- Add a spendable-money summary, protected reserve totals, open liabilities and pending reimbursements. Settlement records a linked ledger entry without changing manually reconciled balances.
- Add account creation and renaming, unknown balances, account filters, transfers, refunds, reimbursements, balance adjustments, shared expenses, provenance and balance-treatment indicators. Existing v1 ledger entries still load.
- Preview CSV imports, skip matching rows, and preserve transaction IDs and account metadata in the extended export format. Legacy Finance HQ CSV files remain supported.
- Add confirmed EMI and family repayments, principal/interest accounting and an explicitly hypothetical amortization and extra-payment projection.
- Expose the authenticated Ezio reconciliation inbox and keep the original device pairing interface.
- Recover unsent drafts from browser-local storage and report cloud success after acknowledgment. Label unreviewed month totals as incomplete.
- Supply migration 007 for semantic validation, server revision checks, a write timestamp, bounded owner-scoped change history and consistent treatment of reviewed payments when their ledger entries are removed.

### Ezio Connect

- Keep the existing package and signer with version code 10303.
- Migrate the local queue in place to add attempt counts and retry times, distinguish temporary and permanent errors, and continue after item-specific failures.
- Report pending, uploaded and failed counts plus the last successful upload. Retain the queue across expiry or remote revocation and allow re-pairing.
- Re-request the Android system listener binding when permission is still granted. Continue to rely on Android scheduling and notification access.
- Keep the existing package/signature filter and verified outgoing notification format.

Direct Postbank/FinTS and new incoming/refund notification formats remain out of scope.

## Final integrity release candidate

- Preserve the active recovery plan when the previous dialog's close event arrives late.
- Confirm campaign replacements only when the server returns the requested revision. Validate ordinary save acknowledgments too.
- Add deterministic recovery tests, CI secret scanning and exclusions for generated private financial exports.
