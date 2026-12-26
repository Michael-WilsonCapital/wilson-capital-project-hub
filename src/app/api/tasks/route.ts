import { notifyHubAlert } from "@/lib/alerts";
import { bumpRevision, ensureSeeded } from "@/lib/hub";
import { ensureWorkspace, logActivity } from "@/lib/workspace";
import { parseDueLabel } from "@/lib/dates";
import { sql } from "@/lib/db";
import { isCourtChoice } from "@/lib/types";
import { forbidWrite, json, requireHubViewer } from "@/lib/viewer";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const viewer = await requireHubViewer(request);
  if (!viewer.ok) return viewer.response;
  const blocked = forbidWrite(viewer.role);
  if (blocked) return blocked;
  await ensureSeeded(viewer.scope);
  await ensureWorkspace(viewer.scope);

  const body = (await request.json()) as Record<string, unknown>;
  const title = String(body.title ?? "").trim();
  const projectId = String(body.projectId ?? "").trim();
  const court = String(body.court ?? "Michael");
  if (!title || !projectId || !isCourtChoice(court)) return json({ error: "Title, project, and court are required." }, 400);

  const projects = await sql<{ name: string }>(
    "select name from projects where scope = $1 and id = $2 and archived = false",
    [viewer.scope, projectId],
  );
  if (!projects.length) return json({ error: "Project not found." }, 404);

  const dueDate = typeof body.dueDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.dueDate) ? body.dueDate : null;
  const dueLabel = String(body.dueLabel ?? "").trim() || (dueDate ? "" : parseDueLabel(String(body.due ?? "")).dueLabel);
  const parsed = dueDate ? { dueDate, dueLabel } : parseDueLabel(String(body.due ?? body.dueLabel ?? ""));
  const id = `task-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const critical = body.critical === true || body.priority === "Critical";

  await sql(
    `insert into tasks (
      scope, id, project_id, title, status, critical, due_date, due_label, court, external_party, is_decision,
      source_email_url, source_email_label, comments, direction, notes, updated_at, updated_by, updated_by_sub
    ) values ($1,$2,$3,$4,'open',$5,$6,$7,$8,$9,$10,$11,$12,'[]'::jsonb,$13,$14,$15,$16,$17)`,
    [
      viewer.scope,
      id,
      projectId,
      title,
      critical,
      parsed.dueDate,
      parsed.dueLabel,
      court,
      String(body.externalParty ?? "").trim(),
      Boolean(body.isDecision),
      body.sourceEmailUrl ? String(body.sourceEmailUrl) : null,
      body.sourceEmailLabel ? String(body.sourceEmailLabel) : null,
      body.direction === "Owed to Us" ? "Owed to Us" : "We Owe",
      String(body.notes ?? "").trim(),
      new Date().toISOString(),
      viewer.name,
      viewer.sub,
    ],
  );
  await logActivity(viewer.scope, {
    actor: viewer.name,
    action: body.kind === "note" ? "note_added" : "created",
    projectId,
    projectName: projects[0].name,
    title,
  });
  await bumpRevision(viewer.scope);
  await notifyHubAlert({
    actor: viewer.name,
    actorEmail: viewer.email,
    action: body.kind === "note" ? "note_added" : "added",
    project: projects[0].name,
    title,
    court,
    dueDate: parsed.dueDate ?? parsed.dueLabel,
    critical,
  });
  return json({ id, saved: true });
}
