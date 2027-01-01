import { applyDailySync20261228 } from "./dailySync";
import { applyEveningSync20261228 } from "./eveningSync";
import { applyDailySync20261229 } from "./dailySync20261229";
import { applyMiddayUpdate20261229 } from "./middayUpdate20261229";
import { applyDailySync20261230 } from "./dailySync20261230";
import { applyDailySync20261231 } from "./dailySync20261231";
import { applyDailySync20270101 } from "./dailySync20270101";
import { sql } from "./db";
import { chicagoToday, compareDue, parseDueLabel } from "./dates";
import { isCourtChoice, type CourtChoice, type DataScope } from "./types";

export type TaskStatus = "open" | "done" | "archived";

export interface TaskComment {
  id: string;
  author: string;
  text: string;
  createdAt: string;
}

export interface TaskRecord {
  id: string;
  projectId: string;
  projectName: string;
  title: string;
  status: TaskStatus;
  critical: boolean;
  dueDate: string | null;
  dueLabel: string;
  court: CourtChoice;
  externalParty: string;
  isDecision: boolean;
  sourceEmailUrl: string | null;
  sourceEmailLabel: string | null;
  comments: TaskComment[];
  direction: "We Owe" | "Owed to Us";
  notes: string;
  overdue: boolean;
  dueIn7d: boolean;
  dueIn30d: boolean;
  updatedAt: string;
  updatedBy: string;
  archivedAt: string | null;
  archivedBy: string | null;
}

export interface ActivityRecord {
  id: string;
  actor: string;
  action: string;
  projectId: string | null;
  projectName: string;
  title: string;
  detail: string;
  createdAt: string;
}

export interface MilestoneRecord {
  id: string;
  projectId: string;
  projectName: string;
  kind: string;
  title: string;
  dueDate: string | null;
  dueLabel: string;
  notes: string;
  updatedAt: string;
  updatedBy: string;
}

export interface DrawRecord {
  id: string;
  projectId: string;
  projectName: string;
  kind: string;
  label: string;
  vendor: string;
  amount: string;
  status: string;
  submittedOn: string;
  fundedOn: string;
  notes: string;
  updatedAt: string;
  updatedBy: string;
}

export interface BudgetRecord {
  projectId: string;
  projectName: string;
  budget: string;
  actual: string;
  updatedAt: string;
  updatedBy: string;
}

export interface ContactRecord {
  id: string;
  name: string;
  firm: string;
  role: string;
  category: string;
  email: string;
  phone: string;
  projectIds: string[];
  updatedAt: string;
  updatedBy: string;
}

export interface EntitlementRecord {
  id: string;
  projectId: string;
  projectName: string;
  kind: string;
  agency: string;
  status: string;
  targetDate: string | null;
  targetLabel: string;
  notes: string;
  updatedAt: string;
  updatedBy: string;
}

export interface PursuitRecord {
  id: string;
  name: string;
  location: string;
  scale: string;
  summary: string;
  nextStep: string;
  status: string;
  archived: boolean;
  updatedAt: string;
  updatedBy: string;
}

