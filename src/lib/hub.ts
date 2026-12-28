import seed from "@/data/seed.json";
import { sql } from "./db";
import {
  COURT_CHOICES,
  isCourtChoice,
  isStage,
  type ContractRecord,
  type CourtChoice,
  type DataScope,
  type DeadlineItem,
  type DebtFacility,
  type HubSnapshot,
  type MudSummary,
  type PendingItem,
  type ProjectRecord,
  type Stage,
  type ViewerInfo,
} from "./types";
import { safeHttpsUrl } from "./urls";
import { ensureWorkspace, mapTask, sortTasks } from "./workspace";
import { ensureDefaultRoles } from "./access";

type SeedFile = typeof seed;

const seedLock = globalThis as unknown as { hubSeed?: Record<string, Promise<void>> };

function asArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String);
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value) as unknown;
      return Array.isArray(parsed) ? parsed.map(String) : [];
    } catch {
      return [];
    }
  }
  return [];
}

function iso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  return String(value ?? "");
}

function dateOnly(value: unknown): string | null {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  const text = String(value);
  return /^\d{4}-\d{2}-\d{2}/.test(text) ? text.slice(0, 10) : null;
}

export async function ensureSeeded(scope: DataScope): Promise<void> {
  seedLock.hubSeed ??= {};
  seedLock.hubSeed[scope] ??= seedScope(scope).catch((error: unknown) => {
    delete seedLock.hubSeed?.[scope];
    throw error;
  });
  await seedLock.hubSeed[scope];
}

