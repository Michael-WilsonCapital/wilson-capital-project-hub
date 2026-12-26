const MONTHS: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4,
  may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9,
  september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
};

export function chicagoToday(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Chicago",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

export function addDays(isoDate: string, days: number): string {
  const [year, month, day] = isoDate.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + days));
  return date.toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  return Math.round((end - start) / 86400000);
}

function iso(year: number, month: number, day: number): string | null {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return date.toISOString().slice(0, 10);
}

function inferYear(month: number, today: string): number {
  const year = Number(today.slice(0, 4));
  const currentMonth = Number(today.slice(5, 7));
  if (month < currentMonth - 1) return year + 1;
  return year;
}

export function parseDueLabel(label: string, today = chicagoToday()): { dueDate: string | null; dueLabel: string } {
  const dueLabel = label.trim();
  if (!dueLabel || /^(tbd|not set)$/i.test(dueLabel)) return { dueDate: null, dueLabel };

  const explicit = dueLabel.match(/\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{1,2})(?:\s*[–-]\s*\d{1,2})?,?\s+(20\d{2})\b/i);
  if (explicit) {
    const month = MONTHS[explicit[1].toLowerCase().replace(".", "")];
    const dueDate = month ? iso(Number(explicit[3]), month, Number(explicit[2])) : null;
    return { dueDate, dueLabel };
  }

  const named = dueLabel.match(/\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{1,2})\b/i);
  if (named) {
    const month = MONTHS[named[1].toLowerCase().replace(".", "")];
    if (month) {
      const year = inferYear(month, today);
      return { dueDate: iso(year, month, Number(named[2])), dueLabel };
    }
  }

  const quarter = dueLabel.match(/\bq([1-4])\b/i);
  if (quarter) {
    const year = Number(today.slice(0, 4)) + (Number(quarter[1]) === 1 && Number(today.slice(5, 7)) > 3 ? 1 : 0);
    const endMonth = Number(quarter[1]) * 3;
    const endDay = endMonth === 3 || endMonth === 12 ? 31 : 30;
    return { dueDate: iso(year, endMonth, endDay), dueLabel };
  }

  return { dueDate: null, dueLabel };
}

export function formatDueDisplay(dueDate: string | null, dueLabel: string): string {
  if (dueLabel.trim()) return dueLabel.trim();
  if (!dueDate) return "No date";
  const [year, month, day] = dueDate.split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }).format(
    new Date(Date.UTC(year, month - 1, day)),
  );
}

export function countdownLabel(dueDate: string | null, today = chicagoToday()): string {
  if (!dueDate) return "Add date";
  const delta = daysBetween(today, dueDate);
  if (delta === 0) return "Today";
  if (delta > 0) return `T-${delta}d`;
  return `Overdue ${Math.abs(delta)}d`;
}

export function compareDue(a: string | null, b: string | null): number {
  if (a && b) return a.localeCompare(b);
  if (a) return -1;
  if (b) return 1;
  return 0;
}