export interface RoleRecord {
  email: string;
  role: string;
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

function commentsOf(value: unknown): TaskComment[] {
  const raw = typeof value === "string" ? JSON.parse(value) : value;
  if (!Array.isArray(raw)) return [];
  return raw.map((item) => ({
    id: String(item?.id ?? ""),
    author: String(item?.author ?? ""),
    text: String(item?.text ?? ""),
    createdAt: String(item?.createdAt ?? ""),
  }));
}

function tokens(value: string): Set<string> {
  return new Set(
    value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .split(" ")
      .filter((word) => word.length > 3 && !["with", "from", "that", "this", "before", "after"].includes(word)),
  );
}

function overlap(a: string, b: string): number {
  const left = tokens(a);
  const right = tokens(b);
  let shared = 0;
  for (const word of left) if (right.has(word)) shared += 1;
  return shared;
}

function courtFrom(value: string): CourtChoice {
  const text = value.toLowerCase();
  if (text.includes("taylor")) return "Taylor";
  if (text.includes("bradley") || text.includes("brad")) return "Bradley";
  if (text.includes("monica")) return "Monica";
  if (text.includes("sae")) return "Sae";
  if (text.includes("mud legal")) return "MUD Legal";
  if (text.includes("developer legal") || text.includes("drenner") || text.includes("dbc")) return "Developer Legal";
  if (text.includes("mud engineer")) return "MUD Engineer";
  if (text.includes("developer engineer") || text.includes("gray civil") || text.includes("kimley")) return "Developer Engineer";
  return "Michael";
}

function decisionLike(title: string): boolean {
  return /\b(decide|decision|approve|approval|pass|proceed)\b/i.test(title);
}

export async function logActivity(
  scope: DataScope,
  entry: { actor: string; action: string; projectId?: string | null; projectName?: string; title?: string; detail?: string },
): Promise<void> {
  await sql(
    `insert into activity_log (scope, id, actor, action, project_id, project_name, title, detail, created_at)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [
      scope,
      `act-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      entry.actor,
      entry.action,
      entry.projectId ?? null,
      entry.projectName ?? "",
      entry.title ?? "",
      entry.detail ?? "",
      new Date().toISOString(),
    ],
  );
}

export async function ensureWorkspace(scope: DataScope): Promise<void> {
  const ready = await sql<{ value: string }>("select value from hub_meta where scope = $1 and key = 'workspace'", [scope]);
  if (ready.length) {
    await applyDailySync20261228(scope);
    await applyEveningSync20261228(scope);
    await applyDailySync20261229(scope);
    await applyMiddayUpdate20261229(scope);
    await applyDailySync20261230(scope);
    await applyDailySync20261231(scope);
    await applyDailySync20270101(scope);
    return;
  }

  const projects = await sql<{ id: string; name: string; budget_spent: string; milestone_target: string; next_milestone: string }>(
    "select id, name, budget_spent, milestone_target, next_milestone from projects where scope = $1",
    [scope],
  );
  const names = new Map(projects.map((project) => [project.name, project.id]));
  const pending = await sql<Record<string, unknown>>("select * from pending_items where scope = $1", [scope]);
  const deadlines = await sql<Record<string, unknown>>("select * from deadlines where scope = $1", [scope]);
  const today = chicagoToday();

  for (const row of pending) {
    const parsed = parseDueLabel(String(row.due ?? ""), today);
    const court = isCourtChoice(String(row.court)) ? String(row.court) : "Michael";
    await sql(
      `insert into tasks (
        scope, id, project_id, title, status, critical, due_date, due_label, court, external_party, is_decision,
        comments, direction, notes, updated_at, updated_by, updated_by_sub, archived_at, archived_by
      ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13,$14,$15,$16,$17,$18,$19)
      on conflict do nothing`,
      [
        scope,
        String(row.id),
        String(row.project_id),
        String(row.title),
        row.archived ? "archived" : row.done ? "done" : "open",
        Boolean(row.critical),
        parsed.dueDate,
        parsed.dueLabel,
        court,
        String(row.court_label ?? ""),
        decisionLike(String(row.title)),
        "[]",
        row.direction === "Owed to Us" ? "Owed to Us" : "We Owe",
        String(row.notes ?? ""),
        iso(row.updated_at) || new Date().toISOString(),
        String(row.updated_by ?? "Seed"),
        row.updated_by_sub ? String(row.updated_by_sub) : null,
        row.archived ? iso(row.updated_at) : null,
        row.archived ? String(row.updated_by ?? "Seed") : null,
      ],
    );
  }

  const tasks = await sql<{ id: string; project_id: string; title: string; due_date: string | null }>(
    "select id, project_id, title, due_date from tasks where scope = $1",
    [scope],
  );

  for (const row of deadlines) {
    const projectId = row.project_id ? String(row.project_id) : names.get(String(row.project_name)) ?? "";
    const title = String(row.title);
    const match = tasks.find((task) => task.project_id === projectId && overlap(task.title, title) >= 2);
    const parsed = parseDueLabel(String(row.date_label ?? ""), today);
    if (match) {
      if (!match.due_date && parsed.dueDate) {
        await sql("update tasks set due_date = $3, due_label = $4 where scope = $1 and id = $2", [
          scope,
          match.id,
          parsed.dueDate,
          parsed.dueLabel || match.title,
        ]);
        match.due_date = parsed.dueDate;
      }
      continue;
    }
    const id = String(row.id);
    await sql(
      `insert into tasks (
        scope, id, project_id, title, status, critical, due_date, due_label, court, external_party, is_decision,
        comments, direction, notes, updated_at, updated_by
      ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'[]'::jsonb,$12,$13,$14,$15)
      on conflict do nothing`,
      [
        scope,
        id,
        projectId || "other-pursuits",
        title,
        row.archived ? "archived" : row.done ? "done" : "open",
        Boolean(row.critical),
        parsed.dueDate,
        parsed.dueLabel,
        courtFrom(String(row.court ?? "")),
        String(row.court ?? ""),
        decisionLike(title),
        row.direction === "Owed to Us" ? "Owed to Us" : "We Owe",
        String(row.note ?? ""),
        iso(row.updated_at) || new Date().toISOString(),
        String(row.updated_by ?? "Seed"),
      ],
    );
    tasks.push({ id, project_id: projectId, title, due_date: parsed.dueDate });
  }

  await seedMilestones(scope, projects, today);
  await seedDraws(scope);
  await seedBudgets(scope, projects);
  await seedContacts(scope);
  await seedEntitlements(scope, today);
  await seedPursuits(scope);

  await sql(
    `insert into hub_meta (scope, key, value) values ($1, 'workspace', '1')
     on conflict (scope, key) do update set value = excluded.value`,
    [scope],
  );
  await applyDailySync20261228(scope);
  await applyEveningSync20261228(scope);
  await applyDailySync20261229(scope);
  await applyMiddayUpdate20261229(scope);
  await applyDailySync20261230(scope);
  await applyDailySync20261231(scope);
  await applyDailySync20270101(scope);
}