async function seedScope(scope: DataScope): Promise<void> {
  const existing = await sql<{ value: string }>(
    "select value from hub_meta where scope = $1 and key = $2",
    [scope, "seeded"],
  );
  if (existing.length > 0) return;

  const inserted = await sql<{ key: string }>(
    "insert into hub_meta (scope, key, value) values ($1, $2, $3) on conflict do nothing returning key",
    [scope, "seeded", "1"],
  );
  if (inserted.length === 0) return;

  const data = seed as SeedFile;
  const now = new Date().toISOString();

  for (const [index, project] of data.PROJECTS.entries()) {
    const media = data.PROJECT_MEDIA[project.id as keyof typeof data.PROJECT_MEDIA];
    await sql(
      `insert into projects (
        scope, id, name, location, stage, scale, next_milestone, milestone_target, budget_spent,
        last_updated, data_room, status, needs_confirmation, contacts, notes, image_src, image_alt,
        image_fit, sort_order, archived, updated_at, updated_by
      ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14,$15,$16,$17,$18,$19,false,$20,$21)
      on conflict do nothing`,
      [
        scope,
        project.id,
        project.name,
        project.location,
        project.stage,
        project.scale,
        project.nextMilestone,
        project.milestoneTarget,
        project.budgetSpent,
        project.lastUpdated,
        ("dataRoom" in project ? project.dataRoom : null) ?? null,
        project.status,
        JSON.stringify(project.needsConfirmation ?? []),
        "",
        "",
        media?.src ?? null,
        media?.alt ?? null,
        media?.fit ?? "cover",
        index,
        now,
        "Daily Sync",
      ],
    );

    for (const [itemIndex, rawItem] of project.items.entries()) {
      const item = rawItem as {
        title: string;
        due: string;
        direction: string;
        owner: string;
        owners: string[];
        critical?: boolean;
        overdue?: boolean;
        dueIn7d?: boolean;
        dueIn30d?: boolean;
      };
      const id = `${project.id}:${itemIndex}`;
      const court = (data.COURT_BY_ITEM[id as keyof typeof data.COURT_BY_ITEM] ??
        item.owners[0] ??
        "Michael") as CourtChoice;
      await sql(
        `insert into pending_items (
          scope, id, project_id, title, due, direction, court, court_label, notes, priority,
          overdue, due_in_7d, due_in_30d, critical, done, archived, sort_order, updated_at, updated_by
        ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,false,false,$15,$16,$17)
        on conflict do nothing`,
        [
          scope,
          id,
          project.id,
          item.title,
          item.due,
          item.direction,
          isCourtChoice(court) ? court : "Michael",
          item.owner,
          "",
          item.critical ? "Critical" : "Normal",
          Boolean(item.overdue),
          Boolean(item.dueIn7d),
          Boolean(item.dueIn30d),
          Boolean(item.critical),
          itemIndex,
          now,
          "Daily Sync",
        ],
      );
    }
  }

  for (const [index, deadline] of data.DEADLINES.entries()) {
    const project = data.PROJECTS.find((p) => matchProjectName(deadline.project, p.name, p.id));
    await sql(
      `insert into deadlines (
        scope, id, project_id, project_name, date_label, window_key, critical, stage, title, court,
        owners, direction, note, status_label, status_tone, done, archived, sort_order, updated_at, updated_by
      ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12,$13,$14,$15,false,false,$16,$17,$18)
      on conflict do nothing`,
      [
        scope,
        deadline.id,
        project?.id ?? null,
        deadline.project,
        deadline.date,
        deadline.window,
        Boolean(deadline.critical),
        deadline.stage,
        deadline.title,
        deadline.court,
        JSON.stringify(deadline.owners ?? []),
        deadline.direction,
        deadline.note,
        ("statusLabel" in deadline ? deadline.statusLabel : null) ?? null,
        ("statusTone" in deadline ? deadline.statusTone : null) ?? null,
        index,
        now,
        "Daily Sync",
      ],
    );
  }

  for (const [index, contract] of data.PROJECT_CONTRACTS.entries()) {
    await sql(
      `insert into contracts (
        scope, id, project_id, project_name, category, name, counterparty, terms, deadline, status,
        tone, archived, sort_order, updated_at, updated_by
      ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,false,$12,$13,$14)
      on conflict do nothing`,
      [
        scope,
        `c${index + 1}`,
        contract.projectId,
        contract.projectName,
        contract.category,
        contract.name,
        contract.counterparty,
        contract.terms,
        contract.deadline,
        contract.status,
        ("tone" in contract ? contract.tone : null) ?? null,
        index,
        now,
        "Daily Sync",
      ],
    );
  }

  for (const [index, facility] of data.DEBT_FACILITIES.entries()) {
    await sql(
      `insert into debt_facilities (
        scope, id, project_name, facility, closed_date, amount, funded_or_balance, pending_and_covenants, status, sort_order
      ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
      on conflict do nothing`,
      [
        scope,
        `debt-${index + 1}`,
        facility.project,
        facility.facility,
        facility.closedDate,
        facility.amount,
        facility.fundedOrBalance,
        facility.pendingAndCovenants,
        facility.status,
        index,
      ],
    );
  }

  for (const [index, mud] of data.MUD_SUMMARY.entries()) {
    await sql(
      `insert into mud_summaries (
        scope, id, mud, project_name, team, latest, next_meeting, funding, sort_order
      ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)
      on conflict do nothing`,
      [scope, `mud-${index + 1}`, mud.mud, mud.project, mud.team, mud.latest, mud.next, mud.funding, index],
    );
  }

  await bumpRevision(scope);
}

export async function bumpRevision(scope: DataScope): Promise<string> {
  const revision = `${Date.now()}`;
  await sql(
    `insert into hub_meta (scope, key, value) values ($1, 'revision', $2)
     on conflict (scope, key) do update set value = excluded.value`,
    [scope, revision],
  );
  return revision;
}

