// Keep leading zeroes and separators. A partial token, amount or invoice ID is not a bank reference.
export function paymentReference(text: string) {
  const labels =
    /\b(?:ref(?:erence)?|utr|(?:transaction|txn)\s*id)\b\.?(?:\s+(?:no|number|id|is)\b\.?)?[\s:#=\\-]*([a-z0-9]+(?:[-_/][a-z0-9]+)*)(?=$|[\s,;:!?)\]>"']|\.(?!\w))/gi;
  const refs = new Set<string>();
  for (const match of text.matchAll(labels)) {
    const ref = match[1].toUpperCase();
    if (ref.length > 120 || !/\d/.test(ref) || /^INV(?:OICE)?[-_/]?\d+$/.test(ref)) continue;
    refs.add(ref);
  }
  if (refs.size === 1) return [...refs][0];
}