async function seedMilestones(
  scope: DataScope,
  projects: { id: string; name: string; milestone_target: string; next_milestone: string }[],
  today: string,
): Promise<void> {
  const rows: { id: string; projectId: string; kind: string; title: string; label: string }[] = [
    { id: "ms-atlas-feas", projectId: "atlas-ranch", kind: "Feasibility", title: "D.R. Horton feasibility period ends", label: "Dec 27" },
    { id: "ms-atlas-title", projectId: "atlas-ranch", kind: "Title Objections", title: "Title-objection cure period ends", label: "Dec 28" },
    { id: "ms-atlas-close", projectId: "atlas-ranch", kind: "Closing", title: "D.R. Horton lot closing", label: "Feb 5 (est.)" },
    { id: "ms-atlas-school", projectId: "atlas-ranch", kind: "Groundbreaking", title: "Atlas Ranch Elementary School groundbreaking", label: "Feb 15, 2027" },
    { id: "ms-mlk-em", projectId: "mlk-tannehill", kind: "Earnest Money", title: "Independence Title earnest money confirmation", label: "Dec 24" },
    { id: "ms-mlk-title", projectId: "mlk-tannehill", kind: "Title Objections", title: "Title commitment due", label: "Dec 31" },
    { id: "ms-mlk-close", projectId: "mlk-tannehill", kind: "Closing", title: "PSA closing", label: "Dec 16, 2027" },
    { id: "ms-goodnight-feas", projectId: "goodnight-ranch", kind: "Feasibility", title: "Feasibility ends", label: "Mar 3" },
    { id: "ms-goodnight-em", projectId: "goodnight-ranch", kind: "Earnest Money", title: "Additional earnest money due", label: "Mar 8" },
    { id: "ms-ridge-feas", projectId: "ridge-west", kind: "Feasibility", title: "HCISD land swap feasibility ends", label: "Jan 4" },
    { id: "ms-east-close", projectId: "ridge-east", kind: "Closing", title: "HCISD land swap closing", label: "Feb 3 (est.)" },
    { id: "ms-lgi-em", projectId: "ridge-west", kind: "Earnest Money", title: "LGI earnest money wire", label: "Dec 24" },
  ];
  for (const project of projects) {
    if (!rows.some((row) => row.projectId === project.id && row.kind === "Closing") && project.milestone_target && project.milestone_target !== "TBD") {
      rows.push({
        id: `ms-${project.id}-target`,
        projectId: project.id,
        kind: "Closing",
        title: project.next_milestone || "Next milestone",
        label: project.milestone_target,
      });
    }
  }
  for (const row of rows) {
    const parsed = parseDueLabel(row.label, today);
    await sql(
      `insert into milestones (scope, id, project_id, kind, title, due_date, due_label, notes, updated_by)
       values ($1,$2,$3,$4,$5,$6,$7,'','Seed') on conflict do nothing`,
      [scope, row.id, row.projectId, row.kind, row.title, parsed.dueDate, parsed.dueLabel],
    );
  }
}

