package de.financehq.ezio;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;
import java.util.concurrent.Executors;
import java.util.concurrent.ExecutorService;

public final class ExpatrioListener extends NotificationListenerService {
    private static final ExecutorService CAPTURE = Executors.newSingleThreadExecutor();
    private static final String CHANNEL = "categorize-payment";

    @Override public void onListenerConnected() {
        if (!new Cloud(this).owner().isEmpty()) SyncJob.schedule(this);
    }

    @Override public void onListenerDisconnected() {
        android.content.ComponentName service = new android.content.ComponentName(this, ExpatrioListener.class);
        if (getSystemService(NotificationManager.class).isNotificationListenerAccessGranted(service))
            requestRebind(service);
    }

    @Override public void onNotificationPosted(StatusBarNotification notification) {
        if (notification == null || !Payment.EXPATRIO.equals(notification.getPackageName())) return;
        if (!TrustedExpatrio.accepts(notification.getPackageName(), digest ->
                getPackageManager().hasSigningCertificate(Payment.EXPATRIO, digest, PackageManager.CERT_INPUT_SHA256))) return;
        Notification posted = notification.getNotification();
        if ((posted.flags & Notification.FLAG_GROUP_SUMMARY) != 0 || posted.extras == null) return;
        String owner = new Cloud(this).owner();
        if (owner.isEmpty()) return;
        CharSequence title = posted.extras.getCharSequence(Notification.EXTRA_TITLE);
        if (!"Card payment made".contentEquals(title == null ? "" : title)) return;
        CharSequence body = posted.extras.getCharSequence(Notification.EXTRA_TEXT);
        Payment payment = Payment.parse(notification.getPackageName(), title.toString(),
            body == null ? null : body.toString(), notification.getPostTime());
        if (payment == null) return;
        CAPTURE.execute(() -> {
            try (LocalQueue queue = new LocalQueue(this)) {
                if (!owner.equals(new Cloud(this).owner()) || !queue.capture(owner, payment)) return;
                if (queue.pending(owner, false).stream().anyMatch(entry -> entry.id().equals(payment.id)))
                    prompt(this, payment.id);
                SyncJob.schedule(this);
            }
        });
    }

    static void prompt(Context context, String paymentId) {
        if (android.os.Build.VERSION.SDK_INT >= 33 &&
            context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return;
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        manager.createNotificationChannel(new NotificationChannel(CHANNEL, "Payment categories", NotificationManager.IMPORTANCE_HIGH));
        Intent intent = new Intent(context, MainActivity.class)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent open = PendingIntent.getActivity(context, 0, intent,
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        manager.notify(paymentId, 17, new Notification.Builder(context, CHANNEL)
            .setSmallIcon(android.R.drawable.ic_dialog_info).setContentTitle("Choose a payment category")
            .setContentText("Open Ezio Connect to review the Expatrio payment.")
            .setVisibility(Notification.VISIBILITY_SECRET).setContentIntent(open).setAutoCancel(true).build());
    }
}
