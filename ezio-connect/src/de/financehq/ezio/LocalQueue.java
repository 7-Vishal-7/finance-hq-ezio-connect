package de.financehq.ezio;

import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;
import java.util.ArrayList;
import java.util.List;

final class LocalQueue extends SQLiteOpenHelper {
    record Entry(String id, String merchant, String merchantKey, String amount,
                 String currency, long postedAt, String category, boolean reimbursable) {}

    LocalQueue(Context context) { super(context, "ezio-queue.db", null, 1); }

    @Override public void onConfigure(SQLiteDatabase db) {
        try (Cursor result = db.rawQuery("pragma secure_delete=ON", null)) { result.moveToFirst(); }
    }

    @Override public void onCreate(SQLiteDatabase db) {
        db.execSQL("create table queue (owner text not null, id text not null, merchant text, merchant_key text, amount text, currency text, posted integer not null, category text, reimbursable integer not null default 0, uploaded integer not null default 0, primary key(owner,id))");
        db.execSQL("create table rules (owner text not null, merchant_key text not null, category text not null, reimbursable integer not null, primary key(owner,merchant_key))");
    }
    @Override public void onUpgrade(SQLiteDatabase db, int oldVersion, int newVersion) {
        throw new IllegalStateException("Unsupported local database upgrade");
    }

    boolean capture(String owner, Payment payment) {
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            ContentValues row = new ContentValues();
            row.put("owner", owner);
            row.put("id", payment.id);
            row.put("merchant", payment.merchant);
            row.put("merchant_key", payment.merchantKey);
            row.put("amount", payment.amount.toPlainString());
            row.put("currency", payment.currency);
            row.put("posted", payment.postedAt);
            try (Cursor rule = db.rawQuery("select category,reimbursable from rules where owner=? and merchant_key=?",
                    new String[]{owner, payment.merchantKey})) {
                if (rule.moveToFirst()) {
                    row.put("category", rule.getString(0));
                    row.put("reimbursable", rule.getInt(1));
                }
            }
            boolean inserted = db.insertWithOnConflict("queue", null, row, SQLiteDatabase.CONFLICT_IGNORE) != -1;
            db.setTransactionSuccessful();
            return inserted;
        } finally { db.endTransaction(); }
    }

    List<Entry> pending(String owner, boolean categorized) {
        List<Entry> entries = new ArrayList<>();
        try (Cursor rows = getReadableDatabase().rawQuery(
            "select id,merchant,merchant_key,amount,currency,posted,category,reimbursable from queue where owner=? and uploaded=0 and category is " +
            (categorized ? "not null" : "null") + " order by posted asc", new String[]{owner})) {
            while (rows.moveToNext()) entries.add(new Entry(rows.getString(0), rows.getString(1), rows.getString(2),
                rows.getString(3), rows.getString(4), rows.getLong(5), rows.getString(6), rows.getInt(7) != 0));
        }
        return entries;
    }

    void classify(String owner, Entry entry, String category, boolean reimbursable, boolean remember) {
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            ContentValues values = new ContentValues();
            values.put("category", category);
            values.put("reimbursable", reimbursable ? 1 : 0);
            db.update("queue", values, "owner=? and id=? and uploaded=0", new String[]{owner, entry.id()});
            if (remember) {
                values.put("owner", owner);
                values.put("merchant_key", entry.merchantKey());
                db.insertWithOnConflict("rules", null, values, SQLiteDatabase.CONFLICT_REPLACE);
            }
            db.setTransactionSuccessful();
        } finally { db.endTransaction(); }
    }

    void uploaded(String owner, String id) {
        ContentValues values = new ContentValues();
        values.put("uploaded", 1);
        for (String column : new String[]{"merchant","merchant_key","amount","currency","category"}) values.putNull(column);
        SQLiteDatabase db = getWritableDatabase();
        db.update("queue", values, "owner=? and id=?", new String[]{owner,id});
        db.delete("queue", "owner=? and uploaded=1 and posted<?",
            new String[]{owner, Long.toString(System.currentTimeMillis() - 30L * 86400000)});
    }
}
