import { notifyHubAlert } from "@/lib/alerts";
import { bumpRevision, ensureSeeded, slugify } from "@/lib/hub";
import { sql } from "@/lib/db";
import { isStage } from "@/lib/types";
import { safeHttpsUrl } from "@/lib/urls";
import { forbidWrite, json, requireHubViewer } from "@/lib/viewer";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const viewer = await requireHubViewer(request);
  if (!viewer.ok) return viewer.response;
  const blocked = forbidWrite(viewer.role);
  if (blocked) return blocked;
  await ensureSeeded(viewer.scope);
  const body = (await request.json()) as Record<string, unknown>;
  const name = String(body.name ?? "").trim();
  const stage = String(body.stage ?? "Underwriting");
  if (!name || !isStage(stage)) return json({ error: "Project name and stage are required." }, 400);
  if (body.dataRoom && !safeHttpsUrl(body.dataRoom)) {
    return json({ error: "Data room links must be https addresses." }, 400);
  }

  let id = slugify(name);
  const taken = await sql<{ id: string }>("select id from projects where scope = $1 and id = $2", [
    viewer.scope,
    id,
  ]);
  if (taken.length) id = `${id}-${Date.now().toString(36)}`;

  await sql(
    `insert into projects (
      scope, id, name, location, stage, scale, next_milestone, milestone_target, budget_spent,
      last_updated, data_room, status, needs_confirmation, contacts, notes, image_src, image_alt,
      image_fit, sort_order, archived, updated_at, updated_by, updated_by_sub
    ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'[]'::jsonb,$13,$14,null,null,'cover',$15,false,$16,$17,$18)`,
    [
      viewer.scope,
      id,
      name,
      String(body.location ?? "").trim(),
      stage,
      String(body.scale ?? "").trim(),
      String(body.nextMilestone ?? "Not set").trim() || "Not set",
      String(body.milestoneTarget ?? "TBD").trim() || "TBD",
      String(body.budgetSpent ?? "Not tracked in Hub").trim(),
      new Date().toLocaleDateString("en-US", { timeZone: "America/Chicago", month: "short", day: "numeric", year: "numeric" }),
      body.dataRoom ? safeHttpsUrl(body.dataRoom) : null,
      String(body.status ?? "").trim() || "Newly added project.",
      String(body.contacts ?? "").trim(),
      String(body.notes ?? "").trim(),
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
    project: name,
    title: name,
    court: "",
    dueDate: "",
  });
  return json({ id, saved: true });
}