export async function readSnapshot(scope: DataScope, viewer: ViewerInfo): Promise<HubSnapshot> {
  await ensureSeeded(scope);
  await ensureWorkspace(scope);
  await ensureDefaultRoles(scope);
  const [meta, projects, pending, deadlines, contracts, debt, mud] = await Promise.all([
    sql<{ value: string }>("select value from hub_meta where scope = $1 and key = 'revision'", [scope]),
    sql<Record<string, unknown>>(
      "select * from projects where scope = $1 and archived = false order by sort_order, name",
      [scope],
    ),
    sql<Record<string, unknown>>(
      "select * from pending_items where scope = $1 and archived = false order by sort_order, title",
      [scope],
    ),
    sql<Record<string, unknown>>(
      "select * from deadlines where scope = $1 and archived = false order by sort_order, title",
      [scope],
    ),
    sql<Record<string, unknown>>(
      "select * from contracts where scope = $1 and archived = false order by sort_order, name",
      [scope],
    ),
    sql<Record<string, unknown>>("select * from debt_facilities where scope = $1 order by sort_order", [scope]),
    sql<Record<string, unknown>>("select * from mud_summaries where scope = $1 order by sort_order", [scope]),
  ]);

  const [taskRows, archivedTaskRows, archivedProjects, activity, milestones, draws, budgets, contacts, entitlements, pursuits, roles] = await Promise.all([
    sql<Record<string, unknown>>("select * from tasks where scope = $1 and status <> 'archived'", [scope]),
    sql<Record<string, unknown>>("select * from tasks where scope = $1 and status = 'archived'", [scope]),
    sql<Record<string, unknown>>("select * from projects where scope = $1 and archived = true order by name", [scope]),
    sql<Record<string, unknown>>("select * from activity_log where scope = $1 order by created_at desc limit 200", [scope]),
    sql<Record<string, unknown>>("select * from milestones where scope = $1 order by due_date nulls last, title", [scope]),
    sql<Record<string, unknown>>("select * from draws where scope = $1 order by label", [scope]),
    sql<Record<string, unknown>>("select * from budgets where scope = $1", [scope]),
    sql<Record<string, unknown>>("select * from contacts where scope = $1 order by category, name", [scope]),
    sql<Record<string, unknown>>("select * from entitlements where scope = $1 order by kind, agency", [scope]),
    sql<Record<string, unknown>>("select * from pursuits where scope = $1 and archived = false order by name", [scope]),
    sql<Record<string, unknown>>("select email, role from hub_roles where scope = $1 order by email", [scope]),
  ]);

  const projectNames = new Map(
    [...projects, ...archivedProjects].map((row) => [String(row.id), String(row.name)]),
  );
  const tasks = sortTasks(taskRows.map((row) => mapTask(row, projectNames.get(String(row.project_id)) ?? String(row.project_id))));
  const nameOf = (id: string) => projectNames.get(id) ?? id;

  return {
    revision: meta[0]?.value ?? "0",
    viewer,
    projects: projects.map(mapProject),
    pending: tasks.map(taskToPending),
    deadlines: deadlines.map(mapDeadline),
    contracts: contracts.map(mapContract),
    debt: debt.map(mapDebt),
    mud: mud.map(mapMud),
    tasks,
    archivedTasks: archivedTaskRows.map((row) => mapTask(row, nameOf(String(row.project_id)))),
    archivedProjects: archivedProjects.map(mapProject),
    activity: activity.map((row) => ({
      id: String(row.id),
      actor: String(row.actor),
      action: String(row.action),
      projectId: row.project_id ? String(row.project_id) : null,
      projectName: String(row.project_name ?? ""),
      title: String(row.title ?? ""),
      detail: String(row.detail ?? ""),
      createdAt: String(row.created_at ?? ""),
    })),
    milestones: milestones.map((row) => ({
      id: String(row.id),
      projectId: String(row.project_id),
      projectName: nameOf(String(row.project_id)),
      kind: String(row.kind),
      title: String(row.title),
      dueDate: dateOnly(row.due_date),
      dueLabel: String(row.due_label ?? ""),
      notes: String(row.notes ?? ""),
      updatedAt: String(row.updated_at ?? ""),
      updatedBy: String(row.updated_by ?? ""),
    })),
    draws: draws.map((row) => ({
      id: String(row.id),
      projectId: String(row.project_id),
      projectName: nameOf(String(row.project_id)),
      kind: String(row.kind),
      label: String(row.label),
      vendor: String(row.vendor ?? ""),
      amount: String(row.amount ?? ""),
      status: String(row.status ?? ""),
      submittedOn: String(row.submitted_on ?? ""),
      fundedOn: String(row.funded_on ?? ""),
      notes: String(row.notes ?? ""),
      updatedAt: String(row.updated_at ?? ""),
      updatedBy: String(row.updated_by ?? ""),
    })),
    budgets: budgets.map((row) => ({
      projectId: String(row.project_id),
      projectName: nameOf(String(row.project_id)),
      budget: String(row.budget ?? ""),
      actual: String(row.actual ?? ""),
      updatedAt: String(row.updated_at ?? ""),
      updatedBy: String(row.updated_by ?? ""),
    })),
    contacts: contacts.map((row) => ({
      id: String(row.id),
      name: String(row.name),
      firm: String(row.firm ?? ""),
      role: String(row.role ?? ""),
      category: String(row.category ?? ""),
      email: String(row.email ?? ""),
      phone: String(row.phone ?? ""),
      projectIds: Array.isArray(row.project_ids) ? row.project_ids.map(String) : [],
      updatedAt: String(row.updated_at ?? ""),
      updatedBy: String(row.updated_by ?? ""),
    })),
    entitlements: entitlements.map((row) => ({
      id: String(row.id),
      projectId: String(row.project_id),
      projectName: nameOf(String(row.project_id)),
      kind: String(row.kind),
      agency: String(row.agency ?? ""),
      status: String(row.status ?? ""),
      targetDate: row.target_date ? String(row.target_date).slice(0, 10) : null,
      targetLabel: String(row.target_label ?? ""),
      notes: String(row.notes ?? ""),
      updatedAt: String(row.updated_at ?? ""),
      updatedBy: String(row.updated_by ?? ""),
    })),
    pursuits: pursuits.map((row) => ({
      id: String(row.id),
      name: String(row.name),
      location: String(row.location ?? ""),
      scale: String(row.scale ?? ""),
      summary: String(row.summary ?? ""),
      nextStep: String(row.next_step ?? ""),
      status: String(row.status ?? ""),
      archived: Boolean(row.archived),
      updatedAt: String(row.updated_at ?? ""),
      updatedBy: String(row.updated_by ?? ""),
    })),
    roles: roles.map((row) => ({ email: String(row.email), role: String(row.role) })),
  };
}

