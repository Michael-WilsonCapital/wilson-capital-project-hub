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

export function formatRelative(value: string): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const delta = Date.now() - date.getTime();
  const minutes = Math.round(delta / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} hr ago`;
  const days = Math.round(hours / 24);
  if (days < 7) return `${days} day${days === 1 ? "" : "s"} ago`;
  return formatCt(value);
}

export function formatStamp(updatedBy: string | undefined, updatedAt: string): string {
  const who = updatedBy?.trim() || "Daily Sync";
  const when = formatRelative(updatedAt) || formatCt(updatedAt);
  return when ? `Updated by ${who} · ${when}` : `Updated by ${who}`;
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
