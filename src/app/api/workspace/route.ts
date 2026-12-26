import { bumpRevision, ensureSeeded } from "@/lib/hub";
import { ensureWorkspace, logActivity } from "@/lib/workspace";
import { parseDueLabel } from "@/lib/dates";
import { sql } from "@/lib/db";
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
  const kind = String(body.kind ?? "");
  const now = new Date().toISOString();

  if (kind === "milestone") {
    const parsed = parseDueLabel(String(body.dueLabel ?? body.dueDate ?? ""));
    const dueDate = typeof body.dueDate === "string" && body.dueDate ? body.dueDate : parsed.dueDate;
    const id = `ms-${Date.now()}`;
    await sql(
      `insert into milestones (scope, id, project_id, kind, title, due_date, due_label, notes, updated_at, updated_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [viewer.scope, id, String(body.projectId), String(body.milestoneKind ?? "Feasibility"), String(body.title ?? "").trim(), dueDate, String(body.dueLabel ?? parsed.dueLabel), String(body.notes ?? ""), now, viewer.name],
    );
    await logActivity(viewer.scope, { actor: viewer.name, action: "milestone_updated", projectId: String(body.projectId), title: String(body.title ?? "") });
  } else if (kind === "draw") {
    const id = `draw-${Date.now()}`;
    await sql(
      `insert into draws (scope, id, project_id, kind, label, vendor, amount, status, submitted_on, funded_on, notes, updated_at, updated_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
      [viewer.scope, id, String(body.projectId), String(body.drawKind ?? "Lender Draw"), String(body.label ?? "").trim(), String(body.vendor ?? ""), String(body.amount ?? ""), String(body.status ?? "Submitted"), String(body.submittedOn ?? ""), String(body.fundedOn ?? ""), String(body.notes ?? ""), now, viewer.name],
    );
    await logActivity(viewer.scope, { actor: viewer.name, action: "draw_updated", projectId: String(body.projectId), title: String(body.label ?? "") });
  } else if (kind === "budget") {
    await sql(
      `insert into budgets (scope, project_id, budget, actual, updated_at, updated_by)
       values ($1,$2,$3,$4,$5,$6)
       on conflict (scope, project_id) do update set budget = excluded.budget, actual = excluded.actual, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
      [viewer.scope, String(body.projectId), String(body.budget ?? ""), String(body.actual ?? ""), now, viewer.name],
    );
    await logActivity(viewer.scope, { actor: viewer.name, action: "budget_updated", projectId: String(body.projectId), title: "Budget" });
  } else if (kind === "contact") {
    const id = `ct-${Date.now()}`;
    await sql(
      `insert into contacts (scope, id, name, firm, role, category, email, phone, project_ids, updated_at, updated_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11)`,
      [viewer.scope, id, String(body.name ?? "").trim(), String(body.firm ?? ""), String(body.role ?? ""), String(body.category ?? "Brokers / Consultants"), String(body.email ?? ""), String(body.phone ?? ""), JSON.stringify(Array.isArray(body.projectIds) ? body.projectIds : []), now, viewer.name],
    );
  } else if (kind === "entitlement") {
    const parsed = parseDueLabel(String(body.targetLabel ?? ""));
    const id = `en-${Date.now()}`;
    await sql(
      `insert into entitlements (scope, id, project_id, kind, agency, status, target_date, target_label, notes, updated_at, updated_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [viewer.scope, id, String(body.projectId), String(body.entitlementKind ?? "Site Plan"), String(body.agency ?? ""), String(body.status ?? "Not Started"), parsed.dueDate, parsed.dueLabel, String(body.notes ?? ""), now, viewer.name],
    );
  } else if (kind === "pursuit") {
    await sql("update pursuits set status = $3, next_step = $4, updated_at = $5, updated_by = $6 where scope = $1 and id = $2", [
      viewer.scope,
      String(body.id),
      String(body.status ?? "Under Review"),
      String(body.nextStep ?? ""),
      now,
      viewer.name,
    ]);
  } else if (kind === "role") {
    if (viewer.role !== "Admin") return json({ error: "Only an admin can change access." }, 403);
    const email = String(body.email ?? "").trim().toLowerCase();
    const role = String(body.role ?? "");
    if (!email || !["Admin", "Editor", "Partner"].includes(role)) return json({ error: "Email and role are required." }, 400);
    await sql(
      `insert into hub_roles (scope, email, role, updated_at, updated_by) values ($1,$2,$3,$4,$5)
       on conflict (scope, email) do update set role = excluded.role, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
      [viewer.scope, email, role, now, viewer.name],
    );
  } else if (kind === "restore-task") {
    await sql("update tasks set status = 'open', archived_at = null, archived_by = null, updated_at = $3, updated_by = $4 where scope = $1 and id = $2", [
      viewer.scope,
      String(body.id),
      now,
      viewer.name,
    ]);
    await logActivity(viewer.scope, { actor: viewer.name, action: "restored", title: String(body.title ?? "Task") });
  } else if (kind === "restore-project") {
    await sql("update projects set archived = false, archived_at = null, archived_by = null, updated_at = $3, updated_by = $4 where scope = $1 and id = $2", [
      viewer.scope,
      String(body.id),
      now,
      viewer.name,
    ]);
    await logActivity(viewer.scope, { actor: viewer.name, action: "restored", projectId: String(body.id), title: String(body.title ?? "Project") });
  } else if (kind === "archive-project") {
    await sql("update projects set archived = true, archived_at = $3, archived_by = $4, updated_at = $3, updated_by = $4 where scope = $1 and id = $2", [
      viewer.scope,
      String(body.id),
      now,
      viewer.name,
    ]);
    await logActivity(viewer.scope, { actor: viewer.name, action: "archived", projectId: String(body.id), title: String(body.title ?? "Project") });
  } else if (kind === "promote-pursuit") {
    const pursuit = await sql<Record<string, unknown>>("select * from pursuits where scope = $1 and id = $2", [viewer.scope, String(body.id)]);
    if (!pursuit[0]) return json({ error: "Pursuit not found." }, 404);
    const id = `pursuit-${String(pursuit[0].id)}`;
    await sql(
      `insert into projects (scope, id, name, location, stage, scale, next_milestone, milestone_target, budget_spent, last_updated, status, sort_order, updated_by)
       values ($1,$2,$3,$4,'Underwriting',$5,$6,'TBD','Underwriting',$7,$8,999,$9)
       on conflict do nothing`,
      [viewer.scope, id, String(pursuit[0].name), String(pursuit[0].location), String(pursuit[0].scale), String(pursuit[0].next_step || "Not set"), new Date().toLocaleDateString("en-US", { timeZone: "America/Chicago" }), String(pursuit[0].summary), viewer.name],
    );
    await sql("update pursuits set archived = true, status = 'Go', updated_at = $3, updated_by = $4 where scope = $1 and id = $2", [viewer.scope, String(body.id), now, viewer.name]);
    await logActivity(viewer.scope, { actor: viewer.name, action: "promoted", projectId: id, title: String(pursuit[0].name) });
  } else {
    return json({ error: "Unknown workspace action." }, 400);
  }

  await bumpRevision(viewer.scope);
  return json({ saved: true });
}
