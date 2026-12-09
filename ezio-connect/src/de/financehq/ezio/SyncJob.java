package de.financehq.ezio;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class SyncJob extends JobService {
    private static final int IMMEDIATE = 1321, PERIODIC = 1322;
    private static final ExecutorService WORK = Executors.newSingleThreadExecutor();
    private volatile JobParameters immediate, periodic;

    static void schedule(Context context) {
        JobScheduler scheduler = context.getSystemService(JobScheduler.class);
        ComponentName service = new ComponentName(context, SyncJob.class);
        if (scheduler.getPendingJob(IMMEDIATE) == null)
            scheduler.schedule(new JobInfo.Builder(IMMEDIATE, service)
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setBackoffCriteria(30000, JobInfo.BACKOFF_POLICY_EXPONENTIAL).build());
        if (scheduler.getPendingJob(PERIODIC) == null)
            scheduler.schedule(new JobInfo.Builder(PERIODIC, service)
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setPeriodic(15 * 60 * 1000)
                .build());
    }

    static int flush(Context context, String owner) throws Exception {
        Cloud cloud = new Cloud(context);
        int count = 0;
        try (LocalQueue queue = new LocalQueue(context)) {
            for (LocalQueue.Entry entry : queue.pending(owner, true)) {
                if (!owner.equals(cloud.owner()) || Thread.currentThread().isInterrupted()) break;
                cloud.upload(owner, entry);
                queue.uploaded(owner, entry.id());
                count++;
            }
        }
        return count;
    }

    @Override public boolean onStartJob(JobParameters params) {
        if (params.getJobId() == IMMEDIATE) immediate = params;
        else periodic = params;
        WORK.execute(() -> {
            boolean retry = false;
            try {
                String owner = new Cloud(this).owner();
                if (active(params) && !owner.isEmpty()) flush(this, owner);
            } catch (Exception ex) { retry = true; }
            if (active(params)) jobFinished(params, retry);
        });
        return true;
    }

    private boolean active(JobParameters params) { return immediate == params || periodic == params; }

    @Override public boolean onStopJob(JobParameters params) {
        if (params.getJobId() == IMMEDIATE) immediate = null;
        else periodic = null;
        return true;
    }
}