function taskToPending(task: import("./workspace").TaskRecord): PendingItem {
  return {
    id: task.id,
    projectId: task.projectId,
    projectName: task.projectName,
    title: task.title,
    due: task.dueLabel || task.dueDate || "",
    direction: task.direction,
    court: task.court,
    courtLabel: task.externalParty,
    notes: task.notes,
    priority: task.critical ? "Critical" : "Normal",
    overdue: task.overdue,
    dueIn7d: task.dueIn7d,
    dueIn30d: task.dueIn30d,
    critical: task.critical,
    done: task.status === "done",
    archived: task.status === "archived",
    sortOrder: 0,
    updatedAt: task.updatedAt,
    updatedBy: task.updatedBy,
  };
}

function mapProject(row: Record<string, unknown>): ProjectRecord {
  return {
    id: String(row.id),
    name: String(row.name),
    location: String(row.location ?? ""),
    stage: (isStage(String(row.stage)) ? row.stage : "Underwriting") as Stage,
    scale: String(row.scale ?? ""),
    nextMilestone: String(row.next_milestone ?? ""),
    milestoneTarget: String(row.milestone_target ?? ""),
    budgetSpent: String(row.budget_spent ?? ""),
    lastUpdated: String(row.last_updated ?? ""),
    dataRoom: safeHttpsUrl(row.data_room),
    status: String(row.status ?? ""),
    needsConfirmation: asArray(row.needs_confirmation),
    contacts: String(row.contacts ?? ""),
    notes: String(row.notes ?? ""),
    imageSrc: row.image_src ? String(row.image_src) : null,
    imageAlt: row.image_alt ? String(row.image_alt) : null,
    imageFit: row.image_fit === "contain" ? "contain" : "cover",
    sortOrder: Number(row.sort_order ?? 0),
    archived: Boolean(row.archived),
    updatedAt: iso(row.updated_at),
    updatedBy: String(row.updated_by ?? ""),
  };
}

function mapPending(row: Record<string, unknown>, projectName: string): PendingItem {
  const court = String(row.court);
  return {
    id: String(row.id),
    projectId: String(row.project_id),
    projectName,
    title: String(row.title),
    due: String(row.due ?? ""),
    direction: row.direction === "Owed to Us" ? "Owed to Us" : "We Owe",
    court: isCourtChoice(court) ? court : "Michael",
    courtLabel: String(row.court_label ?? ""),
    notes: String(row.notes ?? ""),
    priority: String(row.priority ?? "Normal"),
    overdue: Boolean(row.overdue),
    dueIn7d: Boolean(row.due_in_7d),
    dueIn30d: Boolean(row.due_in_30d),
    critical: Boolean(row.critical),
    done: Boolean(row.done),
    archived: Boolean(row.archived),
    sortOrder: Number(row.sort_order ?? 0),
    updatedAt: iso(row.updated_at),
    updatedBy: String(row.updated_by ?? ""),
  };
}

