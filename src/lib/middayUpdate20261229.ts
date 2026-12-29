import { sql } from "./db";
import type { DataScope } from "./types";

const SYNC_KEY = "update_20261229_midday";
const ACTOR = "Update 2026-12-29 midday";

type Row = Record<string, unknown>;

function text(value: unknown): string {
  return String(value ?? "");
}

function mergeNotes(existing: string, addition: string): string {
  const current = existing.trim();
  if (!current) return addition;
  if (current.includes(addition)) return current;
  return `${current}\n\n${addition}`;
}

async function projectName(scope: DataScope, projectId: string, fallback: string): Promise<string> {
  const rows = await sql<{ name: string }>("select name from projects where scope = $1 and id = $2", [scope, projectId]);
  return rows[0]?.name || fallback;
}

async function logChange(
  scope: DataScope,
  entry: { action: string; projectId: string; projectName: string; title: string; detail: string },
): Promise<void> {
  await sql(
    `insert into activity_log (scope, id, actor, action, project_id, project_name, title, detail, created_at)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [
      scope,
      `act-midday-20261229-${Math.random().toString(36).slice(2, 10)}`,
      ACTOR,
      entry.action,
      entry.projectId,
      entry.projectName,
      entry.title,
      entry.detail,
      new Date().toISOString(),
    ],
  );
}

async function findTask(scope: DataScope, projectId: string, match: (task: Row) => boolean): Promise<Row | undefined> {
  const rows = await sql<Row>("select * from tasks where scope = $1 and project_id = $2", [scope, projectId]);
  return rows.find(match);
}

async function noteTask(
  scope: DataScope,
  projectId: string,
  fallbackName: string,
  match: (task: Row) => boolean,
  notes: string,
  options?: { done?: boolean; keepCourt?: string; keepDueDate?: string | null },
): Promise<void> {
  const name = await projectName(scope, projectId, fallbackName);
  const task = await findTask(scope, projectId, match);
  if (!task) {
    await logChange(scope, {
      action: "updated",
      projectId,
      projectName: name,
      title: notes,
      detail: "No matching task was found.",
    });
    return;
  }
  if (text(task.status) === "archived") {
    await logChange(scope, {
      action: "updated",
      projectId,
      projectName: name,
      title: text(task.title),
      detail: "Left the archived task in place.",
    });
    return;
  }

  const nextStatus = options?.done ? "done" : text(task.status) === "done" ? "done" : "open";
  const court = options?.keepCourt ?? text(task.court);
  const dueDate = options && "keepDueDate" in options ? options.keepDueDate : task.due_date ?? null;
  await sql(
    `update tasks set status = $3, notes = $4, court = $5, due_date = $6, updated_at = $7, updated_by = $8
     where scope = $1 and id = $2`,
    [
      scope,
      text(task.id),
      nextStatus,
      mergeNotes(text(task.notes), notes),
      court,
      dueDate,
      new Date().toISOString(),
      ACTOR,
    ],
  );
  await logChange(scope, {
    action: options?.done && text(task.status) !== "done" ? "checked_off" : "updated",
    projectId,
    projectName: name,
    title: text(task.title),
    detail: notes,
  });
}

async function refreshDomainLabel(scope: DataScope): Promise<void> {
  const task = await findTask(scope, "blue-sky", (row) => /myblueskytx\.com|hoa website domain/i.test(text(row.title)));
  if (!task || text(task.status) !== "done") return;
  if (text(task.due_label) === "Approved Dec 29") return;
  await sql(
    `update tasks set due_date = '2026-12-29', due_label = 'Approved Dec 29', external_party = 'Carolyn', updated_at = $3, updated_by = $4
     where scope = $1 and id = $2`,
    [scope, text(task.id), new Date().toISOString(), ACTOR],
  );
}

export async function applyMiddayUpdate20261229(scope: DataScope): Promise<void> {
  const claimed = await sql<{ key: string }>(
    `insert into hub_meta (scope, key, value) values ($1, $2, '1')
     on conflict (scope, key) do nothing returning key`,
    [scope, SYNC_KEY],
  );
  if (!claimed.length) {
    await refreshDomainLabel(scope);
    return;
  }

  try {
    await noteTask(
      scope,
      "ridge-east",
      "Ridge East",
      (task) => /comments to norris/i.test(text(task.title)),
      "Michael replied to Norris on Dec 29.",
      { done: true },
    );

    const hcisdNote =
      "Michael emailed Mona on Dec 29 for a status rundown on the HCISD school swap closing and her view on the 2-week feasibility extension. Court stays with Michael for the extension decision due Dec 30.";
    await noteTask(
      scope,
      "ridge-west",
      "Ridge West",
      (task) => /hcisd 2-week feasibility extension/i.test(text(task.title)),
      hcisdNote,
      { keepCourt: "Michael", keepDueDate: "2026-12-30" },
    );
    const closing = await findTask(scope, "ridge-east", (task) => /hcisd land swap closing/i.test(text(task.title)));
    if (closing && text(closing.status) !== "archived") {
      await sql(
        `update tasks set notes = $3, updated_at = $4, updated_by = $5 where scope = $1 and id = $2`,
        [scope, text(closing.id), mergeNotes(text(closing.notes), hcisdNote), new Date().toISOString(), ACTOR],
      );
    }

    await noteTask(
      scope,
      "blue-sky",
      "Blue Sky Lockhart",
      (task) => /meredith ross/i.test(text(task.title)),
      "Michael texted Meredith on Dec 29, waiting on Meredith to confirm a time.",
    );
    await sql(
      `update pursuits set next_step = $2, updated_at = $3, updated_by = $4
       where scope = $1 and (id = 'pu-ross-lockhart' or lower(name) = lower('Ross – Lockhart'))`,
      [scope, "Michael texted Meredith on Dec 29, waiting on Meredith to confirm a time.", new Date().toISOString(), ACTOR],
    );

    await noteTask(
      scope,
      "blue-sky",
      "Blue Sky Lockhart",
      (task) => /myblueskytx\.com|hoa website domain/i.test(text(task.title)),
      "Carolyn approved the HOA website domain myblueskytx.com on Dec 29.",
      { done: true },
    );
    await refreshDomainLabel(scope);

    await noteTask(
      scope,
      "atlas-ranch",
      "Atlas Ranch",
      (task) => /irrigation meter application/i.test(text(task.title)) && /lamar/i.test(text(task.title)),
      "The irrigation application is waiting on ABHR before Michael can sign. The Lamar creative is still due Dec 31; no send found yet.",
    );

    await noteTask(
      scope,
      "atlas-ranch",
      "Atlas Ranch",
      (task) => /tell mona re horton\/title written commitment/i.test(text(task.title)),
      "Mona asked on Dec 23 whether Michael approves a firm written commitment to Horton and Title. No written answer yet. Follow-up drafted Dec 29.",
    );

    await noteTask(
      scope,
      "atlas-ranch",
      "Atlas Ranch",
      (task) => /williamson county/i.test(text(task.title)) && /road acceptance/i.test(text(task.title)),
      "Follow-up to Stephen Drenner and Leah Bojo was drafted Dec 29.",
    );

    await sql(
      `insert into hub_meta (scope, key, value) values ($1, 'revision', $2)
       on conflict (scope, key) do update set value = excluded.value`,
      [scope, `${Date.now()}`],
    );
  } catch (error) {
    await sql("delete from hub_meta where scope = $1 and key = $2", [scope, SYNC_KEY]);
    throw error;
  }
}
