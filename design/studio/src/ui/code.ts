/**
 * When a row of digit boxes spells a complete code.
 *
 * It lives outside the component so it can be asserted on without a DOM: the
 * rule is one line, and it was wrong in a way that no static render could catch.
 *
 * The previous version joined the boxes and then tested
 * `!joined.includes("")` — and every string includes the empty string, so the
 * condition was always false and `onComplete` never fired. The verify page could
 * therefore never submit: typing all six digits produced "Enter all six digits."
 * Six inputs that look right and a button that does nothing is exactly the class
 * of defect a screenshot cannot see and a click can.
 */
export const completedCode = (digits: readonly string[]): string | null =>
  digits.length > 0 && digits.every((digit) => digit !== "") ? digits.join("") : null;
