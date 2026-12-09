package de.financehq.ezio;

import java.util.function.Predicate;

final class TrustedExpatrio {
    // Official Digital Asset Links for com.expatrio.app on www.expatrio.com.
    private static final String[] FINGERPRINTS = {
        "2DD60B3CF57490B279B1382954763D2F82921D14D6320ADF9FCDDCF661EA9124",
        "EB6A165ABB9A8C96EB5653BB001C84E024A15A430F6E1FD97D268FDE36C5FA54",
        "36C8926BCC81A8DE972CFC8E390E23544D020334974CBDDDB2FDD0FC5D90270F",
    };

    static boolean accepts(String packageName, Predicate<byte[]> hasCertificate) {
        if (!Payment.EXPATRIO.equals(packageName)) return false;
        for (String fingerprint : FINGERPRINTS) {
            byte[] digest = new byte[32];
            for (int i = 0; i < digest.length; i++) {
                digest[i] = (byte) Integer.parseInt(fingerprint.substring(i * 2, i * 2 + 2), 16);
            }
            if (hasCertificate.test(digest)) return true;
        }
        return false;
    }
}
