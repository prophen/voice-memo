function dateFormatter(timezone: string) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
}
function parts(date: Date, timezone: string) {
  return Object.fromEntries(
    dateFormatter(timezone)
      .formatToParts(date)
      .filter((p) => p.type !== "literal")
      .map((p) => [p.type, Number(p.value)]),
  );
}
function midnight(date: Date, timezone: string) {
  const wanted = Date.UTC(
    date.getUTCFullYear(),
    date.getUTCMonth(),
    date.getUTCDate(),
  );
  let guess = wanted;
  for (let i = 0; i < 3; i++) {
    const p = parts(new Date(guess), timezone);
    guess +=
      wanted -
      Date.UTC(p.year!, p.month! - 1, p.day, p.hour, p.minute, p.second);
  }
  return new Date(guess).toISOString();
}
export function digestDay(
  now = new Date(),
  timezone = Intl.DateTimeFormat().resolvedOptions().timeZone,
) {
  const p = parts(now, timezone);
  const today = new Date(Date.UTC(p.year!, p.month! - 1, p.day));
  const previous = new Date(today);
  previous.setUTCDate(previous.getUTCDate() - 1);
  return {
    start: midnight(previous, timezone),
    end: midnight(today, timezone),
    timezone,
  };
}
