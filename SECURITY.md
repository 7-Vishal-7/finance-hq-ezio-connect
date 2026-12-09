# Security notes

## Report an issue

Please use GitHub's private vulnerability reporting if the repository has it enabled. Otherwise, contact the repository owner privately. Include the affected component and version and a reproduction using synthetic data. Keep financial records, credentials, device codes and private keys out of reports.

## Data and access

- Finance HQ campaign and recovery records are scoped to the signed-in Supabase owner. Campaign replacement takes a recovery snapshot in the same transaction and retains up to ten snapshots.
- The Android client uses a payment-scoped, expiring credential that the website can revoke. A pairing code is a bearer secret. The backend stores its hash and the app protects its local copy using Android Keystore.
- Android grants notification listener access through system settings. The service checks the sending app's package and signing certificate, then parses the supported Expatrio payment format. The app drops unrelated notifications and discards the raw payment notification body and card suffix.
- Pending payment fields and merchant rules are stored in the Android app's private SQLite database. Finance HQ's Google Sheets backup remains independent.
- Keep Play Protect enabled. If it blocks an APK, follow [Google's official review process](https://support.google.com/googleplay/android-developer/contact/protectappeals).

Use a disposable Supabase project or the local test database for development fixtures. Public source does not contain financial exports, APKs or signing material.
