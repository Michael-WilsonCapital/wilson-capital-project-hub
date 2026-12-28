import { sql } from "./db";
import type { DataScope } from "./types";

const SYNC_KEY = "daily_sync_20261228";
const ACTOR = "Daily sync 2026-12-28";

const EASTON_TITLE = "HOA / Declarant estoppels (Wilcap MF 4 LP)";
const EASTON_NOTES =
  "Cohere Life (Erin Snider, esnider@coherelife.com, 602.638.3846) confirmed the Dec 27 payment posted and sent updated ledgers. Cohere remains the management company (new address: 1440 E Missouri Ave, Suite C-200, Phoenix, AZ 85014). Next: DBC (Mona Ghogomu / Heather Smith) to send ledgers to title and have HOA counsel finish the HOA + Declarant estoppels, then send to Erin for signature.";

const SCHOOL_TITLE = "Atlas Ranch Elementary School groundbreaking";
const SCHOOL_NOTES =
  "Anticipated mid-Feb 2027, subject to school board. Sledge Engineering to schedule once contractor equipment is on site. Michael or a representative is invited. Court: Michael (attend). Waiting on: Sledge Engineering.";

const REDLINE_TITLE = "Revised feasibility study redline (GMS Group, Corey Howell)";
const REDLINE_NOTES =
  'Paul Harle (ABHR) approved the revised Parklands MUD No. 1 feasibility study redline on Dec 28 ("looks good"). MUD item, owned by CFO. Court was MUD Legal.';

const REQ7_NOTES =
  "MUD costs incurred $2,728,830.76 for period 2026-11-28 to 2026-12-27, submitted Dec 25 by Monica Molina (Clark Wilson Builder) to Ty for review/approval. After approval, Req #7 Project Fund form + G702/703 go out for signature. Status: Submitted / pending approval. MUD item, CFO-owned.";

function text(value: unknown): string {
  return String(value ?? "");
}

function mergeNotes(existing: string, addition: string): string {
  const current = existing.trim();
  if (!current) return addition;
  if (current.includes(addition) || current.includes("Erin Snider") || current.includes("Paul Harle")) return current;
  return `${current}\n\n${addition}`;
}

