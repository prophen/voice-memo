export function reminderTimeQuote(
  transcript: string,
  candidate: string | null,
) {
  const quote = candidate?.trim();
  if (!quote || /^(null|none|undefined|n\/a)$/i.test(quote)) return null;
  return transcript.includes(quote) ? quote : null;
}
