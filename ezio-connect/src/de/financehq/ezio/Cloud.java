package de.financehq.ezio;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import org.json.JSONArray;
import org.json.JSONObject;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import java.io.InputStream;
import javax.net.ssl.HttpsURLConnection;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.time.Instant;

final class Cloud {
    static final String[] CATEGORIES = {"Rent","Health insurance","Groceries & supplements",
        "Transport","Gym","Mobile","Grooming","Eating out","Toiletries","Miscellaneous","Shopping"};
    private static final String KEY_ALIAS = "ezio-session-v1";
    private static final Object AUTH_LOCK = new Object();
    private final SharedPreferences preferences;

    Cloud(Context context) {
        preferences = context.getSharedPreferences("cloud", Context.MODE_PRIVATE);
        synchronized (AUTH_LOCK) {
            if (preferences.contains("tokens")) preferences.edit().clear().commit();
        }
    }

    String owner() { return preferences.getString("owner", ""); }

    boolean needsPairing() {
        return !owner().isEmpty() && (preferences.getBoolean("revoked", false) ||
            preferences.getLong("expires_at", 0) <= Instant.now().getEpochSecond());
    }

    void pair(String code) throws Exception {
        if (!code.matches("ezio1_[0-9a-f]{64}")) throw new IllegalStateException("Enter a valid code from Finance HQ Settings.");
        synchronized (AUTH_LOCK) {
            JSONObject device = new JSONObject(operation(code, "pair", null));
            store(code, device.getString("owner"), Instant.parse(device.getString("expires_at")).getEpochSecond());
        }
    }

    boolean signOut(String owner) {
        synchronized (AUTH_LOCK) {
            try {
                operation(token(owner), "unpair", null);
                return true;
            } catch (Exception ex) {
                return false;
            } finally {
                preferences.edit().clear().commit();
            }
        }
    }

    private SecretKey key() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if (store.containsAlias(KEY_ALIAS)) return (SecretKey) store.getKey(KEY_ALIAS, null);
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(KEY_ALIAS,
            KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        return generator.generateKey();
    }

    private void store(String code, String owner, long expiresAt) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, key());
        cipher.updateAAD(owner.getBytes(StandardCharsets.UTF_8));
        String iv = Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP);
        String secret = Base64.encodeToString(cipher.doFinal(code.getBytes(StandardCharsets.UTF_8)), Base64.NO_WRAP);
        if (!preferences.edit().remove("revoked").putString("owner", owner).putString("device_iv", iv)
                .putString("device_secret", secret).putLong("expires_at", expiresAt).commit())
            throw new IllegalStateException("Device credential storage failed.");
    }

    private String token(String owner) throws Exception {
        synchronized (AUTH_LOCK) {
            if (owner.isEmpty() || !owner.equals(owner()) || needsPairing())
                throw new UploadRetry.RequestFailure(UploadRetry.Failure.CREDENTIAL,
                    "This pairing expired or was revoked. Enter a new Finance HQ code.");
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128,
                Base64.decode(preferences.getString("device_iv", ""), Base64.NO_WRAP)));
            cipher.updateAAD(owner.getBytes(StandardCharsets.UTF_8));
            return new String(cipher.doFinal(
                Base64.decode(preferences.getString("device_secret", ""), Base64.NO_WRAP)), StandardCharsets.UTF_8);
        }
    }

    void upload(String owner, LocalQueue.Entry entry) throws Exception {
        JSONObject body = new JSONObject().put("p_id", entry.id()).put("p_merchant", entry.merchant())
            .put("p_amount", new java.math.BigDecimal(entry.amount())).put("p_currency", entry.currency())
            .put("p_posted_at", Instant.ofEpochMilli(entry.postedAt()).toString())
            .put("p_category", entry.category()).put("p_reimbursable", entry.reimbursable());
        authenticatedOperation(owner, "capture", body);
    }

    JSONArray list(String owner) throws Exception {
        return new JSONArray(authenticatedOperation(owner, "list", null));
    }

    void review(String owner, String id, String category, boolean reimbursable, String decision) throws Exception {
        JSONObject body = new JSONObject().put("p_id", id).put("p_category", category)
            .put("p_reimbursable", reimbursable).put("p_decision", decision);
        authenticatedOperation(owner, "review", body);
    }

    private String authenticatedOperation(String owner, String action, JSONObject payment) throws Exception {
        String credential = token(owner);
        try {
            return operation(credential, action, payment);
        } catch (UploadRetry.RequestFailure failure) {
            synchronized (AUTH_LOCK) {
                if (failure.kind == UploadRetry.Failure.CREDENTIAL && owner.equals(owner()) &&
                    !needsPairing() && credential.equals(token(owner))) {
                    if (action.equals("list")) preferences.edit().putBoolean("revoked", true).commit();
                    else {
                        try { operation(credential, "pair", null); }
                        catch (UploadRetry.RequestFailure probe) {
                            if (probe.kind == UploadRetry.Failure.CREDENTIAL)
                                preferences.edit().putBoolean("revoked", true).commit();
                            throw probe;
                        }
                        throw new UploadRetry.RequestFailure(UploadRetry.Failure.PERMANENT,
                            "The server rejected this item. Check it before retrying.");
                    }
                }
            }
            throw failure;
        }
    }

    private String operation(String code, String action, JSONObject payment) throws Exception {
        JSONObject body = new JSONObject().put("p_code",code).put("p_action",action);
        if (payment != null) body.put("p_payment",payment);
        HttpsURLConnection connection = (HttpsURLConnection) URI.create(
            Config.SUPABASE_URL + "/rest/v1/rpc/ezio_device_payment").toURL().openConnection();
        connection.setRequestMethod("POST");
        connection.setInstanceFollowRedirects(false);
        connection.setConnectTimeout(12000);
        connection.setReadTimeout(12000);
        connection.setRequestProperty("apikey", Config.PUBLISHABLE_KEY);
        connection.setRequestProperty("Accept", "application/json");
        try {
            {
                connection.setDoOutput(true);
                connection.setRequestProperty("Content-Type", "application/json");
                try (var stream = connection.getOutputStream()) {
                    stream.write(body.toString().getBytes(StandardCharsets.UTF_8));
                }
            }
            int status = connection.getResponseCode();
            if (status < 200 || status >= 300) {
                UploadRetry.Failure failure = UploadRetry.classify(status);
                String message = failure == UploadRetry.Failure.CREDENTIAL
                    ? "This device code expired or was revoked. Pair again in Finance HQ."
                    : status == 409 ? "The campaign changed or the ledger needs review (HTTP 409)."
                    : "Supabase could not complete the request (HTTP " + status + ").";
                throw new UploadRetry.RequestFailure(failure, message);
            }
            try (InputStream stream = connection.getInputStream()) {
                return new String(stream.readNBytes(1_000_000), StandardCharsets.UTF_8);
            }
        } finally { connection.disconnect(); }
    }
}
