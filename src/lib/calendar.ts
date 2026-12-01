export function calendarFile(
  title: string,
  description: string,
  start: string,
  id: string,
) {
  const date = new Date(start);
  if (!Number.isFinite(date.getTime()))
    throw new Error("Choose a valid date and time.");
  const stamp = (value: Date) =>
    value
      .toISOString()
      .replace(/[-:]/g, "")
      .replace(/\.\d{3}/, "");
  const escape = (value: string) =>
    value
      .replace(/\\/g, "\\\\")
      .replace(/\r?\n/g, "\\n")
      .replace(/,/g, "\\,")
      .replace(/;/g, "\\;");
  // Fold by UTF-8 octets so non-ASCII titles remain valid iCalendar.
  const fold = (line: string) => {
    let result = "",
      length = 0;
    for (const character of line) {
      const bytes = new TextEncoder().encode(character).length;
      if (length + bytes > 75) {
        result += "\r\n ";
        length = 1;
      }
      result += character;
      length += bytes;
    }
    return result;
  };
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Thoughtjar//Reminders//EN",
    "BEGIN:VEVENT",
    `UID:${id}@voice-memos`,
    `DTSTAMP:${stamp(new Date())}`,
    `DTSTART:${stamp(date)}`,
    `DTEND:${stamp(new Date(date.getTime() + 30 * 60_000))}`,
    `SUMMARY:${escape(title)}`,
    `DESCRIPTION:${escape(description)}`,
    "BEGIN:VALARM",
    "TRIGGER:-PT10M",
    "ACTION:DISPLAY",
    `DESCRIPTION:${escape(title)}`,
    "END:VALARM",
    "END:VEVENT",
    "END:VCALENDAR",
    "",
  ]
    .map(fold)
    .join("\r\n");
}