async function seedDraws(scope: DataScope): Promise<void> {
  const rows = [
    ["draw-pay7", "blue-sky", "Contractor Pay App", "Pay App #7", "CC Carlton", "$2,569,021.76", "Submitted", "", "", "Retainage settled; ready to pay before Dec 31 once Sae and Taylor approve."],
    ["draw-pay3", "ridge-west", "Contractor Pay App", "Pay App #3", "CC Carlton", "$1.17M", "Submitted", "", "", "Listed with the Dec 31 Ridge West checklist."],
    ["draw-req6", "blue-sky", "MUD Requisition", "Req #6", "Chisholm MUD No. 1", "$4.21M", "Submitted", "Dec 1", "", "About $3.01M pro forma; wire confirmation pending."],
    ["draw-req7", "blue-sky", "MUD Requisition", "Req #7", "Chisholm MUD No. 1", "$2,728,830.76", "Submitted", "Dec 25", "", "MUD costs incurred $2,728,830.76 for period 2026-11-28 to 2026-12-27, submitted Dec 25 by Monica Molina (Clark Wilson Builder) to Ty for review/approval. After approval, Req #7 Project Fund form + G702/703 go out for signature. Status: Submitted / pending approval. MUD item, CFO-owned."],
    ["draw-req1", "ridge-west", "MUD Requisition", "Req #1", "Parklands MUD No. 1", "$4.77M", "Submitted", "Dec 15", "", "About $17.50M pro forma."],
    ["draw-co9", "blue-sky", "Contractor Pay App", "CO 9", "Kimley-Horn / ABHR", "$230,670", "Submitted", "", "", "Water import write-up due with Jan 5 consultant reports."],
  ];
  for (const row of rows) {
    await sql(
      `insert into draws (scope, id, project_id, kind, label, vendor, amount, status, submitted_on, funded_on, notes, updated_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'Seed') on conflict do nothing`,
      [scope, ...row],
    );
  }
}

async function seedBudgets(scope: DataScope, projects: { id: string; budget_spent: string }[]): Promise<void> {
  for (const project of projects) {
    const match = project.budget_spent.match(/\$([0-9.]+M)\s*\/\s*\$([0-9.]+M)/);
    await sql(
      `insert into budgets (scope, project_id, budget, actual, updated_by)
       values ($1,$2,$3,$4,'Seed') on conflict do nothing`,
      [scope, project.id, match ? `$${match[2]}` : "", match ? `$${match[1]}` : project.budget_spent],
    );
  }
}

