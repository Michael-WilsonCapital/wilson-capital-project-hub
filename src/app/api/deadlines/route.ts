import { notifyHubAlert } from "@/lib/alerts";
import { bumpRevision, ensureSeeded } from "@/lib/hub";
import { sql } from "@/lib/db";
import { json, requireHubViewer } from "@/lib/viewer";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const viewer = await requireHubViewer(request);
  if (!viewer.ok) return viewer.response;
  await ensureSeeded(viewer.scope);
  const body = (await request.json()) as Record<string, unknown>;
  const title = String(body.title ?? "").trim();
  const projectName = String(body.projectName ?? "").trim();
  if (!title || !projectName) return json({ error: "Title and project are required." }, 400);

  const id = `deadline-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const direction =
    body.direction === "We Owe" || body.direction === "Owed to Us" ? body.direction : "Deadline";
  await sql(
    `insert into deadlines (
      scope, id, project_id, project_name, date_label, window_key, critical, stage, title, court,
      owners, direction, note, status_label, status_tone, done, archived, sort_order, updated_at, updated_by, updated_by_sub
    ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12,$13,$14,$15,false,false,$16,$17,$18,$19)`,
    [
      viewer.scope,
      id,
      body.projectId ? String(body.projectId) : null,
      projectName,
      String(body.date ?? "").trim() || "TBD",
      String(body.window ?? "30d"),
      Boolean(body.critical),
      String(body.stage ?? ""),
      title,
      String(body.court ?? "").trim(),
      JSON.stringify(Array.isArray(body.owners) ? body.owners : []),
      direction,
      String(body.note ?? "").trim(),
      body.critical ? "Critical" : "Scheduled",
      body.critical ? "warning" : null,
      Math.floor(Date.now() / 1000),
      new Date().toISOString(),
      viewer.name,
      viewer.sub,
    ],
  );
  await bumpRevision(viewer.scope);
  await notifyHubAlert({
    actor: viewer.name,
    actorEmail: viewer.email,
    action: "added",
    project: projectName,
    title,
    court: String(body.court ?? "").trim(),
    dueDate: String(body.date ?? "").trim(),
    critical: Boolean(body.critical),
  });
  return json({ id, saved: true });
}
