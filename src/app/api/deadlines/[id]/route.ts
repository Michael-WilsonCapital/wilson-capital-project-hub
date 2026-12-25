import { notifyHubAlert } from "@/lib/alerts";
import { bumpRevision, ensureSeeded } from "@/lib/hub";
import { sql } from "@/lib/db";
import { json, requireHubViewer } from "@/lib/viewer";

export const dynamic = "force-dynamic";

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const viewer = await requireHubViewer(request);
  if (!viewer.ok) return viewer.response;
  await ensureSeeded(viewer.scope);
  const { id } = await context.params;
  const body = (await request.json()) as Record<string, unknown>;
  const existing = await sql<Record<string, unknown>>(
    "select * from deadlines where scope = $1 and id = $2 and archived = false",
    [viewer.scope, id],
  );
  if (!existing.length) return json({ error: "Deadline not found." }, 404);
  const row = existing[0];
  const direction =
    body.direction === "We Owe" || body.direction === "Owed to Us" || body.direction === "Deadline"
      ? body.direction
      : String(row.direction);

  await sql(
    `update deadlines set
      project_id = $3, project_name = $4, date_label = $5, window_key = $6, critical = $7, stage = $8,
      title = $9, court = $10, direction = $11, note = $12, status_label = $13, done = $14,
      updated_at = $15, updated_by = $16, updated_by_sub = $17
     where scope = $1 and id = $2`,
    [
      viewer.scope,
      id,
      body.projectId !== undefined ? (body.projectId ? String(body.projectId) : null) : row.project_id,
      body.projectName !== undefined ? String(body.projectName) : String(row.project_name),
      body.date !== undefined ? String(body.date) : String(row.date_label ?? ""),
      body.window !== undefined ? String(body.window) : String(row.window_key ?? "30d"),
      body.critical !== undefined ? Boolean(body.critical) : Boolean(row.critical),
      body.stage !== undefined ? String(body.stage) : String(row.stage ?? ""),
      body.title !== undefined ? String(body.title).trim() || String(row.title) : String(row.title),
      body.court !== undefined ? String(body.court) : String(row.court ?? ""),
      direction,
      body.note !== undefined ? String(body.note) : String(row.note ?? ""),
      body.statusLabel !== undefined ? String(body.statusLabel) : row.status_label,
      body.done !== undefined ? Boolean(body.done) : Boolean(row.done),
      new Date().toISOString(),
      viewer.name,
      viewer.sub,
    ],
  );
  await bumpRevision(viewer.scope);
  const nextCourt = body.court !== undefined ? String(body.court) : String(row.court ?? "");
  const nextDone = body.done !== undefined ? Boolean(body.done) : Boolean(row.done);
  await notifyHubAlert({
    actor: viewer.name,
    actorEmail: viewer.email,
    action: nextDone && !Boolean(row.done) ? "checked_off" : nextCourt !== String(row.court ?? "") ? "court_changed" : "updated",
    project: body.projectName !== undefined ? String(body.projectName) : String(row.project_name ?? ""),
    title: body.title !== undefined ? String(body.title).trim() || String(row.title) : String(row.title ?? ""),
    court: nextCourt,
    dueDate: body.date !== undefined ? String(body.date) : String(row.date_label ?? ""),
    critical: body.critical !== undefined ? Boolean(body.critical) : Boolean(row.critical),
  });
  return json({ saved: true });
}

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  const viewer = await requireHubViewer(request);
  if (!viewer.ok) return viewer.response;
  await ensureSeeded(viewer.scope);
  const { id } = await context.params;
  const existing = await sql<Record<string, unknown>>(
    "select * from deadlines where scope = $1 and id = $2",
    [viewer.scope, id],
  );
  await sql(
    `update deadlines set archived = true, updated_at = $3, updated_by = $4, updated_by_sub = $5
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
      dueDate: String(row.date_label ?? ""),
      critical: Boolean(row.critical),
    });
  }
  return json({ saved: true });
}