function mapDeadline(row: Record<string, unknown>): DeadlineItem {
  const window = String(row.window_key);
  return {
    id: String(row.id),
    projectId: row.project_id ? String(row.project_id) : null,
    projectName: String(row.project_name),
    date: String(row.date_label ?? ""),
    window: window === "overdue" || window === "7d" || window === "90d" ? window : "30d",
    critical: Boolean(row.critical),
    stage: String(row.stage ?? ""),
    title: String(row.title),
    court: String(row.court ?? ""),
    owners: asArray(row.owners),
    direction:
      row.direction === "We Owe" || row.direction === "Owed to Us" ? row.direction : "Deadline",
    note: String(row.note ?? ""),
    statusLabel: row.status_label ? String(row.status_label) : null,
    statusTone: row.status_tone ? String(row.status_tone) : null,
    done: Boolean(row.done),
    archived: Boolean(row.archived),
    sortOrder: Number(row.sort_order ?? 0),
    updatedAt: iso(row.updated_at),
    updatedBy: String(row.updated_by ?? ""),
  };
}

function mapContract(row: Record<string, unknown>): ContractRecord {
  return {
    id: String(row.id),
    projectId: String(row.project_id),
    projectName: String(row.project_name),
    category: String(row.category) as ContractRecord["category"],
    name: String(row.name),
    counterparty: String(row.counterparty ?? ""),
    terms: String(row.terms ?? ""),
    deadline: String(row.deadline ?? ""),
    status: String(row.status ?? ""),
    tone: row.tone ? String(row.tone) : null,
    archived: Boolean(row.archived),
    sortOrder: Number(row.sort_order ?? 0),
    updatedAt: iso(row.updated_at),
    updatedBy: String(row.updated_by ?? ""),
  };
}

function mapDebt(row: Record<string, unknown>): DebtFacility {
  return {
    id: String(row.id),
    project: String(row.project_name),
    facility: String(row.facility),
    closedDate: String(row.closed_date ?? ""),
    amount: String(row.amount ?? ""),
    fundedOrBalance: String(row.funded_or_balance ?? ""),
    pendingAndCovenants: String(row.pending_and_covenants ?? ""),
    status: String(row.status ?? ""),
  };
}

function mapMud(row: Record<string, unknown>): MudSummary {
  return {
    id: String(row.id),
    mud: String(row.mud),
    project: String(row.project_name),
    team: String(row.team ?? ""),
    latest: String(row.latest ?? ""),
    next: String(row.next_meeting ?? ""),
    funding: String(row.funding ?? ""),
  };
}

export function matchProjectName(projectName: string, name: string, id: string): boolean {
  const a = projectName.toLowerCase();
  const b = name.toLowerCase();
  if (a === b || a.includes(b) || b.includes(a)) return true;
  if (id === "blue-sky" && a.includes("blue sky")) return true;
  if (id === "ridge-west" && a.includes("ridge west")) return true;
  if (id === "ridge-central" && a.includes("ridge central")) return true;
  if (id === "ridge-east" && a.includes("ridge east")) return true;
  if (id === "mlk-tannehill" && (a.includes("mlk") || a.includes("tannehill"))) return true;
  if (id === "harvest-ridge" && (a.includes("harvest") || a.includes("hutto"))) return true;
  if (id === "easton-park" && a.includes("easton")) return true;
  if (id === "goodnight-ranch" && a.includes("goodnight")) return true;
  if (id === "local-on-main" && a.includes("local on main")) return true;
  if (id === "the-jacob" && a.includes("jacob")) return true;
  if (id === "frio" && (a.includes("frio") || a.includes("concordia"))) return true;
  if (id === "wildhorse" && a.includes("wildhorse")) return true;
  if (id === "wilson-tower" && a.includes("wilson tower")) return true;
  if (id === "georgetown-btr" && a.includes("georgetown")) return true;
  if (id === "other-pursuits" && a.includes("other")) return true;
  return false;
}

export function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 48) || `project-${Date.now()}`;
}

export { COURT_CHOICES };
