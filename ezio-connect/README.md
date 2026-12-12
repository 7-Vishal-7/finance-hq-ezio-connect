# Ezio Connect 1.3.3

An Android companion for [Finance HQ](../finance-hq/). It targets API 35 and requires API 33 or later.

## Pairing and security

Sign in on the Finance HQ website, open **Settings & backup → Ezio Connect**, and create a device code. Enter that code in the Android app. Ezio never asks for Finance HQ account credentials or receives a Supabase user JWT or refresh token. The code is shown once, is stored hashed in the backend and encrypted with Android Keystore on the phone, and expires after seven days. It can be revoked remotely from **Settings & Backup → Ezio Connect** or locally from **Disconnect device** when connected. Treat it as a bearer secret until revoked or expired.

The device endpoint supports pairing metadata, a bounded payment list, capture, reconciliation, and unpairing. Direct access to campaign records remains tied to website authentication and is unavailable to the device credential. Existing Android 1.3.1 installations used full account sessions. Revoke those legacy sessions separately if they were ever used. Keep Play Protect enabled and stop if installation is blocked.

Apply the [database migrations](../README.md#database-setup) in order. The device dashboard shows the chosen device name, credential expiry, last connection and last successful sync. **Test connection** waits for a new sync after you tap **Sync and refresh** in the Android app.

## How payment review works

The listener handles new notifications from the official `com.expatrio.app` package after pairing. It reads only the confirmed English card-payment format and uses Android's notification post time. It discards the card suffix and does not save raw notification text. If Android blocks a category alert, uncategorized payments are still listed in Ezio Connect.

Choose a category and whether the purchase is reimbursable. Remembering the choice creates an exact normalized merchant rule for that account on this phone. New aliases, spelling variants, and unknown merchants ask for a category. Categorized payments queue in app-private storage offline and Android retries when it can run a network-connected job. The listener reschedules work on reconnection after reboot. The **Sync and refresh** button requests an immediate foreground attempt. Existing queued payments are kept for the original account if you disconnect. Transient errors use per-item exponential backoff; permanent failures are counted separately and can be retried after review. Uploaded markers are retained for 30 days when later uploads trigger cleanup.

A captured payment remains pending until you verify it against your statement. A verified personal EUR payment within the Germany Campaign dates appears in the Finance HQ ledger. Verification reopens any closed review for its month. Reimbursable purchases stay separate in Ezio Connect. For unsupported currencies or dates, leave the payment pending or enter the correct converted transaction manually and mark the captured payment as **Already logged**.

Retries with the same notification fingerprint are idempotent. Expatrio's example does not include a bank transaction ID, so a separate alert with a different post time or an entry already typed into Finance HQ may require manual dismissal.

## Build the APK

The Linux build script requires Bash, Java 17 or newer, Python 3, Eclipse ECJ 3.42.0, Android Platform 35 and Android Build Tools 35.0.0. Arrange the SDK files in the layout below. With a standard Android SDK install, you can symlink `android-35` to `platforms/android-35` and `android-15` to `build-tools/35.0.0`.

```text
Android build directory/
  ecj.jar
  android-35/android.jar
  android-15/{aapt2,apksigner,d8,zipalign}
```

In a private directory outside the repository, provide a PKCS#12 keystore as `release.p12`, its password in `signing-password.txt`, and the test Supabase project's publishable client key in `publishable.txt`. A developer building for the first time can create a separate test key with `keytool -genkeypair -storetype PKCS12 -keystore release.p12 -alias ezio-release -keyalg RSA -keysize 3072 -validity 3650`. Use the same signer for updates to an existing installation. Use a disposable backend for development builds.

```sh
export ANDROID_SDK_ROOT=/path/to/android-build-directory
export EZIO_SIGNING_DIR=/path/to/private-signing-directory
export EZIO_SUPABASE_URL=https://your-project.supabase.co
./build.sh
```

The script generates the backend configuration, signs the APK and verifies its signature. The result is under `build/`.

## Run the synthetic tests

From `ezio-connect`, use a JDK with `javac` and Python 3.

```sh
classes=$(mktemp -d)
javac -d "$classes" src/de/financehq/ezio/{Payment,TrustedExpatrio,UploadRetry}.java tests/{PaymentTest,UploadRetryTest}.java
java -cp "$classes" de.financehq.ezio.PaymentTest
java -cp "$classes" de.financehq.ezio.UploadRetryTest
rm -rf -- "$classes"
python3 tests/queue_storage.py
```

To run the SQL fixtures against local embedded PostgreSQL, run `npm ci` in `finance-hq` followed by `node --test tests/ezio-database.test.js`. The fixtures cover payment intake, deduplication, reconciliation, revocation, device scope and dashboard metadata using synthetic accounts.

The sender under `tests/android` is an emulator-only fixture for notification delivery and source filtering. Do not install it alongside the real Expatrio app or on a personal device. The release listener requires an official Expatrio signing certificate. A locally signed fixture does not satisfy that check.
