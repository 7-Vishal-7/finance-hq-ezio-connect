package de.financehq.ezio;
public final class PaymentTest {
    private static void check(boolean test) {
        if (!test) throw new AssertionError("Synthetic notification assertion failed");
    }
    public static void main(String[] args) {
        String body = "A payment of EUR49.98 was made to Kaufland Marketplace with your card ending in ";
        String title = "Card payment made";
        String packageId = Payment.EXPATRIO;
        long time = 1796500000000L;
        Payment sample = Payment.parse(packageId, title, body + "XXXX", time);
        check(sample != null);
        check(sample.merchant.equals("Kaufland Marketplace"));
        check(sample.merchantKey.equals("kaufland marketplace"));
        check(sample.amount.toPlainString().equals("49.98"));
        check(sample.currency.equals("EUR") && sample.postedAt == time);
        check(sample.id.equals(Payment.parse(packageId, title, body + "XXXX", time).id));
        check(sample.id.equals(Payment.parse(packageId, title, body + "1234", time).id));
        check(!sample.id.equals(Payment.parse(packageId, title, body + "XXXX", time + 1).id));
        check(Payment.parse("synthetic.otp.sender", title, body + "XXXX", time) == null);
        check(Payment.parse(packageId, "Your OTP", "123456", time) == null);
        check(Payment.parse(packageId, title, body + "1234567812345678", time) == null);
        check(Payment.parse(packageId, title, body.replace("Kaufland Marketplace", "1234 5678 9012 3456") + "XXXX", time) == null);
        check(Payment.parse(packageId, title, body.replace("49.98", "49.999") + "XXXX", time) == null);
        check(Payment.parse(packageId, title, body.replace("49.98", "0") + "XXXX", time) == null);
        check(Payment.parse(packageId, title, body.replace("EUR", "USD") + "XXXX", time).currency.equals("USD"));
        check(Payment.parse(packageId, title, body + "XXXX extra sensitive text", time) == null);

        check(!TrustedExpatrio.accepts(packageId, digest -> false));
        check(!TrustedExpatrio.accepts("someone.else", digest -> true));
        check(TrustedExpatrio.accepts(packageId, digest -> java.util.HexFormat.of().formatHex(digest).equals("2dd60b3cf57490b279b1382954763d2f82921d14d6320adf9fcddcf661ea9124")));
        check(Payment.parse(packageId, title, body.replace("Kaufland Marketplace", "person@example.invalid") + "XXXX", time) == null);
        check(Payment.parse(packageId, title, body.replace("Kaufland Marketplace", "１２３４ ５６７８ ９０１２ ３４５６") + "XXXX", time) == null);
        check(Payment.parse(packageId, title, body.replace("Kaufland Marketplace", "Use code 123456") + "XXXX", time) == null);
        check(Payment.parse(packageId, "Message from a friend", "See you at 8", time) == null);
        System.out.println("Synthetic notification parsing, source proof and data minimization checks passed.");
    }
}