async function seedContacts(scope: DataScope): Promise<void> {
  const rows: [string, string, string, string, string, string, string[]][] = [
    ["ct-leah", "Leah Bojo", "Drenner Group", "Counsel", "Counsel", "", ["atlas-ranch"]],
    ["ct-jordan", "Jordan Cronin", "Drenner Group", "Counsel", "Counsel", "", ["goodnight-ranch"]],
    ["ct-gray", "Gray Civil", "Gray Civil", "Engineer", "Engineers", "", ["atlas-ranch", "ridge-west", "ridge-east", "ridge-central"]],
    ["ct-crystal", "Crystal Hall", "Gray Civil", "Engineer", "Engineers", "", ["atlas-ranch"]],
    ["ct-rj", "RJ Rychlik", "Gray Civil", "Engineer", "Engineers", "", ["atlas-ranch"]],
    ["ct-kimley", "Kimley-Horn", "Kimley-Horn", "Engineer", "Engineers", "", ["blue-sky", "mlk-tannehill", "the-jacob", "georgetown-btr"]],
    ["ct-harrison", "Harrison Hudson", "Kimley-Horn", "Engineer", "Engineers", "", ["mlk-tannehill", "the-jacob"]],
    ["ct-ozk", "Bank OZK", "Bank OZK", "Lender", "Lenders", "", ["easton-park"]],
    ["ct-encore", "Encore Bank", "Encore Bank", "Lender", "Lenders", "", ["easton-park", "atlas-ranch"]],
    ["ct-prosperity", "Prosperity Bank", "Prosperity Bank", "Lender", "Lenders", "", ["blue-sky"]],
    ["ct-ind", "Gay Heavilin", "Independence Title", "Title", "Title", "", ["mlk-tannehill", "ridge-west"]],
    ["ct-ccad", "Julia Crawford", "CCAD", "Consultant", "Brokers / Consultants", "", ["blue-sky"]],
    ["ct-abhr", "ABHR", "ABHR", "Engineer", "Engineers", "", ["blue-sky", "ridge-west", "atlas-ranch"]],
    ["ct-dbc", "Mona", "DBC", "Counsel", "Counsel", "", ["atlas-ranch", "ridge-west"]],
    ["ct-erin-snider", "Erin Snider", "Cohere Life", "HOA manager", "Brokers / Consultants", "esnider@coherelife.com", ["easton-park"]],
    ["ct-stephen-dorman", "Stephen P. Dorman, P.E.", "Sledge Engineering", "VP", "Engineers", "stephen@sledge.biz", ["atlas-ranch"]],
  ];
  for (const [id, name, firm, role, category, email, projectIds] of rows) {
    await sql(
      `insert into contacts (scope, id, name, firm, role, category, email, phone, project_ids, updated_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,'Seed') on conflict do nothing`,
      [scope, id, name, firm, role, category, email, id === "ct-erin-snider" ? "602.638.3846" : "", JSON.stringify(projectIds)],
    );
  }
}

async function seedEntitlements(scope: DataScope, today: string): Promise<void> {
  const rows = [
    ["en-atlas-plat", "atlas-ranch", "Plat", "Williamson County", "Approved", "Dec 16", "Phase 1 Sec 1 accepted, 225 lots."],
    ["en-ridge-mud", "ridge-west", "MUD Board Dates", "Parklands MUD No. 1", "In Review", "Jan 12", "Regular board meeting, 1:00 PM CT at ABHR."],
    ["en-blue-mud", "blue-sky", "MUD Board Dates", "Chisholm MUD No. 1", "In Review", "Jan 5", "Board meeting, 12:00 PM CT at ABHR."],
    ["en-geo-util", "georgetown-btr", "Utilities / SUD", "City of Georgetown", "In Review", "Mar 17", "SH 195 utility evaluation."],
    ["en-jacob-site", "the-jacob", "Site Plan", "City of Austin", "Approved", "", "SP-2023-0511C approved."],
    ["en-east-permit", "easton-park", "Utilities / SUD", "City / County", "Not Started", "Jan 2027", "Environmental pre-con and driveway permits."],
    ["en-hutto-permit", "harvest-ridge", "Plat", "Hutto", "In Review", "Jan 2027", "Hutto permits listed with the lender package."],
    ["en-goodnight-plan", "goodnight-ranch", "Site Plan", "Hays County", "In Review", "Jan 7", "Preliminary plan review call."],
  ];
  for (const [id, projectId, kind, agency, status, label, notes] of rows) {
    const parsed = parseDueLabel(label, today);
    await sql(
      `insert into entitlements (scope, id, project_id, kind, agency, status, target_date, target_label, notes, updated_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,'Seed') on conflict do nothing`,
      [scope, id, projectId, kind, agency, status, parsed.dueDate, parsed.dueLabel, notes],
    );
  }
}

