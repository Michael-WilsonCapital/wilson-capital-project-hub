export function formatCt(value: string): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return (
    new Intl.DateTimeFormat("en-US", {
      timeZone: "America/Chicago",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    }).format(date) + " CT"
  );
}

export function courtLabel(court: string): string {
  if (
    court === "MUD Legal" ||
    court === "Developer Legal" ||
    court === "MUD Engineer" ||
    court === "Developer Engineer"
  ) {
    return court;
  }
  return `${court}'s court`;
}
