import { notifyHubAlert } from "@/lib/alerts";
import { bumpRevision, ensureSeeded } from "@/lib/hub";
import { sql } from "@/lib/db";
import { isCourtChoice } from "@/lib/types";
import { json, requireHubViewer } from "@/lib/viewer";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const viewer = await requireHubViewer(request);
  if (!viewer.ok) return viewer.response;
  await ensureSeeded(viewer.scope);

  const body = (await request.json()) as Record<string, unknown>;
  const title = String(body.title ?? "").trim();
  const projectId = String(body.projectId ?? "").trim();
  const court = String(body.court ?? "Michael");
  const direction = body.direction === "Owed to Us" ? "Owed to Us" : "We Owe";
  if (!title || !projectId || !isCourtChoice(court)) {
    return json({ error: "Title, project, and court are required." }, 400);
  }

  const projects = await sql<{ id: string; name: string }>(
    "select id, name from projects where scope = $1 and id = $2 and archived = false",
    [viewer.scope, projectId],
  );
  if (!projects.length) return json({ error: "Project not found." }, 404);

  const id = `pending-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const now = new Date().toISOString();
  await sql(
    `insert into pending_items (
      scope, id, project_id, title, due, direction, court, court_label, notes, priority,
      overdue, due_in_7d, due_in_30d, critical, done, archived, sort_order, updated_at, updated_by, updated_by_sub
    ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,false,false,false,$11,false,false,$12,$13,$14,$15)`,
    [
      viewer.scope,
      id,
      projectId,
      title,
      String(body.due ?? "").trim(),
      direction,
      court,
      court,
      String(body.notes ?? "").trim(),
      body.critical === true || body.priority === "Critical" ? "Critical" : "Normal",
      body.critical === true || body.priority === "Critical",
      Math.floor(Date.now() / 1000),
      now,
      viewer.name,
      viewer.sub,
    ],
  );
  await bumpRevision(viewer.scope);
  await notifyHubAlert({
    actor: viewer.name,
    actorEmail: viewer.email,
    action: body.kind === "note" ? "note_added" : "added",
    project: projects[0].name,
    title,
    court,
    dueDate: String(body.due ?? "").trim(),
    critical: body.critical === true || body.priority === "Critical",
  });
  return json({ id, saved: true });
}
