package com.expatrio.app;
import android.app.*;
import android.os.Bundle;
public final class SyntheticSender extends Activity {
    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        NotificationManager mgr = getSystemService(NotificationManager.class);
        mgr.createNotificationChannel(new NotificationChannel("synthetic", "Test only", NotificationManager.IMPORTANCE_DEFAULT));
        boolean otp = "otp".equals(getIntent().getStringExtra("kind"));
        mgr.notify(1, new Notification.Builder(this,"synthetic").setSmallIcon(android.R.drawable.ic_dialog_info)
            .setContentTitle(otp ? "Your OTP" : "Card payment made")
            .setContentText(otp ? "123456" : "A payment of EUR49.98 was made to Synthetic Market with your card ending in XXXX")
            .build());
        finish();
    }
}
