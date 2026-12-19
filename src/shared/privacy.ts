export interface MaskResult {
  maskedText: string;
  warnings: string[];
  hadSensitiveData: boolean;
}

/**
 * Masks sensitive banking/payment values (card numbers, CVV, OTP, UPI PIN, passwords)
 * before sending pasted text to the AI model or storing it. Keeps only last 4 digits of card numbers.
 */
export function maskSensitiveText(input: string): MaskResult {
  let maskedText = input;
  const warnings: string[] = [];

  // Mask 13-19 digit card numbers (with optional spaces or hyphens), keeping last 4 digits
  const cardRegex = /\b(?:\d[ -]?){12,18}\d\b/g;
  if (cardRegex.test(maskedText)) {
    maskedText = maskedText.replace(cardRegex, (match) => {
      const digits = match.replace(/\D/g, '');
      if (digits.length >= 13 && digits.length <= 19) {
        const last4 = digits.slice(-4);
        return `XXXX-XXXX-XXXX-${last4}`;
      }
      return match;
    });
    if (maskedText.includes('XXXX-XXXX-XXXX-')) {
      warnings.push('Card number detected and masked (kept only last 4 digits).');
    }
  }

  // Mask CVV / CVC
  const cvvRegex = /\b(cvv|cvc|security\s*code)\s*[:=-]?\s*(\d{3,4})\b/gi;
  if (cvvRegex.test(maskedText)) {
    maskedText = maskedText.replace(cvvRegex, '$1: [MASKED]');
    warnings.push('CVV/security code detected and removed before processing.');
  }

  // Mask OTP / verification codes
  const otpRegex = /\b(otp|one[\s-]*time\s*password|verification\s*code)\s*(?:is|:|=|-)?\s*(\d{4,8})\b/gi;
  if (otpRegex.test(maskedText)) {
    maskedText = maskedText.replace(otpRegex, '$1: [MASKED]');
    warnings.push('OTP code detected and removed before processing.');
  }

  // Mask UPI PIN / ATM PIN / MPIN
  const pinRegex = /\b(upi\s*pin|mpin|atm\s*pin|tpin)\s*(?:is|:|=|-)?\s*(\d{4,6})\b/gi;
  if (pinRegex.test(maskedText)) {
    maskedText = maskedText.replace(pinRegex, '$1: [MASKED]');
    warnings.push('PIN detected and removed before processing.');
  }

  // Mask explicit password fields
  const pwdRegex = /\b(password|passwd|netbanking\s*password)\s*(?:is|:|=|-)\s*(\S+)/gi;
  if (pwdRegex.test(maskedText)) {
    maskedText = maskedText.replace(pwdRegex, '$1: [MASKED]');
    warnings.push('Password detected and removed before processing.');
  }

  return {
    maskedText,
    warnings,
    hadSensitiveData: warnings.length > 0,
  };
}
