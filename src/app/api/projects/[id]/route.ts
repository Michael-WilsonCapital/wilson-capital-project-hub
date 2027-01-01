import { notifyHubAlert } from "@/lib/alerts";
import { bumpRevision, ensureSeeded } from "@/lib/hub";
import { sql } from "@/lib/db";
import { isStage } from "@/lib/types";
import { safeHttpsUrl } from "@/lib/urls";
import { forbidWrite, json, requireHubViewer } from "@/lib/viewer";

export const dynamic = "force-dynamic";

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const viewer = await requireHubViewer(request);
  if (!viewer.ok) return viewer.response;
  const blocked = forbidWrite(viewer.role);
  if (blocked) return blocked;
  await ensureSeeded(viewer.scope);
  const { id } = await context.params;
  const body = (await request.json()) as Record<string, unknown>;
  const existing = await sql<Record<string, unknown>>(
    "select * from projects where scope = $1 and id = $2 and archived = false",
    [viewer.scope, id],
  );
  if (!existing.length) return json({ error: "Project not found." }, 404);
  const row = existing[0];
  const stage = body.stage !== undefined ? String(body.stage) : String(row.stage);
  if (!isStage(stage)) return json({ error: "Unknown stage." }, 400);
  if (body.dataRoom !== undefined && body.dataRoom && !safeHttpsUrl(body.dataRoom)) {
    return json({ error: "Data room links must be https addresses." }, 400);
  }

  const needs =
    body.needsConfirmation !== undefined
      ? Array.isArray(body.needsConfirmation)
        ? body.needsConfirmation.map(String)
        : String(body.needsConfirmation)
            .split("\n")
            .map((line) => line.trim())
            .filter(Boolean)
      : undefined;

  await sql(
    `update projects set
      name = $3, location = $4, stage = $5, scale = $6, next_milestone = $7, milestone_target = $8,
      budget_spent = $9, status = $10, needs_confirmation = coalesce($11::jsonb, needs_confirmation),
      contacts = $12, notes = $13, data_room = $14, last_updated = $15,
      updated_at = $16, updated_by = $17, updated_by_sub = $18
     where scope = $1 and id = $2`,
    [
      viewer.scope,
      id,
      body.name !== undefined ? String(body.name).trim() || String(row.name) : String(row.name),
      body.location !== undefined ? String(body.location) : String(row.location ?? ""),
      stage,
      body.scale !== undefined ? String(body.scale) : String(row.scale ?? ""),
      body.nextMilestone !== undefined ? String(body.nextMilestone) : String(row.next_milestone ?? ""),
      body.milestoneTarget !== undefined ? String(body.milestoneTarget) : String(row.milestone_target ?? ""),
      body.budgetSpent !== undefined ? String(body.budgetSpent) : String(row.budget_spent ?? ""),
      body.status !== undefined ? String(body.status) : String(row.status ?? ""),
      needs ? JSON.stringify(needs) : null,
      body.contacts !== undefined ? String(body.contacts) : String(row.contacts ?? ""),
      body.notes !== undefined ? String(body.notes) : String(row.notes ?? ""),
      body.dataRoom !== undefined ? (body.dataRoom ? safeHttpsUrl(body.dataRoom) : null) : row.data_room,
      new Date().toLocaleDateString("en-US", {
        timeZone: "America/Chicago",
        month: "short",
        day: "numeric",
        year: "numeric",
      }),
      new Date().toISOString(),
      viewer.name,
      viewer.sub,
    ],
  );

  if (body.name !== undefined) {
    await sql("update contracts set project_name = $3 where scope = $1 and project_id = $2", [
      viewer.scope,
      id,
      String(body.name).trim() || String(row.name),
    ]);
  }

  await bumpRevision(viewer.scope);
  await notifyHubAlert({
    actor: viewer.name,
    actorEmail: viewer.email,
    action: "updated",
    project: body.name !== undefined ? String(body.name).trim() || String(row.name) : String(row.name ?? ""),
    title: body.name !== undefined ? String(body.name).trim() || String(row.name) : String(row.name ?? ""),
    court: "",
    dueDate: body.milestoneTarget !== undefined ? String(body.milestoneTarget) : String(row.milestone_target ?? ""),
  });
  return json({ saved: true });
}

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  const viewer = await requireHubViewer(request);
  if (!viewer.ok) return viewer.response;
  const blocked = forbidWrite(viewer.role);
  if (blocked) return blocked;
  await ensureSeeded(viewer.scope);
  const { id } = await context.params;
  const existing = await sql<{ name: string }>(
    "select name from projects where scope = $1 and id = $2",
    [viewer.scope, id],
  );
  await sql(
    `update projects set archived = true, updated_at = $3, updated_by = $4, updated_by_sub = $5
     where scope = $1 and id = $2`,
    [viewer.scope, id, new Date().toISOString(), viewer.name, viewer.sub],
  );
  await bumpRevision(viewer.scope);
  if (existing[0]) {
    await notifyHubAlert({
      actor: viewer.name,
      actorEmail: viewer.email,
      action: "updated",
      project: existing[0].name,
      title: existing[0].name,
      court: "",
      dueDate: "",
    });
  }
  return json({ saved: true });
}
