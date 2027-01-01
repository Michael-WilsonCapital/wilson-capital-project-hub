import { sql } from "./db";
import type { CourtChoice, DataScope } from "./types";

const SYNC_KEY = "daily_sync_20270101";
const ACTOR = "Daily sync 2027-01-01";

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

async function logChange(scope: DataScope, entry: { action: string; projectId: string; projectName: string; title: string; detail: string }): Promise<void> {
  await sql(
    `insert into activity_log (scope, id, actor, action, project_id, project_name, title, detail, created_at)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [scope, `act-daily-20270101-${Math.random().toString(36).slice(2, 10)}`, ACTOR, entry.action, entry.projectId, entry.projectName, entry.title, entry.detail, new Date().toISOString()],
  );
}

async function findTask(scope: DataScope, projectId: string, match: (task: Row) => boolean): Promise<Row | undefined> {
  const rows = await sql<Row>("select * from tasks where scope = $1 and project_id = $2", [scope, projectId]);
  return rows.find(match);
}

async function upsertTask(
  scope: DataScope,
  projectId: string,
  fallbackName: string,
  match: (task: Row) => boolean,
  task: { id: string; title: string; dueDate?: string | null; dueLabel?: string; court: CourtChoice; externalParty?: string; notes: string; critical?: boolean; decision?: boolean },
  close = false,
): Promise<void> {
  const name = await projectName(scope, projectId, fallbackName);
  const existing = await findTask(scope, projectId, match);
  if (!existing) {
    await sql(
      `insert into tasks (
        scope, id, project_id, title, status, critical, due_date, due_label, court, external_party,
        is_decision, comments, direction, notes, updated_at, updated_by
      ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'[]'::jsonb,'We Owe',$12,$13,$14) on conflict do nothing`,
      [scope, task.id, projectId, task.title, close ? "done" : "open", Boolean(task.critical), task.dueDate ?? null, task.dueLabel ?? "", task.court, task.externalParty ?? "", Boolean(task.decision), task.notes, new Date().toISOString(), ACTOR],
    );
    await logChange(scope, { action: close ? "checked_off" : "added", projectId, projectName: name, title: task.title, detail: task.notes });
    return;
  }
  if (text(existing.status) === "archived") {
    await logChange(scope, { action: "updated", projectId, projectName: name, title: text(existing.title), detail: "Left the archived task in place." });
    return;
  }
  const status = close ? "done" : text(existing.status) === "done" ? "done" : "open";
  await sql(
    `update tasks set title = $3, status = $4, critical = $5, due_date = $6, due_label = $7, court = $8,
      external_party = $9, is_decision = $10, notes = $11, updated_at = $12, updated_by = $13
     where scope = $1 and id = $2`,
    [
      scope, text(existing.id), task.title, status, task.critical ?? Boolean(existing.critical),
      task.dueDate === undefined ? existing.due_date ?? null : task.dueDate,
      task.dueLabel ?? text(existing.due_label), task.court, task.externalParty ?? text(existing.external_party),
      task.decision ?? Boolean(existing.is_decision), mergeNotes(text(existing.notes), task.notes), new Date().toISOString(), ACTOR,
    ],
  );
  await logChange(scope, { action: close && text(existing.status) !== "done" ? "checked_off" : "updated", projectId, projectName: name, title: task.title, detail: task.notes });
}

export async function applyDailySync20270101(scope: DataScope): Promise<void> {
  const claimed = await sql<{ key: string }>(
    `insert into hub_meta (scope, key, value) values ($1, $2, '1') on conflict (scope, key) do nothing returning key`,
    [scope, SYNC_KEY],
  );
  if (!claimed.length) return;

  try {
    const draws = await sql<Row>("select * from draws where scope = $1 and project_id = 'blue-sky'", [scope]);
    const req7 = draws.find((row) => text(row.id) === "draw-req7" || /^req\s*#?\s*7$/i.test(text(row.label).trim()));
    if (req7 && text(req7.status) !== "Funded") {
      await sql(
        `update draws set status = 'Funded', funded_on = 'Dec 31', notes = $3, updated_at = $4, updated_by = $5 where scope = $1 and id = $2`,
        [scope, text(req7.id), mergeNotes(text(req7.notes), "Funded 2026-12-31. UMB released funds."), new Date().toISOString(), ACTOR],
      );
    }
    await logChange(scope, { action: "updated", projectId: "blue-sky", projectName: "Blue Sky Lockhart", title: "Req #7", detail: "Funded 2026-12-31. UMB released funds." });

    await upsertTask(scope, "mlk-tannehill", "Avenue at MLK", (task) => text(task.id) === "mlk-tannehill:1" || /title commitment \(10 days/i.test(text(task.title)), {
      id: "mlk-tannehill:1", title: "Title commitment (10 days after Dec 21 PSA Effective Date)",
      dueDate: "2026-12-31", dueLabel: "Issued Dec 31", court: "Developer Legal", externalParty: "Independence Title",
      notes: "Title commitment GF COM-2672787 issued 12/31, effective 12/16.",
    }, true);

    await upsertTask(scope, "harvest-ridge", "Local at Hutto", (task) => /spectrum bulk/i.test(text(task.title)), {
      id: "task-hutto-spectrum", title: "Spectrum Bulk Service Agreement and Memorandum",
      dueDate: "2026-12-31", dueLabel: "Signed Dec 31", court: "Taylor", externalParty: "Cole Claunch",
      notes: "Signed and notarized, and sent to Cole Claunch on 12/31.",
    }, true);

    await upsertTask(scope, "blue-sky", "Blue Sky Lockhart", (task) => /5468/i.test(text(task.title)), {
      id: "task-bluesky-pe-5468", title: "Planned Environments invoice #5468 ($27,429)",
      dueDate: "2026-12-31", dueLabel: "Approved Dec 31", court: "Monica", externalParty: "Planned Environments",
      notes: "Approved 12/31. Blue Sky Lockhart, Misc Design.",
    }, true);

    await upsertTask(scope, "blue-sky", "Blue Sky Lockhart", (task) => /tommy craddick/i.test(text(task.title)), {
      id: "task-bluesky-craddick-jan", title: "Tommy Craddick January invoice",
      dueDate: "2026-12-31", dueLabel: "Approved Dec 31", court: "Monica", externalParty: "Tommy Craddick",
      notes: "Approved 12/31. Blue Sky Lockhart, Legal.",
    }, true);

    await upsertTask(scope, "harvest-ridge", "Local at Hutto", (task) => /fedex original charter/i.test(text(task.title)), {
      id: "task-hutto-charter-fedex", title: "FedEx original Charter Memorandum to Will Throckmorton",
      dueDate: "2027-01-04", dueLabel: "Jan 4", court: "Bradley", externalParty: "Betty Holcombe / Will Throckmorton (Charter)",
      notes: "FedEx the original Charter Memorandum to Will Throckmorton (Charter). Court: Bradley (Betty Holcombe).",
    });

    await upsertTask(scope, "harvest-ridge", "Local at Hutto", (task) => /countersigned agreement \+ recorded memo|countersigned spectrum/i.test(text(task.title)), {
      id: "task-hutto-charter-counter", title: "Countersigned Spectrum agreement and recorded memo",
      dueLabel: "Waiting on Cole Claunch", court: "Developer Legal", externalParty: "Cole Claunch (Davis Craig)",
      notes: "Waiting on Cole Claunch (Davis Craig) for the countersigned agreement and recorded memo.",
    });

    await upsertTask(scope, "harvest-ridge", "Local at Hutto", (task) => text(task.id) === "d29" || /lift station/i.test(text(task.title)), {
      id: "d29", title: "Add offsite lift station to construction budget",
      dueDate: "2027-02-01", dueLabel: "Feb 1 or 10 business days after City permits", court: "Developer Engineer", externalParty: "City of Hutto",
      notes: "Share $393,179.87. $97,169.57 paid in October. Remaining $296,010.30 due the earlier of 2027-02-01 or 10 business days after City permits, cap about $491,475. Source: Michael email 12/31.",
    });

    await upsertTask(scope, "harvest-ridge", "Local at Hutto", (task) => /verabank.*site visit|chief credit officer/i.test(text(task.title)), {
      id: "task-hutto-verabank-visit", title: "VeraBank site visit with chief credit officer",
      dueDate: "2027-01-07", dueLabel: "Thu Jan 7 morning", court: "Taylor", externalParty: "Scott Daniels / VeraBank",
      notes: "Taylor proposed Thu 2027-01-07 morning. Awaiting confirmation.",
    });

    await upsertTask(scope, "easton-park", "Local at Easton Park", (task) => /com-2670102|ozk title commitment/i.test(text(task.title)), {
      id: "task-easton-ozk-title", title: "Updated OZK title commitment GF COM-2670102",
      dueDate: "2026-12-31", dueLabel: "Dec 31", court: "Developer Engineer", externalParty: "Aaron Thomason (CBD)",
      notes: "Updated OZK title commitment GF COM-2670102 issued 12/31. T-23 pending survey, T-35 unavailable on construction loans, new exception 10zz Spectrum memo. ALTA surveyor Aaron Thomason (CBD) to confirm easements.",
    });

    await upsertTask(scope, "easton-park", "Local at Easton Park", (task) => /ozk loan agreement draft/i.test(text(task.title)), {
      id: "task-easton-ozk-loan-draft", title: "OZK Loan Agreement draft review",
      dueDate: "2026-12-31", dueLabel: "Dec 31", court: "Developer Legal", externalParty: "Parker Poe / lender counsel",
      notes: "OZK Loan Agreement draft received from lender counsel on 12/31. Parker Poe is reviewing guaranty and note comments.",
    });

    const milestones = await sql<Row>("select id, title from milestones where scope = $1 and project_id = 'easton-park'", [scope]);
    if (!milestones.some((row) => text(row.id) === "ms-easton-ozk-call" || /ozk call/i.test(text(row.title)))) {
      await sql(
        `insert into milestones (scope, id, project_id, kind, title, due_date, due_label, notes, updated_at, updated_by)
         values ($1,'ms-easton-ozk-call','easton-park','Call','OZK call','2027-01-04','Jan 4, 9:00 AM CT','OZK call 2027-01-04 9:00 AM CT.',$2,$3) on conflict do nothing`,
        [scope, new Date().toISOString(), ACTOR],
      );
    }
    await logChange(scope, { action: "added", projectId: "easton-park", projectName: "Local at Easton Park", title: "OZK call", detail: "OZK call 2027-01-04 9:00 AM CT." });

    await upsertTask(scope, "mlk-tannehill", "Avenue at MLK", (task) => /resend title commitment to bryce/i.test(text(task.title)), {
      id: "task-mlk-bryce-alta", title: "Resend title commitment to Bryce at Kimley-Horn for ALTA",
      dueDate: "2027-01-04", dueLabel: "Jan 4", court: "Michael", externalParty: "Bryce / Kimley-Horn",
      notes: "Resend the title commitment to Bryce at Kimley-Horn for ALTA. Ryan Taylor says it is not his project.",
    });

    await upsertTask(scope, "mlk-tannehill", "Avenue at MLK", (task) => /corporate resolution|sw key corporate/i.test(text(task.title)), {
      id: "task-mlk-swkey-resolution", title: "SW Key corporate resolution and proof of registration",
      dueLabel: "Before closing", court: "Developer Legal", externalParty: "Mona / Southwest Key",
      notes: "Seller to deliver the SW Key corporate resolution and proof of registration before closing. Title objection letter after New Year. Court: Developer Legal (Mona).",
    });

    await upsertTask(scope, "ridge-west", "Ridge West", (task) => /ccmc draft management/i.test(text(task.title)), {
      id: "task-ridge-ccmc", title: "CCMC draft management agreements",
      dueLabel: "Waiting on CCMC", court: "Developer Legal", externalParty: "CCMC (Andy Babbitt and Ty Armstrong)",
      notes: "Requested from Andy Babbitt and Ty Armstrong. Needed for HOA docs. Waiting on CCMC.",
    });
    await upsertTask(scope, "blue-sky", "Blue Sky Lockhart", (task) => /ccmc draft management/i.test(text(task.title)), {
      id: "task-bluesky-ccmc", title: "CCMC draft management agreements",
      dueLabel: "Waiting on CCMC", court: "Developer Legal", externalParty: "CCMC (Andy Babbitt and Ty Armstrong)",
      notes: "Requested from Andy Babbitt and Ty Armstrong. Needed for HOA docs. Waiting on CCMC.",
    });

    await upsertTask(scope, "blue-sky", "Blue Sky Lockhart", (task) => text(task.id) === "task-bluesky-lgi-title" || /2609619/i.test(text(task.title)), {
      id: "task-bluesky-lgi-title", title: "LGI title commitment GF# 2609619-COM",
      court: "Developer Legal", externalParty: "Independence Title (Song Jin)",
      notes: "LGI Ph 1A and 2 title commitment GF 2609619 is being updated by Independence (Song Jin). Insured: LGI Homes - Texas, LLC. Waiting on title.",
    });

    await upsertTask(scope, "blue-sky", "Blue Sky Lockhart", (task) => /harry\/cai follow-up package|harry\/cai follow-up/i.test(text(task.title)), {
      id: "task-bluesky-harry-cai-package", title: "Harry/Cai follow-up package",
      dueLabel: "Taylor review", court: "Taylor", externalParty: "Harry / Cai", decision: true, critical: true,
      notes: "LP note model and letters. Taylor detailed review before sending. Issues: Phase 2 interest about $1.8MM over the LP 10% rule, land release, and TIP number. Court: Taylor. Decision.",
    });

    await upsertTask(scope, "atlas-ranch", "Atlas Ranch", (task) => text(task.id) === "task-atlas-jswsc-nsa" || /jswsc nsa/i.test(text(task.title)), {
      id: "task-atlas-jswsc-nsa", title: "JSWSC NSA fee structure and reconciled redline",
      dueDate: "2027-01-31", dueLabel: "Jan 31, 2027", court: "MUD Legal", externalParty: "ABHR / Taylor", critical: true,
      notes: "Michael directed ABHR to limit redlines: Phase 1 524 LUEs, total 1,117. Taylor is requesting a Monday call on NSSA comments. Hard deadline 2027-01-31.",
    });

    await upsertTask(scope, "atlas-ranch", "Atlas Ranch", (task) => /project reserve reconciliation|cameron/i.test(text(task.title)), {
      id: "task-atlas-cameron-recon", title: "Project Reserve Reconciliation responses",
      dueDate: "2026-12-31", dueLabel: "Sent Dec 31", court: "Taylor", externalParty: "Cameron Randa / lender",
      notes: "Responses sent to Cameron Randa on 12/31. Waiting on lender.",
    });

    await sql(
      `update pursuits set status = 'Under Review', next_step = $2, summary = $3, updated_at = $4, updated_by = $5 where scope = $1 and id = 'pu-krause'`,
      [scope, "Taylor review, then mail to the family. Court: Taylor.", "LOI drafting. Quest Realty, John Cummings. About 30 ac north at $5/SF (about $6.5MM), $100K EM, 240-day feasibility, close +60 days.", new Date().toISOString(), ACTOR],
    );
    await logChange(scope, { action: "updated", projectId: "other-pursuits", projectName: "Other Pursuits", title: "Krause Tract", detail: "LOI drafted. Taylor review then mail to family." });

    await upsertTask(scope, "other-pursuits", "Other Pursuits", (task) => /krause/i.test(text(task.title)) && /loi/i.test(text(task.title)), {
      id: "task-krause-loi", title: "Krause Tract LOI",
      dueLabel: "LOI drafting", court: "Taylor", externalParty: "John Cummings / Quest Realty",
      notes: "LOI drafted: about 30 ac north at $5/SF (about $6.5MM), $100K EM, 240-day feasibility, close +60 days. Taylor review then mail to family.",
    });

    await upsertTask(scope, "other-pursuits", "Other Pursuits", (task) => /wild ridge/i.test(text(task.title)), {
      id: "task-wild-ridge-meeting", title: "Wild Ridge deal-structure meeting",
      dueDate: "2027-01-04", dueLabel: "Jan 4, 11:00 AM CT", court: "Taylor", externalParty: "Heritage / Meritage",
      notes: "Meeting Mon 2027-01-04 at 11:00 AM CT at the office. Heritage/Meritage.",
    });
    await sql(
      `update pursuits set next_step = $2, updated_at = $3, updated_by = $4 where scope = $1 and id = 'pu-wild-ridge'`,
      [scope, "Meeting Mon 2027-01-04 11:00 AM CT at the office. Heritage/Meritage. Court: Taylor.", new Date().toISOString(), ACTOR],
    );

    await sql(
      `insert into hub_meta (scope, key, value) values ($1, 'revision', $2) on conflict (scope, key) do update set value = excluded.value`,
      [scope, `${Date.now()}`],
    );
  } catch (error) {
    await sql("delete from hub_meta where scope = $1 and key = $2", [scope, SYNC_KEY]);
    throw error;
  }
}
