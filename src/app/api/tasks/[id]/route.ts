import { notifyHubAlert } from "@/lib/alerts";
import { bumpRevision, ensureSeeded } from "@/lib/hub";
import { ensureWorkspace, logActivity } from "@/lib/workspace";
import { parseDueLabel } from "@/lib/dates";
import { sql } from "@/lib/db";
import { isCourtChoice } from "@/lib/types";
import { forbidWrite, json, requireHubViewer } from "@/lib/viewer";
import { safeHttpsUrl } from "@/lib/urls";

export const dynamic = "force-dynamic";

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const viewer = await requireHubViewer(request);
  if (!viewer.ok) return viewer.response;
  const blocked = forbidWrite(viewer.role);
  if (blocked) return blocked;
  await ensureSeeded(viewer.scope);
  await ensureWorkspace(viewer.scope);
  const { id } = await context.params;
  const body = (await request.json()) as Record<string, unknown>;
  const existing = await sql<Record<string, unknown>>("select * from tasks where scope = $1 and id = $2", [viewer.scope, id]);
  if (!existing.length) return json({ error: "Task not found." }, 404);
  const row = existing[0];

  const court = body.court !== undefined ? String(body.court) : String(row.court);
  if (!isCourtChoice(court)) return json({ error: "Unknown court." }, 400);
  const title = body.title !== undefined ? String(body.title).trim() || String(row.title) : String(row.title);
  const projectId = body.projectId !== undefined ? String(body.projectId) : String(row.project_id);
  const dueDate =
    body.dueDate !== undefined
      ? body.dueDate
        ? String(body.dueDate).slice(0, 10)
        : null
      : row.due_date
        ? String(row.due_date).slice(0, 10)
        : null;
  const dueLabel = body.dueLabel !== undefined ? String(body.dueLabel) : String(row.due_label ?? "");
  const parsed = body.due !== undefined && body.dueDate === undefined ? parseDueLabel(String(body.due)) : { dueDate, dueLabel };
  const status =
    body.status === "open" || body.status === "done" || body.status === "archived"
      ? body.status
      : body.done === true
        ? "done"
        : body.done === false
          ? "open"
          : String(row.status);
  const critical = body.critical !== undefined ? Boolean(body.critical) : Boolean(row.critical);
  const comments = body.comment
    ? [
        ...(Array.isArray(row.comments) ? row.comments : []),
        {
          id: `c-${Date.now()}`,
          author: viewer.name,
          text: String(body.comment).trim(),
          createdAt: new Date().toISOString(),
        },
      ]
    : row.comments;
  const sourceEmailUrl =
    body.sourceEmailUrl !== undefined ? (body.sourceEmailUrl ? safeHttpsUrl(body.sourceEmailUrl) : null) : row.source_email_url;
  if (body.sourceEmailUrl && !sourceEmailUrl) return json({ error: "Source links must be https addresses." }, 400);

  await sql(
    `update tasks set
      project_id = $3, title = $4, status = $5, critical = $6, due_date = $7, due_label = $8, court = $9,
      external_party = $10, is_decision = $11, source_email_url = $12, source_email_label = $13, comments = $14::jsonb,
      direction = $15, notes = $16, updated_at = $17, updated_by = $18, updated_by_sub = $19,
      archived_at = $20, archived_by = $21
     where scope = $1 and id = $2`,
    [
      viewer.scope,
      id,
      projectId,
      title,
      status,
      critical,
      parsed.dueDate,
      parsed.dueLabel,
      court,
      body.externalParty !== undefined ? String(body.externalParty) : String(row.external_party ?? ""),
      body.isDecision !== undefined ? Boolean(body.isDecision) : Boolean(row.is_decision),
      sourceEmailUrl,
      body.sourceEmailLabel !== undefined ? String(body.sourceEmailLabel) : row.source_email_label,
      JSON.stringify(comments ?? []),
      body.direction === "Owed to Us" || body.direction === "We Owe" ? body.direction : String(row.direction),
      body.notes !== undefined ? String(body.notes) : String(row.notes ?? ""),
      new Date().toISOString(),
      viewer.name,
      viewer.sub,
      status === "archived" ? new Date().toISOString() : null,
      status === "archived" ? viewer.name : null,
    ],
  );

  const projects = await sql<{ name: string }>("select name from projects where scope = $1 and id = $2", [viewer.scope, projectId]);
  const action =
    status === "archived"
      ? "archived"
      : status === "done" && String(row.status) !== "done"
        ? "checked_off"
        : court !== String(row.court)
          ? "court_changed"
          : body.comment
            ? "commented"
            : critical !== Boolean(row.critical)
              ? "critical_toggled"
              : "updated";
  await logActivity(viewer.scope, {
    actor: viewer.name,
    action,
    projectId,
    projectName: projects[0]?.name ?? "",
    title,
  });
  await bumpRevision(viewer.scope);
  await notifyHubAlert({
    actor: viewer.name,
    actorEmail: viewer.email,
    action: action === "checked_off" ? "checked_off" : action === "court_changed" ? "court_changed" : "updated",
    project: projects[0]?.name ?? "",
    title,
    court,
    dueDate: parsed.dueDate ?? parsed.dueLabel,
    critical,
  });
  return json({ saved: true });
}

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  const viewer = await requireHubViewer(request);
  if (!viewer.ok) return viewer.response;
  if (viewer.role !== "Admin") return json({ error: "Only an admin can permanently delete a task." }, 403);
  await ensureSeeded(viewer.scope);
  const { id } = await context.params;
  const url = new URL(request.url);
  if (url.searchParams.get("permanent") !== "1") return json({ error: "Permanent delete needs an explicit confirmation." }, 400);
  await sql("delete from tasks where scope = $1 and id = $2 and status = 'archived'", [viewer.scope, id]);
  await bumpRevision(viewer.scope);
  return json({ saved: true });
}
