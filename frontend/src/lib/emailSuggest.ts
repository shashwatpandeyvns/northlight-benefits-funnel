/**
 * Offers a fix for common email-domain typos ("gmial.com" -> "gmail.com"). Pure UI help: it never changes the
 * address on its own and never blocks submission. Runs entirely in the browser; nothing is sent anywhere.
 */
const DOMAINS = [
  'gmail.com',
  'yahoo.com',
  'hotmail.com',
  'outlook.com',
  'aol.com',
  'icloud.com',
  'live.com',
  'msn.com',
  'comcast.net',
  'att.net',
  'sbcglobal.net',
  'verizon.net',
  'bellsouth.net',
  'me.com',
  'ymail.com',
  'charter.net',
  'cox.net',
] as const;

/** Real providers that sit one edit away from a common one; never "correct" these. */
const VALID_LOOKALIKES: readonly string[] = ['mail.com', 'gmx.com', 'gmx.net', 'email.com', 'att.com', 'live.net', 'cox.com', 'mac.com', 'aim.com'];

/** Optimal-string-alignment distance: insert, delete, substitute, and swap of neighbours ("gmial") each cost 1. */
function distance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2) return 3;
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) =>
    Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)),
  );
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, d[i - 2]![j - 2]! + 1);
      d[i]![j] = v;
    }
  }
  return d[a.length]![b.length]!;
}

/** Returns a corrected address, or null when the domain looks fine or unknown. */
export function suggestEmail(raw: string): string | null {
  const value = raw.trim().toLowerCase();
  const at = value.lastIndexOf('@');
  if (at < 1 || at === value.length - 1) return null;
  const local = value.slice(0, at);
  const domain = value.slice(at + 1);
  if (domain.length < 5 || (DOMAINS as readonly string[]).includes(domain) || VALID_LOOKALIKES.includes(domain)) return null;
  let best: string | null = null;
  let bestScore = 3;
  for (const d of DOMAINS) {
    const score = distance(domain, d);
    if (score < bestScore) {
      best = d;
      bestScore = score;
    }
  }
  // Two edits are allowed only for longer domains, so short custom domains are left alone.
  if (best === null || bestScore === 0 || (bestScore === 2 && domain.length < 8)) return null;
  return `${local}@${best}`;
}
