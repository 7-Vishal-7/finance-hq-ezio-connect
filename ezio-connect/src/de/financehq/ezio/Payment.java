package de.financehq.ezio;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.text.Normalizer;
import java.util.Currency;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

final class Payment {
    static final String EXPATRIO = "com.expatrio.app";
    private static final Pattern BODY = Pattern.compile(
        "\\AA payment of ([A-Z]{3})([0-9]{1,7}(?:\\.[0-9]{1,3})?) was made to ([^\\p{Cntrl}]{1,120}) with your card ending in (?:[Xx*•]{4}|[0-9]{4})[.!]?\\z");
    private static final Pattern SENSITIVE_MERCHANT = Pattern.compile(
        "(?:\\p{Nd}[\\p{Zs}.-]?){12,}|@|\\b[\\p{Nd}]{5,8}\\b");
    final String id, merchant, merchantKey, currency;
    final BigDecimal amount;
    final long postedAt;

    private Payment(String id, String merchant, String currency, BigDecimal amount, long postedAt) {
        this.id = id;
        this.merchant = merchant;
        this.merchantKey = Normalizer.normalize(merchant, Normalizer.Form.NFKC)
            .toLowerCase(Locale.ROOT).replaceAll("\\s+", " ");
        this.currency = currency;
        this.amount = amount;
        this.postedAt = postedAt;
    }

    static Payment parse(String source, String title, String body, long postedAt) {
        if (!EXPATRIO.equals(source) || !"Card payment made".equals(title) ||
            body == null || body.length() > 270 || postedAt <= 0) return null;
        Matcher match = BODY.matcher(body);
        if (!match.matches()) return null;
        String merchant = match.group(3).strip();
        if (merchant.isEmpty() || SENSITIVE_MERCHANT.matcher(Normalizer.normalize(merchant, Normalizer.Form.NFKC)).find() ||
            merchant.codePoints().anyMatch(c -> Character.getType(c) == Character.FORMAT || Character.isISOControl(c) || c == 0x2028 || c == 0x2029)) return null;
        try {
            Currency currency = Currency.getInstance(match.group(1));
            BigDecimal amount = new BigDecimal(match.group(2));
            if (currency.getDefaultFractionDigits() < 0 ||
                amount.scale() > currency.getDefaultFractionDigits() ||
                amount.signum() <= 0 || amount.compareTo(BigDecimal.valueOf(1_000_000)) > 0) return null;
            String id = fingerprint(source + "\n" + postedAt + "\n" + merchant + "\n" +
                currency.getCurrencyCode() + "\n" + amount.stripTrailingZeros().toPlainString());
            return new Payment(id, merchant, currency.getCurrencyCode(), amount, postedAt);
        } catch (IllegalArgumentException ex) {
            return null;
        }
    }

    private static String fingerprint(String input) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(input.getBytes(StandardCharsets.UTF_8));
            StringBuilder result = new StringBuilder(64);
            for (byte value : digest) result.append(String.format(Locale.ROOT, "%02x", value & 255));
            return result.toString();
        } catch (java.security.NoSuchAlgorithmException ex) {
            throw new IllegalStateException(ex);
        }
    }
}
