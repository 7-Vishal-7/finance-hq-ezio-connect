package de.financehq.ezio;

import java.io.IOException;

final class UploadRetry {
    enum Failure { TEMPORARY, PERMANENT, CREDENTIAL }

    static Failure classify(int status) {
        if (status == 401 || status == 403) return Failure.CREDENTIAL;
        if (status == 408 || status == 425 || status == 429 || status >= 500) return Failure.TEMPORARY;
        return Failure.PERMANENT;
    }

    static Failure classify(Exception error) {
        if (error instanceof RequestFailure request) return request.kind;
        return error instanceof IOException ? Failure.TEMPORARY : Failure.PERMANENT;
    }

    static long delayMillis(int failures) {
        return Math.min(60 * 60 * 1000L, 30_000L << Math.min(7, Math.max(0, failures - 1)));
    }

    static final class RequestFailure extends Exception {
        private static final long serialVersionUID = 1L;
        final Failure kind;

        RequestFailure(Failure kind, String message) {
            super(message);
            this.kind = kind;
        }
    }

    private UploadRetry() {}
}
