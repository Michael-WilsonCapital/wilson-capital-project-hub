import { ensureSeeded, readSnapshot } from "@/lib/hub";
import { ensureWorkspace } from "@/lib/workspace";
import { requireHubViewer } from "@/lib/viewer";

export const dynamic = "force-dynamic";

function stamp(date: string): string {
  return date.replace(/-/g, "");
}

export async function GET(request: Request) {
  const viewer = await requireHubViewer(request);
  if (!viewer.ok) return viewer.response;
  await ensureSeeded(viewer.scope);
  await ensureWorkspace(viewer.scope);
  const hub = await readSnapshot(viewer.scope, viewer.viewer);
  const projectId = new URL(request.url).searchParams.get("projectId");
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Wilson Capital//Project Hub//EN", "CALSCALE:GREGORIAN"];
  for (const task of hub.tasks) {
    if (!task.dueDate || (projectId && task.projectId !== projectId)) continue;
    lines.push("BEGIN:VEVENT", `UID:${task.id}@wilson-capital-hub`, `DTSTART;VALUE=DATE:${stamp(task.dueDate)}`, `SUMMARY:${escapeText(`${task.projectName}: ${task.title}`)}`, "END:VEVENT");
  }
  for (const item of hub.milestones) {
    if (!item.dueDate || (projectId && item.projectId !== projectId)) continue;
    lines.push("BEGIN:VEVENT", `UID:${item.id}@wilson-capital-hub`, `DTSTART;VALUE=DATE:${stamp(item.dueDate)}`, `SUMMARY:${escapeText(`${item.projectName}: ${item.title}`)}`, "END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return new Response(lines.join("\r\n"), {
    headers: {
      "content-type": "text/calendar; charset=utf-8",
      "content-disposition": "attachment; filename=wilson-capital-hub.ics",
      "cache-control": "private, no-store",
    },
  });
}

function escapeText(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/,/g, "\\,").replace(/;/g, "\\;");
}