async function logSync(
  scope: DataScope,
  entry: { action: string; projectId: string; projectName: string; title: string; detail: string },
): Promise<void> {
  await sql(
    `insert into activity_log (scope, id, actor, action, project_id, project_name, title, detail, created_at)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [
      scope,
      `act-sync-20261228-${entry.action}-${Math.random().toString(36).slice(2, 8)}`,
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

async function refreshStatusIfUnchanged(
  scope: DataScope,
  projectId: string,
  stalePhrase: string,
  staleSentence: string,
  replacement: string,
): Promise<void> {
  const rows = await sql<{ status: string }>("select status from projects where scope = $1 and id = $2", [scope, projectId]);
  const status = rows[0]?.status ?? "";
  if (!status.includes(stalePhrase) || status.includes(replacement)) return;
  const next = status.includes(staleSentence) ? status.replace(staleSentence, replacement) : `${status} ${replacement}`;
  await sql(
    "update projects set status = $3, updated_at = $4, updated_by = $5 where scope = $1 and id = $2",
    [scope, projectId, next, new Date().toISOString(), ACTOR],
  );
}

async function projectName(scope: DataScope, projectId: string, fallback: string): Promise<string> {
  const rows = await sql<{ name: string }>("select name from projects where scope = $1 and id = $2", [scope, projectId]);
  return rows[0]?.name || fallback;
}

async function upsertContact(
  scope: DataScope,
  contact: {
    id: string;
    name: string;
    firm: string;
    role: string;
    category: string;
    email: string;
    phone: string;
    projectId: string;
  },
): Promise<"added" | "refreshed"> {
  const existing = await sql<Record<string, unknown>>(
    `select * from contacts
     where scope = $1 and (id = $2 or lower(email) = lower($3) or lower(name) = lower($4))
     order by case when id = $2 then 0 when lower(email) = lower($3) then 1 else 2 end
     limit 1`,
    [scope, contact.id, contact.email, contact.name],
  );
  if (!existing.length) {
    await sql(
      `insert into contacts (scope, id, name, firm, role, category, email, phone, project_ids, updated_at, updated_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11)`,
      [
        scope,
        contact.id,
        contact.name,
        contact.firm,
        contact.role,
        contact.category,
        contact.email,
        contact.phone,
        JSON.stringify([contact.projectId]),
        new Date().toISOString(),
        ACTOR,
      ],
    );
    return "added";
  }

  const row = existing[0];
  const projectIds = Array.isArray(row.project_ids)
    ? row.project_ids.map(String)
    : typeof row.project_ids === "string"
      ? (JSON.parse(row.project_ids) as unknown[]).map(String)
      : [];
  if (!projectIds.includes(contact.projectId)) projectIds.push(contact.projectId);
  await sql(
    `update contacts set name = $3, firm = $4, role = $5, category = $6, email = $7, phone = $8,
      project_ids = $9::jsonb, updated_at = $10, updated_by = $11
     where scope = $1 and id = $2`,
    [
      scope,
      String(row.id),
      contact.name,
      contact.firm,
      contact.role,
      contact.category,
      contact.email,
      contact.phone,
      JSON.stringify(projectIds),
      new Date().toISOString(),
      ACTOR,
    ],
  );
  return "refreshed";
}

async function syncEastonEstoppels(scope: DataScope): Promise<void> {
  const name = await projectName(scope, "easton-park", "Local at Easton Park");
  const tasks = await sql<Record<string, unknown>>(
    "select * from tasks where scope = $1 and project_id = $2",
    [scope, "easton-park"],
  );
  const match =
    tasks.find((task) => text(task.id) === "easton-park:3") ??
    tasks.find((task) => /estoppel/i.test(text(task.title)));

  if (!match) {
    await sql(
      `insert into tasks (
        scope, id, project_id, title, status, critical, due_date, due_label, court, external_party,
        is_decision, comments, direction, notes, updated_at, updated_by
      ) values ($1,$2,$3,$4,'open',true,null,'early Jan','Developer Legal','DBC / HOA counsel',false,'[]'::jsonb,'Owed to Us',$5,$6,$7)
      on conflict do nothing`,
      [scope, "easton-park:3", "easton-park", EASTON_TITLE, EASTON_NOTES, new Date().toISOString(), ACTOR],
    );
  } else if (text(match.status) === "archived") {
    await logSync(scope, {
      action: "updated",
      projectId: "easton-park",
      projectName: name,
      title: text(match.title),
      detail: "Estoppel task is archived; left the archive in place and refreshed the Cohere Life contact.",
    });
  } else {
    const status = text(match.status) === "done" ? "done" : "open";
    await sql(
      `update tasks set title = $3, status = $4, due_date = null, due_label = $5, court = $6, external_party = $7,
        notes = $8, updated_at = $9, updated_by = $10
       where scope = $1 and id = $2`,
      [
        scope,
        text(match.id),
        EASTON_TITLE,
        status,
        "early Jan",
        "Developer Legal",
        "DBC / HOA counsel",
        mergeNotes(text(match.notes), EASTON_NOTES),
        new Date().toISOString(),
        ACTOR,
      ],
    );
    await logSync(scope, {
      action: "updated",
      projectId: "easton-park",
      projectName: name,
      title: EASTON_TITLE,
      detail: EASTON_NOTES,
    });
  }

  await refreshStatusIfUnchanged(
    scope,
    "easton-park",
    "Erin is OOO until Jan 4",
    "Michael confirmed to Erin Snider (Cohere Life) at 9:31 PM CT that both estoppel lots (8920 & 8921 Hillock Terrace) were paid Dec 21 ($608 total through Jan); Erin is OOO until Jan 4.",
    "Dec 28: Cohere Life (Erin Snider) confirmed the Dec 27 estoppel payment posted and sent updated ledgers. Cohere remains management company. Next: DBC to send ledgers to title and have HOA counsel finish the HOA + Declarant estoppels for Erin’s signature.",
  );

  const contactResult = await upsertContact(scope, {
    id: "ct-erin-snider",
    name: "Erin Snider",
    firm: "Cohere Life",
    role: "HOA manager",
    category: "Brokers / Consultants",
    email: "esnider@coherelife.com",
    phone: "602.638.3846",
    projectId: "easton-park",
  });
  await logSync(scope, {
    action: contactResult === "added" ? "added" : "updated",
    projectId: "easton-park",
    projectName: name,
    title: "Erin Snider",
    detail: "Cohere Life, HOA manager · esnider@coherelife.com · 602.638.3846 · 1440 E Missouri Ave, Suite C-200, Phoenix, AZ 85014",
  });
}

async function syncAtlasGroundbreaking(scope: DataScope): Promise<void> {
  const name = await projectName(scope, "atlas-ranch", "Atlas Ranch");
  const milestones = await sql<Record<string, unknown>>(
    "select * from milestones where scope = $1 and project_id = $2",
    [scope, "atlas-ranch"],
  );
  const existingMilestone = milestones.find(
    (row) => text(row.id) === "ms-atlas-school" || /elementary school groundbreaking/i.test(text(row.title)),
  );
  if (!existingMilestone) {
    await sql(
      `insert into milestones (scope, id, project_id, kind, title, due_date, due_label, notes, updated_at, updated_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) on conflict do nothing`,
      [
        scope,
        "ms-atlas-school",
        "atlas-ranch",
        "Groundbreaking",
        SCHOOL_TITLE,
        "2027-02-15",
        "Mid-Feb 2027",
        SCHOOL_NOTES,
        new Date().toISOString(),
        ACTOR,
      ],
    );
  } else {
    await sql(
      `update milestones set title = $3, kind = $4, due_date = $5, due_label = $6, notes = $7, updated_at = $8, updated_by = $9
       where scope = $1 and id = $2`,
      [
        scope,
        text(existingMilestone.id),
        SCHOOL_TITLE,
        "Groundbreaking",
        "2027-02-15",
        "Mid-Feb 2027",
        mergeNotes(text(existingMilestone.notes), SCHOOL_NOTES),
        new Date().toISOString(),
        ACTOR,
      ],
    );
  }

  const tasks = await sql<Record<string, unknown>>(
    "select * from tasks where scope = $1 and project_id = $2",
    [scope, "atlas-ranch"],
  );
  const existingTask = tasks.find(
    (task) => text(task.id) === "task-atlas-school" || /elementary school groundbreaking/i.test(text(task.title)),
  );
  if (!existingTask) {
    await sql(
      `insert into tasks (
        scope, id, project_id, title, status, critical, due_date, due_label, court, external_party,
        is_decision, comments, direction, notes, updated_at, updated_by
      ) values ($1,$2,$3,$4,'open',false,$5,$6,'Michael','Sledge Engineering',false,'[]'::jsonb,'We Owe',$7,$8,$9)
      on conflict do nothing`,
      [scope, "task-atlas-school", "atlas-ranch", SCHOOL_TITLE, "2027-02-15", "Mid-Feb 2027", SCHOOL_NOTES, new Date().toISOString(), ACTOR],
    );
  } else if (text(existingTask.status) !== "archived" && text(existingTask.status) !== "done") {
    await sql(
      `update tasks set title = $3, due_date = $4, due_label = $5, court = $6, external_party = $7, notes = $8,
        updated_at = $9, updated_by = $10
       where scope = $1 and id = $2`,
      [
        scope,
        text(existingTask.id),
        SCHOOL_TITLE,
        "2027-02-15",
        "Mid-Feb 2027",
        "Michael",
        "Sledge Engineering",
        mergeNotes(text(existingTask.notes), SCHOOL_NOTES),
        new Date().toISOString(),
        ACTOR,
      ],
    );
  }

  await refreshStatusIfUnchanged(
    scope,
    "atlas-ranch",
    "Michael emailed Jarrell ISD Dec 24 evening on elementary school groundbreaking.",
    "Michael emailed Jarrell ISD Dec 24 evening on elementary school groundbreaking.",
    "Atlas Ranch Elementary School groundbreaking is anticipated mid-Feb 2027, subject to school board; Sledge Engineering will schedule once contractor equipment is on site. Michael or a representative is invited.",
  );

  await logSync(scope, {
    action: existingMilestone ? "updated" : "added",
    projectId: "atlas-ranch",
    projectName: name,
    title: SCHOOL_TITLE,
    detail: SCHOOL_NOTES,
  });

  const contactResult = await upsertContact(scope, {
    id: "ct-stephen-dorman",
    name: "Stephen P. Dorman, P.E.",
    firm: "Sledge Engineering",
    role: "VP",
    category: "Engineers",
    email: "stephen@sledge.biz",
    phone: "",
    projectId: "atlas-ranch",
  });
  await logSync(scope, {
    action: contactResult === "added" ? "added" : "updated",
    projectId: "atlas-ranch",
    projectName: name,
    title: "Stephen P. Dorman, P.E.",
    detail: "VP, Sledge Engineering · stephen@sledge.biz",
  });
}

function isDedicatedRedlineReview(task: Record<string, unknown>): boolean {
  const title = text(task.title);
  if (/board meeting|annexation feasibility report/i.test(title)) return false;
  return /feasibility/i.test(title) && /(redline|gms group|corey howell|paul harle)/i.test(title);
}

async function syncParklandsRedline(scope: DataScope): Promise<void> {
  const name = await projectName(scope, "ridge-west", "Ridge West");
  const tasks = await sql<Record<string, unknown>>(
    "select * from tasks where scope = $1 and project_id in ('ridge-west','ridge-east','ridge-central')",
    [scope],
  );
  const dedicated = tasks.filter(isDedicatedRedlineReview);
  const combined = tasks.find((task) => text(task.id) === "ridge-west:6" || /annexation feasibility report/i.test(text(task.title)));

  if (dedicated.length) {
    for (const task of dedicated) {
      if (text(task.status) === "archived") continue;
      if (text(task.status) !== "done") {
        await sql(
          `update tasks set status = 'done', notes = $3, updated_at = $4, updated_by = $5
           where scope = $1 and id = $2`,
          [scope, text(task.id), mergeNotes(text(task.notes), REDLINE_NOTES), new Date().toISOString(), ACTOR],
        );
      }
    }
  } else {
    await sql(
      `insert into tasks (
        scope, id, project_id, title, status, critical, due_date, due_label, court, external_party,
        is_decision, comments, direction, notes, updated_at, updated_by
      ) values ($1,$2,$3,$4,'done',false,'2026-12-28','Dec 28','MUD Legal','ABHR / GMS Group',false,'[]'::jsonb,'Owed to Us',$5,$6,$7)
      on conflict do nothing`,
      [scope, "task-parklands-feas-redline", "ridge-west", REDLINE_TITLE, REDLINE_NOTES, new Date().toISOString(), ACTOR],
    );
  }

  if (combined && text(combined.status) === "open") {
    await sql(
      `update tasks set notes = $3, updated_at = $4, updated_by = $5 where scope = $1 and id = $2`,
      [
        scope,
        text(combined.id),
        mergeNotes(
          text(combined.notes),
          'Paul Harle (ABHR) approved the revised GMS Group feasibility study redline on Dec 28 ("looks good"). Ostrich defense and COs 1–3 remain open.',
        ),
        new Date().toISOString(),
        ACTOR,
      ],
    );
  }

  await logSync(scope, {
    action: "checked_off",
    projectId: "ridge-west",
    projectName: name,
    title: REDLINE_TITLE,
    detail: REDLINE_NOTES,
  });
}

async function syncBlueSkyReq7(scope: DataScope): Promise<void> {
  const name = await projectName(scope, "blue-sky", "Blue Sky Lockhart");
  const draws = await sql<Record<string, unknown>>(
    "select * from draws where scope = $1 and project_id = $2",
    [scope, "blue-sky"],
  );
  const existing = draws.find((row) => text(row.id) === "draw-req7" || /^req\s*#?\s*7$/i.test(text(row.label).trim()));
  if (!existing) {
    await sql(
      `insert into draws (scope, id, project_id, kind, label, vendor, amount, status, submitted_on, funded_on, notes, updated_at, updated_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,'',$10,$11,$12) on conflict do nothing`,
      [
        scope,
        "draw-req7",
        "blue-sky",
        "MUD Requisition",
        "Req #7",
        "Chisholm MUD No. 1",
        "$2,728,830.76",
        "Submitted",
        "Dec 25",
        REQ7_NOTES,
        new Date().toISOString(),
        ACTOR,
      ],
    );
  } else if (text(existing.status) === "Submitted") {
    await sql(
      `update draws set kind = $3, label = $4, vendor = $5, amount = $6, status = 'Submitted', submitted_on = $7,
        notes = $8, updated_at = $9, updated_by = $10
       where scope = $1 and id = $2`,
      [
        scope,
        text(existing.id),
        "MUD Requisition",
        "Req #7",
        text(existing.vendor) || "Chisholm MUD No. 1",
        "$2,728,830.76",
        text(existing.submitted_on) || "Dec 25",
        mergeNotes(text(existing.notes), REQ7_NOTES),
        new Date().toISOString(),
        ACTOR,
      ],
    );
  }

  await logSync(scope, {
    action: existing ? "updated" : "added",
    projectId: "blue-sky",
    projectName: name,
    title: "Req #7",
    detail: REQ7_NOTES,
  });
}

export async function applyDailySync20261228(scope: DataScope): Promise<void> {
  const claimed = await sql<{ key: string }>(
    `insert into hub_meta (scope, key, value) values ($1, $2, '1')
     on conflict (scope, key) do nothing returning key`,
    [scope, SYNC_KEY],
  );
  if (!claimed.length) {
    await repairRedlineMatch(scope);
    return;
  }

  try {
    await syncEastonEstoppels(scope);
    await syncAtlasGroundbreaking(scope);
    await syncParklandsRedline(scope);
    await syncBlueSkyReq7(scope);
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

async function repairRedlineMatch(scope: DataScope): Promise<void> {
  await refreshStatusIfUnchanged(
    scope,
    "easton-park",
    "Erin is OOO until Jan 4",
    "Michael confirmed to Erin Snider (Cohere Life) at 9:31 PM CT that both estoppel lots (8920 & 8921 Hillock Terrace) were paid Dec 21 ($608 total through Jan); Erin is OOO until Jan 4.",
    "Dec 28: Cohere Life (Erin Snider) confirmed the Dec 27 estoppel payment posted and sent updated ledgers. Cohere remains management company. Next: DBC to send ledgers to title and have HOA counsel finish the HOA + Declarant estoppels for Erin’s signature.",
  );
  await refreshStatusIfUnchanged(
    scope,
    "atlas-ranch",
    "Michael emailed Jarrell ISD Dec 24 evening on elementary school groundbreaking.",
    "Michael emailed Jarrell ISD Dec 24 evening on elementary school groundbreaking.",
    "Atlas Ranch Elementary School groundbreaking is anticipated mid-Feb 2027, subject to school board; Sledge Engineering will schedule once contractor equipment is on site. Michael or a representative is invited.",
  );

  const board = await sql<Record<string, unknown>>(
    "select * from tasks where scope = $1 and id = 'd24'",
    [scope],
  );
  const row = board[0];
  if (row && text(row.status) === "done" && text(row.updated_by) === ACTOR) {
    const originalNotes = text(row.notes).split("\n\nPaul Harle (ABHR) approved")[0] ?? "";
    await sql(
      `update tasks set status = 'open', notes = $3, updated_at = $4, updated_by = $5
       where scope = $1 and id = $2`,
      [scope, "d24", originalNotes, new Date().toISOString(), "Seed"],
    );
  }

  const tasks = await sql<Record<string, unknown>>(
    "select * from tasks where scope = $1 and project_id in ('ridge-west','ridge-east','ridge-central')",
    [scope],
  );
  if (tasks.some(isDedicatedRedlineReview) || tasks.some((task) => text(task.id) === "task-parklands-feas-redline")) {
    return;
  }
  await sql(
    `insert into tasks (
      scope, id, project_id, title, status, critical, due_date, due_label, court, external_party,
      is_decision, comments, direction, notes, updated_at, updated_by
    ) values ($1,$2,$3,$4,'done',false,'2026-12-28','Dec 28','MUD Legal','ABHR / GMS Group',false,'[]'::jsonb,'Owed to Us',$5,$6,$7)
    on conflict do nothing`,
    [scope, "task-parklands-feas-redline", "ridge-west", REDLINE_TITLE, REDLINE_NOTES, new Date().toISOString(), ACTOR],
  );
}