async function seedPursuits(scope: DataScope): Promise<void> {
  const rows = [
    ["pu-krause", "Krause tract / Enclave", "CR 260", "Land", "Krause tract at CR 260 and Enclave with Upward Communities.", "Krause $5/SF follow-up", "Under Review"],
    ["pu-pearson", "Pearson Ranch BTR", "Austin Metro", "BTR", "Pearson Ranch build-to-rent pursuit.", "Seller follow-up with Zach", "Under Review"],
    ["pu-piney", "Piney Flats", "Austin Metro", "Land", "Piney Flats site under review.", "Pass or proceed call", "Under Review"],
    ["pu-shifflett", "Shifflett", "Marble Falls", "Land", "Shifflett site in Marble Falls.", "Pass or proceed call", "Under Review"],
    ["pu-guadalupe", "Guadalupe Bend", "Austin Metro", "Land", "Guadalupe Bend pursuit.", "Pricing follow-up", "Under Review"],
    ["pu-warner", "Warner Ranch", "Austin Metro", "Land", "Warner Ranch pursuit.", "", "Under Review"],
    ["pu-avant", "Avant Georgetown", "Georgetown", "2,300 acres", "Avant 2,300-acre Georgetown tract.", "Pricing follow-up", "Under Review"],
    ["pu-parmer", "Parmer & Yager", "Austin ETJ", "300-unit BTR", "300-unit Austin ETJ BTR via Luke Boykin / Lee & Associates.", "", "Under Review"],
  ];
  for (const row of rows) {
    await sql(
      `insert into pursuits (scope, id, name, location, scale, summary, next_step, status, updated_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,'Seed') on conflict do nothing`,
      [scope, ...row],
    );
  }
}

export function mapTask(row: Record<string, unknown>, projectName: string, today = chicagoToday()): TaskRecord {
  const dueDate = dateOnly(row.due_date);
  const court = isCourtChoice(String(row.court)) ? (String(row.court) as CourtChoice) : "Michael";
  const status = row.status === "done" || row.status === "archived" ? row.status : "open";
  const delta = dueDate ? compareDue(dueDate, today) : 1;
  return {
    id: String(row.id),
    projectId: String(row.project_id),
    projectName,
    title: String(row.title),
    status,
    critical: Boolean(row.critical),
    dueDate,
    dueLabel: String(row.due_label ?? ""),
    court,
    externalParty: String(row.external_party ?? ""),
    isDecision: Boolean(row.is_decision),
    sourceEmailUrl: row.source_email_url ? String(row.source_email_url) : null,
    sourceEmailLabel: row.source_email_label ? String(row.source_email_label) : null,
    comments: commentsOf(row.comments),
    direction: row.direction === "Owed to Us" ? "Owed to Us" : "We Owe",
    notes: String(row.notes ?? ""),
    overdue: status === "open" && Boolean(dueDate) && dueDate! < today,
    dueIn7d: status === "open" && Boolean(dueDate) && dueDate! >= today && dueDate! <= addDaysSafe(today, 7),
    dueIn30d: status === "open" && Boolean(dueDate) && dueDate! >= today && dueDate! <= addDaysSafe(today, 30),
    updatedAt: iso(row.updated_at),
    updatedBy: String(row.updated_by ?? ""),
    archivedAt: row.archived_at ? iso(row.archived_at) : null,
    archivedBy: row.archived_by ? String(row.archived_by) : null,
  };
}

function addDaysSafe(today: string, days: number): string {
  const [year, month, day] = today.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

export function sortTasks(tasks: TaskRecord[]): TaskRecord[] {
  return [...tasks].sort((a, b) => {
    if (a.critical !== b.critical) return a.critical ? -1 : 1;
    const due = compareDue(a.dueDate, b.dueDate);
    if (due) return due;
    return a.title.localeCompare(b.title);
  });
}
