import { PATCH as patchTask } from "../../tasks/[id]/route";
import { bumpRevision, ensureSeeded } from "@/lib/hub";
import { ensureWorkspace, logActivity } from "@/lib/workspace";
import { sql } from "@/lib/db";
import { forbidWrite, json, requireHubViewer } from "@/lib/viewer";

export const dynamic = "force-dynamic";

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  return patchTask(request, context);
}

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  const viewer = await requireHubViewer(request);
  if (!viewer.ok) return viewer.response;
  const blocked = forbidWrite(viewer.role);
  if (blocked) return blocked;
  await ensureSeeded(viewer.scope);
  await ensureWorkspace(viewer.scope);
  const { id } = await context.params;
  const existing = await sql<Record<string, unknown>>("select * from tasks where scope = $1 and id = $2", [viewer.scope, id]);
  if (!existing.length) return json({ error: "Task not found." }, 404);
  await sql(
    `update tasks set status = 'archived', archived_at = $3, archived_by = $4, updated_at = $3, updated_by = $4, updated_by_sub = $5
     where scope = $1 and id = $2`,
    [viewer.scope, id, new Date().toISOString(), viewer.name, viewer.sub],
  );
  await logActivity(viewer.scope, {
    actor: viewer.name,
    action: "archived",
    projectId: String(existing[0].project_id),
    title: String(existing[0].title),
  });
  await bumpRevision(viewer.scope);
  return json({ saved: true });
}
