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
    "select * from contracts where scope = $1 and id = $2 and archived = false",
    [viewer.scope, id],
  );
  if (!existing.length) return json({ error: "Contract not found." }, 404);
  const row = existing[0];
  const projectId = body.projectId !== undefined ? String(body.projectId) : String(row.project_id);
  let projectName = body.projectName !== undefined ? String(body.projectName) : String(row.project_name);
  if (body.projectId !== undefined) {
    const projects = await sql<{ name: string }>(
      "select name from projects where scope = $1 and id = $2",
      [viewer.scope, projectId],
    );
    if (projects[0]) projectName = projects[0].name;
  }

  await sql(
    `update contracts set
      project_id = $3, project_name = $4, category = $5, name = $6, counterparty = $7, terms = $8,
      deadline = $9, status = $10, updated_at = $11, updated_by = $12, updated_by_sub = $13
     where scope = $1 and id = $2`,
    [
      viewer.scope,
      id,
      projectId,
      projectName,
      body.category !== undefined ? String(body.category) : String(row.category),
      body.name !== undefined ? String(body.name).trim() || String(row.name) : String(row.name),
      body.counterparty !== undefined ? String(body.counterparty) : String(row.counterparty ?? ""),
      body.terms !== undefined ? String(body.terms) : String(row.terms ?? ""),
      body.deadline !== undefined ? String(body.deadline) : String(row.deadline ?? ""),
      body.status !== undefined ? String(body.status) : String(row.status ?? ""),
      new Date().toISOString(),
      viewer.name,
      viewer.sub,
    ],
  );
  await bumpRevision(viewer.scope);
  await notifyHubAlert({
    actor: viewer.name,
    actorEmail: viewer.email,
    action: "updated",
    project: projectName,
    title: body.name !== undefined ? String(body.name).trim() || String(row.name) : String(row.name ?? ""),
    court: "",
    dueDate: body.deadline !== undefined ? String(body.deadline) : String(row.deadline ?? ""),
  });
  return json({ saved: true });
}

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  const viewer = await requireHubViewer(request);
  if (!viewer.ok) return viewer.response;
  await ensureSeeded(viewer.scope);
  const { id } = await context.params;
  const existing = await sql<Record<string, unknown>>(
    "select * from contracts where scope = $1 and id = $2",
    [viewer.scope, id],
  );
  await sql(
    `update contracts set archived = true, updated_at = $3, updated_by = $4, updated_by_sub = $5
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
      title: String(row.name ?? ""),
      court: "",
      dueDate: String(row.deadline ?? ""),
    });
  }
  return json({ saved: true });
}
