package de.financehq.ezio;

import java.io.IOException;

public final class UploadRetryTest {
    private static void check(boolean condition) {
        if (!condition) throw new AssertionError("Upload retry policy regression");
    }

    public static void main(String[] args) {
        check(UploadRetry.classify(429) == UploadRetry.Failure.TEMPORARY);
        check(UploadRetry.classify(503) == UploadRetry.Failure.TEMPORARY);
        check(UploadRetry.classify(new IOException()) == UploadRetry.Failure.TEMPORARY);
        check(UploadRetry.classify(400) == UploadRetry.Failure.PERMANENT);
        check(UploadRetry.classify(403) == UploadRetry.Failure.CREDENTIAL);
        check(UploadRetry.delayMillis(1) == 30_000);
        check(UploadRetry.delayMillis(2) == 60_000);
        check(UploadRetry.delayMillis(200) == 3_600_000);
        System.out.println("Upload retry HTTP classification, exponential backoff and cap checks passed.");
    }
}
