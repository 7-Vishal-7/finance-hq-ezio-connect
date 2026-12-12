package de.financehq.ezio;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.Typeface;
import android.os.Bundle;
import android.provider.Settings;
import android.text.InputType;
import android.view.WindowInsets;
import android.widget.*;
import org.json.JSONArray;
import org.json.JSONObject;
import java.time.Instant;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.concurrent.Executors;
import java.util.concurrent.ExecutorService;

public final class MainActivity extends Activity {
    private static final int INK = Color.rgb(237,243,250), MINT = Color.rgb(114,233,206);
    private final ExecutorService network = Executors.newSingleThreadExecutor();
    private LinearLayout root;
    private TextView status, queueSummary;
    private Cloud cloud;
    private boolean busy;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        cloud = new Cloud(this);
        getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE);
    }
    @Override public void onResume() { super.onResume(); screen(); }
    @Override public void onDestroy() { network.shutdown(); super.onDestroy(); }
    private void screen() {
        ScrollView scroll = new ScrollView(this);
        scroll.setBackgroundColor(Color.rgb(11,17,28));
        root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        scroll.addView(root);
        scroll.setOnApplyWindowInsetsListener((view, insets) -> {
            var bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
            root.setPadding(20 + bars.left, 16 + bars.top, 20 + bars.right, 20 + bars.bottom);
            return insets;
        });
        scroll.setImportantForAutofill(android.view.View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        setContentView(scroll);
        title("EZIO CONNECT", 30);
        text("FINANCE HQ  /  EXPATRIO COMPANION");
        status = text("");
        String owner = cloud.owner();
        if (owner.isEmpty() || cloud.needsPairing()) {
            if (cloud.needsPairing()) text("This pairing is expired or revoked. Pending payments remain on this phone for the original account.");
            text("Create a device code in Finance HQ under Settings & backup → Ezio Connect. Each pairing lasts seven days.");
            EditText pairing = field("Ezio device code", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
            button("Pair device", () -> {
                if (busy) return;
                String code = pairing.getText().toString().strip();
                pairing.setText("");
                run("Pairing…", () -> {
                    cloud.pair(code);
                    SyncJob.schedule(this);
                    return "Device paired.";
                }, this::screen);
            });
            return;
        }

        boolean listener = getSystemService(android.app.NotificationManager.class)
            .isNotificationListenerAccessGranted(new android.content.ComponentName(this, ExpatrioListener.class));
        text(listener ? "Expatrio capture enabled." : "Expatrio capture is off.");
        button("Notification access settings", () -> startActivity(new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)));
        if (android.os.Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED)
            button("Allow category alerts", () -> requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 29));
        button("Sync and refresh", () -> {
            if (cloud.needsPairing()) screen();
            else load(owner);
        });
        button("Disconnect device", () -> {
            if (busy) return;
            run("Disconnecting…", () -> cloud.signOut(owner)
                ? "Device disconnected and pairing revoked."
                : "Disconnected on this phone. Revoke the pairing in Finance HQ if this phone was offline.",
                () -> {
                    String result = status.getText().toString();
                    screen();
                    status.setText(result);
                });
        });

        title("Choose a category", 21);
        try (LocalQueue queue = new LocalQueue(this)) {
            var entries = queue.pending(owner, false);
            if (entries.isEmpty()) text("No uncategorized payments.");
            for (LocalQueue.Entry entry : entries) {
                button(entry.merchant() + " · " + entry.currency() + " " + entry.amount(),
                    () -> categorize(owner, entry));

            }
            queueSummary = text(summaryText(queue.summary(owner)));
            button("Retry failed uploads", () -> {
                try (LocalQueue current = new LocalQueue(this)) { current.retryFailed(owner); }
                SyncJob.schedule(this);
                screen();
            });
        }
        title("Pending reconciliation", 21);
        inbox = new LinearLayout(this);
        inbox.setOrientation(LinearLayout.VERTICAL);
        root.addView(inbox);
        if (!busy) load(owner);
    }

    private LinearLayout inbox;

    private void categorize(String owner, LocalQueue.Entry entry) {
        LinearLayout form = form();
        Spinner category = categories(form, "Miscellaneous");
        CheckBox reimbursable = check(form, "Reimbursable purchase", false);
        CheckBox remember = check(form, "Remember category and reimbursement choice on this phone", false);
        showSecure(new AlertDialog.Builder(this).setTitle(entry.merchant())
            .setMessage(entry.currency() + " " + entry.amount() + " · " + date(Instant.ofEpochMilli(entry.postedAt())))
            .setView(form).setNegativeButton("Cancel", null)
            .setPositiveButton("Save category", (dialog, which) -> {
                if (!owner.equals(cloud.owner())) return;
                try (LocalQueue queue = new LocalQueue(this)) {
                    queue.classify(owner, entry, category.getSelectedItem().toString(), reimbursable.isChecked(), remember.isChecked());
                }
                SyncJob.schedule(this);
                screen();
            }));
    }

    private String summaryText(LocalQueue.Summary summary) {
        String last = summary.lastUpload() == 0 ? "None" : date(Instant.ofEpochMilli(summary.lastUpload()));
        return "Pending: " + summary.pending() + "  ·  Uploaded: " + summary.uploaded() +
            "  ·  Failed: " + summary.failed() + "\nLast successful upload: " + last;
    }

    private void load(String owner) {
        if (busy) return;
        final JSONArray[] result = new JSONArray[1];
        run("Syncing…", () -> {
            var upload = SyncJob.flush(this, owner);
            result[0] = cloud.list(owner);
            return upload.waitingToRetry() ? "Inbox refreshed. Some uploads are waiting to retry."
                : "Inbox refreshed. " + upload.uploaded() + " payment(s) uploaded.";
        }, () -> {
            if (!owner.equals(cloud.owner()) || inbox == null) return;
            inbox.removeAllViews();
            try (LocalQueue queue = new LocalQueue(this)) {
                if (queueSummary != null) queueSummary.setText(summaryText(queue.summary(owner)));
            }
            int pending = 0;
            for (int i = 0; i < result[0].length(); i++) {
                JSONObject row = result[0].optJSONObject(i);
                if (row == null) continue;
                String info = row.optString("merchant") + " · " + row.optString("currency") + " " + row.optString("amount");
                if ("pending".equals(row.optString("status"))) {
                    pending++;
                    addButton(inbox, info + (row.optBoolean("reimbursable") ? "  /  Reimbursable" : ""), () -> review(owner, row));
                } else if (row.optBoolean("reimbursable") && "verified".equals(row.optString("status"))) {
                    addText(inbox, "Verified reimbursement · " + info);
                }
            }
            if (pending == 0) addText(inbox, "No payments pending reconciliation.");
        });
    }

    private void review(String owner, JSONObject row) {
        LinearLayout form = form();
        Spinner category = categories(form, row.optString("category"));
        CheckBox reimbursable = check(form, "Reimbursable purchase", row.optBoolean("reimbursable"));
        showSecure(new AlertDialog.Builder(this).setTitle(row.optString("merchant"))
            .setMessage(row.optString("currency") + " " + row.optString("amount") + " · " +
                date(Instant.parse(row.optString("posted_at"))) +
                "\n\nCompare with your statement first. If you already entered this purchase in Finance HQ, mark it as already logged.")
            .setView(form).setNegativeButton("Cancel", null)
            .setNeutralButton("Already logged", (dialog, which) -> submitReview(owner, row, category, reimbursable, "dismiss"))
            .setPositiveButton("Verify", (dialog, which) -> submitReview(owner, row, category, reimbursable, "verify")));
    }

    private void showSecure(AlertDialog.Builder builder) {
        AlertDialog dialog = builder.create();
        dialog.getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE);
        dialog.show();
    }

    private void submitReview(String owner, JSONObject row, Spinner category, CheckBox reimbursable, String decision) {
        String selected = category.getSelectedItem().toString();
        boolean reimbursement = reimbursable.isChecked();
        if ("verify".equals(decision) && !"EUR".equals(row.optString("currency")) && !reimbursement) {
            status.setText("The EUR campaign cannot post this currency. Leave it pending or log the converted amount manually.");
            return;
        }
        if ("verify".equals(decision) && !reimbursement) {
            var day = Instant.parse(row.optString("posted_at")).atZone(ZoneId.of("Europe/Berlin")).toLocalDate();
            if (day.isBefore(java.time.LocalDate.of(2026, 12, 1)) || day.isAfter(java.time.LocalDate.of(2028, 11, 30))) {
                status.setText("This payment falls outside the Germany Campaign dates.");
                return;
            }
        }
        run("Saving review…", () -> {
            cloud.review(owner, row.optString("id"), selected, reimbursement, decision);
            return "Review saved.";
        }, () -> load(owner));
    }

    private interface Task { String get() throws Exception; }
    private void run(String message, Task task, Runnable success) {
        if (busy) return;
        busy = true;
        status.setText(message);
        network.execute(() -> {
            String result;
            boolean ok;
            try { result = task.get(); ok = true; }
            catch (Exception ex) {
                result = ex instanceof IllegalStateException ? ex.getMessage() :
                    "Could not connect or read the response. Queued payments are kept for retry.";
                ok = false;
            }
            String label = result;
            boolean done = ok;
            runOnUiThread(() -> {
                busy = false;
                if (isFinishing() || isDestroyed()) return;
                status.setText(label);
                if (done) success.run();
            });
        });
    }

    private String date(Instant instant) {
        return DateTimeFormatter.ofPattern("dd MMM uuuu HH:mm").withZone(ZoneId.of("Europe/Berlin")).format(instant);
    }
    private LinearLayout form() {
        LinearLayout form = new LinearLayout(this);
        form.setOrientation(LinearLayout.VERTICAL);
        form.setPadding(24, 8, 24, 8);
        return form;
    }
    private Spinner categories(LinearLayout form, String selected) {
        Spinner spinner = new Spinner(this);
        spinner.setAdapter(new ArrayAdapter<>(this, android.R.layout.simple_spinner_dropdown_item, Cloud.CATEGORIES));
        int index = java.util.Arrays.asList(Cloud.CATEGORIES).indexOf(selected);
        spinner.setSelection(Math.max(0, index));
        form.addView(spinner);
        return spinner;
    }
    private CheckBox check(LinearLayout form, String label, boolean checked) {
        CheckBox box = new CheckBox(this);
        box.setText(label);
        box.setChecked(checked);
        form.addView(box);
        return box;
    }
    private EditText field(String hint, int inputType) {
        EditText field = new EditText(this);
        field.setHint(hint);
        field.setInputType(inputType);
        field.setSingleLine(true);
        root.addView(field);
        return field;
    }
    private TextView text(String value) { return addText(root, value); }
    private TextView addText(LinearLayout target, String value) {
        TextView view = new TextView(this);
        view.setText(value);
        view.setTextColor(INK);
        view.setPadding(0, 7, 0, 7);
        view.setTextSize(15);
        target.addView(view);
        return view;
    }
    private void title(String value, int size) {
        TextView view = text(value);
        view.setTextColor(MINT);
        view.setTypeface(Typeface.DEFAULT_BOLD);
        view.setTextSize(size);
    }
    private void button(String label, Runnable action) { addButton(root, label, action); }
    private void addButton(LinearLayout target, String label, Runnable action) {
        Button button = new Button(this);
        button.setText(label);
        button.setAllCaps(false);
        button.setOnClickListener(v -> action.run());
        target.addView(button);
    }
}
