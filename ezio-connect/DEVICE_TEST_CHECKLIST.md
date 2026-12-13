# Samsung Galaxy S25 release acceptance

Use the exact signed release APK from the restricted release folder. Keep Play Protect and the phone's security settings enabled. Use a disposable staging account and existing synthetic test fixtures. The 1.3.3 release APK is configured for the production backend, so this checklist requires an explicitly approved staging build or a dedicated staging build configuration before testing capture or syncing. The production restriction also applies to an existing production pairing.

| Check | Procedure | Pass evidence |
|---|---|---|
| Play Protect | Verify the APK checksum and public signing certificate, then open the package through the phone's normal installer. If Play Protect blocks the package, stop and record the warning and version. | Installer accepts the APK with Play Protect enabled. |
| In-place upgrade | Record the installed native app version, package, pairing status and queue counters. Upgrade with the approved APK without uninstalling or clearing storage. | Version increases and the app opens normally. The Finance HQ PWA is a separate app. |
| Existing pairing | Start with an unexpired synthetic staging device credential. Check the same device entry and use **Sync and refresh** after the upgrade. | The original credential works and the entity remains visible on the staging dashboard. No duplicate pairing is created. |
| Pending queue | On the old build, leave two synthetic categorized payments offline. Upgrade while staying offline. | Both items remain pending and retain their categories and stable IDs. |
| Notification access | Verify the phone's notification-access setting remains on. Generate a verified-format synthetic fixture where an authorized test setup supports it. | Only a supported source is accepted. Unrelated alerts and OTPs are ignored. |
| Duplicates | Deliver the same fixture event twice with the same fingerprint. | One local item and one server payment. |
| Offline and retry | Load transiently failing items in isolation, then restore connectivity. Include a separate valid item behind a failing one. | Later eligible items progress. Retried items sync once. Pending and failed counters match the queue. |
| Device reboot | Keep a staging payment queued, restart and unlock the phone, then restore network access. | The app retains the item, resumes sync, and reports a successful upload. |

Record Android version, build SHA-256, timestamps and outcome per row. Keep screenshots private and exclude payment details, device codes, and credentials. A Play Protect block requires a legitimate distribution resolution or Google's official appeal. [Google Play Protect appeal](https://support.google.com/googleplay/android-developer/contact/protectappeals)
