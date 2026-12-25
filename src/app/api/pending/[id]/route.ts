import { notifyHubAlert } from "@/lib/alerts";
import { bumpRevision, ensureSeeded } from "@/lib/hub";
import { sql } from "@/lib/db";
import { isCourtChoice } from "@/lib/types";
import { json, requireHubViewer } from "@/lib/viewer";

export const dynamic = "force-dynamic";

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const viewer = await requireHubViewer(request);
  if (!viewer.ok) return viewer.response;
  await ensureSeeded(viewer.scope);
  const { id } = await context.params;
  const body = (await request.json()) as Record<string, unknown>;

  const existing = await sql<Record<string, unknown>>(
    "select * from pending_items where scope = $1 and id = $2 and archived = false",
    [viewer.scope, id],
  );
  if (!existing.length) return json({ error: "Item not found." }, 404);
  const row = existing[0];

  const court = body.court !== undefined ? String(body.court) : String(row.court);
  if (!isCourtChoice(court)) return json({ error: "Unknown court." }, 400);
  const direction =
    body.direction === "Owed to Us" || body.direction === "We Owe"
      ? body.direction
      : String(row.direction);
  const priority = body.priority !== undefined ? String(body.priority) : String(row.priority);
  const critical =
    body.critical !== undefined
      ? Boolean(body.critical)
      : body.priority !== undefined
        ? priority === "Critical"
        : Boolean(row.critical) || priority === "Critical";
  const nextPriority = critical ? "Critical" : body.priority !== undefined ? (priority === "Critical" ? "Normal" : priority) : String(row.priority) === "Critical" ? "Normal" : priority;
  const projectId = body.projectId !== undefined ? String(body.projectId) : String(row.project_id);
  const title = body.title !== undefined ? String(body.title).trim() || String(row.title) : String(row.title);
  const due = body.due !== undefined ? String(body.due) : String(row.due ?? "");
  const done = body.done !== undefined ? Boolean(body.done) : Boolean(row.done);
  const projects = await sql<{ name: string }>(
    "select name from projects where scope = $1 and id = $2",
    [viewer.scope, projectId],
  );

  await sql(
    `update pending_items set
      project_id = $3, title = $4, due = $5, direction = $6, court = $7, court_label = $8, notes = $9,
      priority = $10, critical = $11, overdue = $12, due_in_7d = $13, due_in_30d = $14, done = $15,
      updated_at = $16, updated_by = $17, updated_by_sub = $18
     where scope = $1 and id = $2`,
    [
      viewer.scope,
      id,
      projectId,
      title,
      due,
      direction,
      court,
      body.courtLabel !== undefined ? String(body.courtLabel) : String(row.court_label ?? court),
      body.notes !== undefined ? String(body.notes) : String(row.notes ?? ""),
      nextPriority === "Critical" ? "Critical" : "Normal",
      critical,
      body.overdue !== undefined ? Boolean(body.overdue) : Boolean(row.overdue),
      body.dueIn7d !== undefined ? Boolean(body.dueIn7d) : Boolean(row.due_in_7d),
      body.dueIn30d !== undefined ? Boolean(body.dueIn30d) : Boolean(row.due_in_30d),
      done,
      new Date().toISOString(),
      viewer.name,
      viewer.sub,
    ],
  );
  await bumpRevision(viewer.scope);
  const action =
    body.done !== undefined && Boolean(body.done) && !Boolean(row.done)
      ? "checked_off"
      : body.court !== undefined && court !== String(row.court)
        ? "court_changed"
        : "updated";
  await notifyHubAlert({
    actor: viewer.name,
    actorEmail: viewer.email,
    action,
    project: projects[0]?.name ?? "",
    title,
    court,
    dueDate: due,
    critical,
  });
  return json({ saved: true });
}

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  const viewer = await requireHubViewer(request);
  if (!viewer.ok) return viewer.response;
  await ensureSeeded(viewer.scope);
  const { id } = await context.params;
  const existing = await sql<Record<string, unknown>>(
    "select pending_items.*, projects.name as project_name from pending_items left join projects on projects.scope = pending_items.scope and projects.id = pending_items.project_id where pending_items.scope = $1 and pending_items.id = $2",
    [viewer.scope, id],
  );
  await sql(
    `update pending_items set archived = true, updated_at = $3, updated_by = $4, updated_by_sub = $5
     where scope = $1 and id = $2`,
    [viewer.scope, id, new Date().toISOString(), viewer.name, viewer.sub],
  );
  await bumpRevision(viewer.scope);
  const row = existing[0];
  if (row) {
    await notifyHubAlert({
      actor: viewer.name,
      actorEmail: viewer.email,
      action: "updated",
      project: String(row.project_name ?? ""),
      title: String(row.title ?? ""),
      court: String(row.court ?? ""),
      dueDate: String(row.due ?? ""),
      critical: Boolean(row.critical),
    });
  }
  return json({ saved: true });
}
