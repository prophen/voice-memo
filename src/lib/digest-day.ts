const timezone = "America/Los_Angeles";
const formatter = new Intl.DateTimeFormat("en-US", {
  timeZone: timezone,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});
function parts(date: Date) {
  return Object.fromEntries(
    formatter
      .formatToParts(date)
      .filter((p) => p.type !== "literal")
      .map((p) => [p.type, Number(p.value)]),
  );
}
function midnight(date: Date) {
  const wanted = Date.UTC(
    date.getUTCFullYear(),
    date.getUTCMonth(),
    date.getUTCDate(),
  );
  let guess = wanted;
  for (let i = 0; i < 3; i++) {
    const p = parts(new Date(guess));
    guess +=
      wanted -
      Date.UTC(p.year!, p.month! - 1, p.day, p.hour, p.minute, p.second);
  }
  return new Date(guess).toISOString();
}
export function digestDay(now = new Date()) {
  const p = parts(now);
  const today = new Date(Date.UTC(p.year!, p.month! - 1, p.day));
  const previous = new Date(today);
  previous.setUTCDate(previous.getUTCDate() - 1);
  return { start: midnight(previous), end: midnight(today), timezone };
}
