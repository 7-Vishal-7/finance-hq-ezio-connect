# Finance HQ 1.1.0 and Ezio Connect 1.3.3 release runbook

## Preview

Deploy the web app with Vercel Preview and exercise it using a disposable backend or the browser test simulator. Keep production credentials and private financial files outside the deployment. The Git repository contains only synthetic fixtures.

Run the suite from `finance-hq` with a production preview running:

```sh
npm ci
npm run build
npm run preview -- --port 3000
```

In a second terminal run `npm test`. The PGlite suite applies migration 007 in the same order as the earlier Supabase migrations and validates the old device credential path. For device checks and the signed APK build, see [Ezio Connect](ezio-connect/README.md).

## Controlled production rollout

1. Save a private raw copy of the live campaign before any production change. Preserve source observation time, revision and payload outside Git. Verify a download with access limited to the owner. Optionally keep the backend’s managed backup if available. Compare the current revision again immediately before importing any staged financial corrections.
2. In an independent Supabase project, apply the first six migrations and [007](finance-hq/migrations/007_campaign_integrity.sql). Run authenticated and revoked-session smoke checks, including old and new Android pairing, stale writes and failed recovery. Use synthetic data only. PGlite and mocked browser tests complement this check.
3. Stage the new web asset and verify its hosted configuration. The upgraded client can write against the pre-007 endpoint only when PostgREST reports the new RPC is absent. Promote the compatible website before applying migration 007. Older cached pages cannot write after 007 and must be refreshed; never ask an owner to discard dirty edits.
4. Apply migration 007. Test the live schema/RLS inventory and check the new RPC. It revokes direct browser table writes and requires the authenticated, revision-checked save RPC. Existing recovery and payment RPCs retain their interfaces. The migration does not rewrite existing campaign payloads.
5. If applying historical corrections, compare the live revision and check for entries already present under either their stable IDs or equivalent account/date/amount/category. Extract `campaign_payload` from the private audit envelope and validate it. Use owner-authenticated recovery-protected replacement at the observed revision only. Keep the two confirmed historical items marked as already reflected. Never derive new wallet balances by subtracting them again. If new or ambiguous data appeared, reconcile the diff first. Keep an unrestricted copy of the original raw payload outside the browser import path.
6. Verify account and device behavior after the release. A successful empty inbox read is a connection test only. Treat a Play Protect installation block as a distribution issue and do not disable protections.

## Rollback

- If database smoke checks fail, first run [007 rollback](finance-hq/migrations/007_campaign_integrity_rollback.sql), which restores the earlier direct authenticated write permissions and payment/recovery wrappers. It keeps existing data and the new audit table and timestamp column. Do not apply 007 again verbatim after this rollback; create a forward migration that reuses those objects.
- Only roll the website back to the previous Vercel production deployment after the database no longer requires the new RPC. The older website drops the new loan fields on normalization. If older code must come back, keep authenticated writes paused until the loan-field compatibility fix is available or until the raw backup and fresh rollback snapshots have been reviewed.
- Data rollback is separate. Share a fresh private pre-rollback snapshot, confirm the destination revision and compare against later legitimate edits. Restore through the compatible, authenticated recovery flow. Never replace a newer live campaign blindly. Payment rows reopened by a prior 007 operation need review and are not bulk marked verified by the rollback.
- Android 1.3.3 uses queue schema v2. An in-place downgrade is unsupported; an uninstall could erase local pending payments. Prefer a forward fix signed with the same certificate.

## Security and limits

- Supabase Auth remains email/password with active-session checks. Review the **Leaked Password Protection Disabled** advisor under Authentication password security. Enable it when the project’s plan supports it. If unavailable, keep strong unique passwords, reduce unused signup access and consider MFA as a separate task.
- Review exposed SECURITY DEFINER RPC grants after changes. Device payment requires the same scoped credential and expiry checks. Current pair/capture endpoints do not implement a per-device or per-IP abuse limiter; review platform limits before opening enrollment broadly. Drafts are owner-filtered in the browser, but browser-local storage is not a separate encrypted vault and should be used on a trusted device.
- Removing a linked verified personal payment from the campaign reopens it for review and increments the audit count. This includes reset and restore. Verified reimbursables remain separate. If a surviving linked ledger row differs, correct or remove it before verifying again.
- KEEP Play Protect enabled. Its [official appeal](https://support.google.com/googleplay/android-developer/contact/protectappeals) applies to an incorrectly blocked APK. It asks for the checksum of the exact reviewed artifact. Google’s [free Limited Distribution program](https://developer.android.com/developer-verification/guides/limited-distribution) addresses developer/package verification and does not document any Play Protect override.
- Android API 33+ support, signed artifact inspection and local tests do not establish successful Galaxy S25 installation or screen-off and reboot delivery. Test the physical device only after distribution approval.
