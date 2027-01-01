import { notifyHubAlert } from "@/lib/alerts";
import { bumpRevision, ensureSeeded } from "@/lib/hub";
import { sql } from "@/lib/db";
import { json, requireHubViewer } from "@/lib/viewer";

export const dynamic = "force-dynamic";

const CATEGORIES = new Set([
  "PSA & Builder",
  "SH 130 & Infra",
  "MUD & Utility",
  "Land & Leases",
  "Construction & Design",
]);

export async function POST(request: Request) {
  const viewer = await requireHubViewer(request);
  if (!viewer.ok) return viewer.response;
  await ensureSeeded(viewer.scope);
  const body = (await request.json()) as Record<string, unknown>;
  const name = String(body.name ?? "").trim();
  const projectId = String(body.projectId ?? "").trim();
  const category = String(body.category ?? "Construction & Design");
  if (!name || !projectId || !CATEGORIES.has(category)) {
    return json({ error: "Name, project, and category are required." }, 400);
  }
  const projects = await sql<{ name: string }>(
    "select name from projects where scope = $1 and id = $2 and archived = false",
    [viewer.scope, projectId],
  );
  if (!projects.length) return json({ error: "Project not found." }, 404);

  const id = `contract-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  await sql(
    `insert into contracts (
      scope, id, project_id, project_name, category, name, counterparty, terms, deadline, status,
      tone, archived, sort_order, updated_at, updated_by, updated_by_sub
    ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,false,$12,$13,$14,$15)`,
    [
      viewer.scope,
      id,
      projectId,
      projects[0].name,
      category,
      name,
      String(body.counterparty ?? "").trim(),
      String(body.terms ?? "").trim(),
      String(body.deadline ?? "").trim(),
      String(body.status ?? "Active").trim() || "Active",
      null,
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
    project: projects[0].name,
    title: name,
    court: "",
    dueDate: String(body.deadline ?? "").trim(),
  });
  return json({ id, saved: true });
}
