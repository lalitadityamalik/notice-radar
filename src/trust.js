// Warning signs in the notice text. These are reasons to check, not proof of a fake.
const UPI = /\b[\w.-]{2,}@(ok(axis|sbi|hdfcbank|icici)|ybl|ibl|axl|apl|paytm|upi)\b/i;
const SECRET = /\b(share|send|enter|provide|give|tell|forward)\b(?:\W+\w+){0,5}?\W+(otp|cvv|pin|password)\b/gi;
// Only a "never" or "do not" directly before the verb makes it safety advice.
const ADVICE = /\b(never|not|don['’]?t)\s+(\w+\s+(or|and)\s+)?$/i;
const SHORT_LINK = /\b(bit\.ly|tinyurl\.com|t\.co|cutt\.ly|rb\.gy|is\.gd|shorturl\.at|goo\.gl)\b/i;
const CHAT = /\b(wa\.me|chat\.whatsapp\.com|t\.me)\//i;
const FREE_MAIL = /@(gmail|yahoo|outlook|hotmail|rediffmail)\.\w+/i;

export function warningSigns(draft) {
  const text = `${draft.sourceText}\n${draft.link}`;
  const signs = [];
  const asksSecret = text.split(/[.!?\n]/).some((s) => [...s.matchAll(SECRET)].some((m) => !ADVICE.test(s.slice(0, m.index))));
  if (asksSecret) signs.push("Asks for an OTP, PIN or password");
  if (UPI.test(text)) signs.push("Asks for payment to a UPI ID");
  if (SHORT_LINK.test(text)) signs.push("Uses a shortened link that hides where it goes");
  if (CHAT.test(text)) signs.push("Sends you to a private chat");
  if (FREE_MAIL.test(text)) signs.push("Uses a free email address, not a college one");
  if (signs.length && !draft.ref) signs.push("Has no reference number");
  return signs;
}
