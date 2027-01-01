import { sql } from "./db";
import type { CourtChoice, DataScope } from "./types";

const SYNC_KEY = "daily_sync_20261231";
const ACTOR = "Daily sync 2026-12-31";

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
      `act-daily-20261231-${Math.random().toString(36).slice(2, 10)}`,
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

async function insertTask(scope: DataScope, task: {
  id: string; projectId: string; title: string; status?: "open" | "done"; dueDate?: string | null; dueLabel?: string;
  court: CourtChoice; externalParty?: string; notes: string; critical?: boolean;
}): Promise<void> {
  await sql(
    `insert into tasks (
      scope, id, project_id, title, status, critical, due_date, due_label, court, external_party,
      is_decision, comments, direction, notes, updated_at, updated_by
    ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,false,'[]'::jsonb,'We Owe',$11,$12,$13)
    on conflict do nothing`,
    [scope, task.id, task.projectId, task.title, task.status ?? "open", Boolean(task.critical), task.dueDate ?? null, task.dueLabel ?? "", task.court, task.externalParty ?? "", task.notes, new Date().toISOString(), ACTOR],
  );
}

async function upsertTask(
  scope: DataScope,
  projectId: string,
  fallbackName: string,
  match: (task: Row) => boolean,
  task: {
    id: string; projectId: string; title: string; dueDate?: string | null; dueLabel?: string;
    court: CourtChoice; externalParty?: string; notes: string; critical?: boolean;
  },
  close = false,
): Promise<void> {
  const name = await projectName(scope, projectId, fallbackName);
  const existing = await findTask(scope, projectId, match);
  if (!existing) {
    await insertTask(scope, { ...task, status: close ? "done" : "open" });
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
      external_party = $9, notes = $10, updated_at = $11, updated_by = $12
     where scope = $1 and id = $2`,
    [
      scope, text(existing.id), task.title, status, task.critical ?? Boolean(existing.critical),
      task.dueDate === undefined ? existing.due_date ?? null : task.dueDate,
      task.dueLabel ?? text(existing.due_label), task.court, task.externalParty ?? text(existing.external_party),
      mergeNotes(text(existing.notes), task.notes), new Date().toISOString(), ACTOR,
    ],
  );
  await logChange(scope, {
    action: close && text(existing.status) !== "done" ? "checked_off" : "updated",
    projectId, projectName: name, title: task.title, detail: task.notes,
  });
}

async function upsertDraw(scope: DataScope, draw: {
  id: string; projectId: string; kind: string; label: string; vendor: string; amount: string; status: string; notes: string;
  match: (row: Row) => boolean;
}): Promise<void> {
  const rows = await sql<Row>("select * from draws where scope = $1 and project_id = $2", [scope, draw.projectId]);
  const existing = rows.find((row) => text(row.id) === draw.id || draw.match(row));
  if (!existing) {
    await sql(
      `insert into draws (scope, id, project_id, kind, label, vendor, amount, status, submitted_on, funded_on, notes, updated_at, updated_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,'Dec 30','',$9,$10,$11) on conflict do nothing`,
      [scope, draw.id, draw.projectId, draw.kind, draw.label, draw.vendor, draw.amount, draw.status, draw.notes, new Date().toISOString(), ACTOR],
    );
  } else if (text(existing.status) !== "Funded") {
    await sql(
      `update draws set amount = $3, status = $4, submitted_on = $5, notes = $6, updated_at = $7, updated_by = $8 where scope = $1 and id = $2`,
      [scope, text(existing.id), draw.amount, draw.status, text(existing.submitted_on) || "Dec 30", mergeNotes(text(existing.notes), draw.notes), new Date().toISOString(), ACTOR],
    );
  }
  const name = await projectName(scope, draw.projectId, draw.projectId);
  await logChange(scope, { action: existing ? "updated" : "added", projectId: draw.projectId, projectName: name, title: draw.label, detail: draw.notes });
}

async function addMilestone(scope: DataScope, milestone: {
  id: string; projectId: string; kind: string; title: string; dueDate: string; dueLabel: string; notes: string;
}): Promise<void> {
  const rows = await sql<Row>("select id, title from milestones where scope = $1 and project_id = $2", [scope, milestone.projectId]);
  const existing = rows.find((row) => text(row.id) === milestone.id || text(row.title) === milestone.title);
  if (!existing) {
    await sql(
      `insert into milestones (scope, id, project_id, kind, title, due_date, due_label, notes, updated_at, updated_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) on conflict do nothing`,
      [scope, milestone.id, milestone.projectId, milestone.kind, milestone.title, milestone.dueDate, milestone.dueLabel, milestone.notes, new Date().toISOString(), ACTOR],
    );
  }
  const name = await projectName(scope, milestone.projectId, milestone.projectId);
  await logChange(scope, { action: existing ? "updated" : "added", projectId: milestone.projectId, projectName: name, title: milestone.title, detail: milestone.notes });
}

async function refreshHortonClose(scope: DataScope): Promise<void> {
  const rows = await sql<Row>("select * from milestones where scope = $1 and project_id = 'atlas-ranch'", [scope]);
  const existing = rows.find((row) => text(row.id) === "ms-atlas-close" || /horton lot closing/i.test(text(row.title)));
  if (!existing) {
    await addMilestone(scope, {
      id: "ms-atlas-close", projectId: "atlas-ranch", kind: "Closing", title: "D.R. Horton lot closing",
      dueDate: "2027-02-04", dueLabel: "Feb 4", notes: "Closing moved to Thu 2/4. Closings Tuesday through Thursday only.",
    });
    return;
  }
  if (text(existing.due_date).slice(0, 10) === "2027-02-04") return;
  await sql(
    `update milestones set due_date = '2027-02-04', due_label = 'Feb 4', notes = $3, updated_at = $4, updated_by = $5
     where scope = $1 and id = $2`,
    [scope, text(existing.id), mergeNotes(text(existing.notes), "Closing moved to Thu 2/4. Closings Tuesday through Thursday only."), new Date().toISOString(), ACTOR],
  );
}

export async function applyDailySync20261231(scope: DataScope): Promise<void> {
  const claimed = await sql<{ key: string }>(
    `insert into hub_meta (scope, key, value) values ($1, $2, '1') on conflict (scope, key) do nothing returning key`,
    [scope, SYNC_KEY],
  );
  if (!claimed.length) {
    await refreshHortonClose(scope);
    return;
  }

  try {
    await upsertTask(scope, "atlas-ranch", "Atlas Ranch", (task) => /2053\.01-006/i.test(text(task.title)), {
      id: "task-atlas-lsi-006", projectId: "atlas-ranch", title: "LSI invoice 2053.01-006 ($2,425)",
      dueDate: "2026-12-30", dueLabel: "Approved Dec 30", court: "Michael", externalParty: "LSI",
      notes: "LSI invoice 2053.01-006 approved.",
    }, true);
    await upsertDraw(scope, {
      id: "draw-lsi-006", projectId: "atlas-ranch", kind: "Soft Cost Invoice", label: "LSI invoice 2053.01-006",
      vendor: "LSI", amount: "$2,425", status: "Approved", notes: "Approved. Atlas construction soft cost.",
      match: (row) => /2053\.01-006/.test(text(row.label)),
    });

    await upsertTask(scope, "ridge-west", "Ridge West", (task) => text(task.id) === "ridge-west:1" || /lgi \$572,200 earnest money/i.test(text(task.title)), {
      id: "ridge-west:1", projectId: "ridge-west", title: "LGI $572,200 earnest money wire & signed 4th Amendment",
      court: "Developer Legal", externalParty: "Independence Title",
      notes: "Song Jin (Independence Title) issued the LGI $572,200 earnest money receipt on 12/30 at 2:35 PM CT.",
    }, true);

    await upsertTask(scope, "ridge-west", "Ridge West", (task) => /tirz market study/i.test(text(task.title)), {
      id: "task-ridge-tirz", projectId: "ridge-west", title: "High Road improvements TIRZ market study",
      dueDate: "2026-12-30", dueLabel: "Sent Dec 30", court: "Michael", externalParty: "Zonda / Aaron Jones",
      notes: "Hays TIRZ market study sent by Zonda to Aaron on 12/30 at 9:05 AM CT.",
    }, true);

    await upsertTask(scope, "easton-park", "Local at Easton Park", (task) => /hlr invoice 24350-19/i.test(text(task.title)), {
      id: "task-easton-hlr-24350", projectId: "easton-park", title: "HLR invoice 24350-19",
      dueDate: "2026-12-30", dueLabel: "Approved", court: "Monica", externalParty: "HLR",
      notes: "HLR invoice 24350-19 approved. Easton architectural.",
    }, true);

    await upsertTask(scope, "atlas-ranch", "Atlas Ranch", (task) => /fisher env/i.test(text(task.title)), {
      id: "task-atlas-fisher-350", projectId: "atlas-ranch", title: "Fisher Environmental $350 invoice",
      dueDate: "2026-12-30", dueLabel: "Approved", court: "Monica", externalParty: "Fisher Environmental",
      notes: "Fisher Environmental $350 approved. Atlas construction.",
    }, true);

    await upsertTask(scope, "atlas-ranch", "Atlas Ranch", (task) => /irrigation meter application/i.test(text(task.title)), {
      id: "atlas-ranch:4", projectId: "atlas-ranch", title: "Sign HOA irrigation meter application & send Lamar billboard creative (Dec 31)",
      court: "Michael", externalParty: "Danna Oakes",
      notes: "Danna assigned irrigation addresses: 100.5 Cecil Cir and 100.5 Windgap Dr.",
    });

    await upsertDraw(scope, {
      id: "draw-req7", projectId: "blue-sky", kind: "MUD Requisition", label: "Req #7", vendor: "Chisholm MUD No. 1",
      amount: "$2,333,746.05", status: "Submitted",
      notes: "Req #7 $2,333,746.05 plus Prosperity Draw #7 $1,079,740.87 totals $3,413,486.92. Ty approved; about $320K flagged ineligible. Submitted to UMB 12/30 at 2:10 PM CT; UMB (Rob Rodriguez) received it at 2:28 PM CT. CWB payment terms: December invoices paid Jan 10.",
      match: (row) => /^req\s*#?\s*7$/i.test(text(row.label).trim()),
    });
    await upsertDraw(scope, {
      id: "draw-prosperity-7", projectId: "blue-sky", kind: "Lender Draw", label: "Prosperity Draw #7", vendor: "Prosperity Bank",
      amount: "$1,079,740.87", status: "Submitted",
      notes: "Prosperity Draw #7 $1,079,740.87. Sources doc revised by Monica. $568,192 sources-over-costs variance being traced (Michael, 4:43 PM CT). CWB payment terms: December invoices paid Jan 10.",
      match: (row) => /prosperity draw #7/i.test(text(row.label)),
    });

    await upsertTask(scope, "atlas-ranch", "Atlas Ranch", (task) => /draft settlement statement|horton.*settlement/i.test(text(task.title)), {
      id: "task-atlas-horton-settlement", projectId: "atlas-ranch", title: "D.R. Horton draft settlement statement",
      dueDate: "2027-02-04", dueLabel: "Closing Feb 4", court: "Taylor", externalParty: "Mona / D.R. Horton", critical: true,
      notes: "Taylor circulated the draft settlement statement on 12/30 at 4:00 PM CT. Michael markup at 5:20 PM CT: closing moved to Thu 2/4 (Tue–Thu only), net about $4.8MM, tax certs $2,899, proration $22,617, 2026 taxes $31,810 unpaid on R341604/R669655 to confirm paid. Hold firm on the about $411K HOA shortfall escrow. Mona is OOO. Court: Taylor/Mona.",
    });

    await upsertTask(scope, "atlas-ranch", "Atlas Ranch", (task) => /jswsc nsa|nssa/i.test(text(task.title)), {
      id: "task-atlas-jswsc-nsa", projectId: "atlas-ranch", title: "JSWSC NSA fee structure and reconciled redline",
      dueDate: "2027-01-31", dueLabel: "Jan 31, 2027", court: "Michael", externalParty: "Jordan / Duggan (ABHR) / Ryan Harper", critical: true,
      notes: "Jordan extended the current fee structure to Jan 31, 2027, hard, for signatures and payments. All correspondence goes through Jordan. Duggan (ABHR) sent a reconciled NSSA redline with deal-point differences at 6:50 PM CT for Michael/Taylor review. Ryan Harper is still reviewing. Court: Michael/Taylor.",
    });

    await upsertTask(scope, "atlas-ranch", "Atlas Ranch", (task) => /billboard.*artwork|directional sign artwork/i.test(text(task.title)), {
      id: "task-atlas-billboard-art", projectId: "atlas-ranch", title: "Carolyn billboard and directional sign artwork approval",
      dueDate: "2027-01-04", dueLabel: "Jan 4, 12:00 PM", court: "Bradley", externalParty: "Carolyn / Michael", critical: true,
      notes: "Artwork approval due Mon 1/4 at 12:00 PM. Contracts start 1/18. Michael likes it and asked Bradley about the lows-200s language and D.R. Horton feedback. Carolyn wants a site meeting on CR 344 next week. Court: Bradley/Michael.",
    });

    await upsertTask(scope, "atlas-ranch", "Atlas Ranch", (task) => /coby shaw|meter box proposal/i.test(text(task.title)), {
      id: "task-atlas-coby-meter", projectId: "atlas-ranch", title: "Coby Shaw WWTF meter box proposal",
      dueLabel: "Open", court: "Taylor", externalParty: "Coby Shaw (JL Gray)",
      notes: "Coby Shaw (JL Gray) sent the WWTF meter box proposal. Michael asked whether Atlas can sign or whether CWB should sign.",
    });

    await upsertTask(scope, "atlas-ranch", "Atlas Ranch", (task) => /si enviro irrigation|fee letters\/application/i.test(text(task.title)), {
      id: "task-atlas-si-enviro", projectId: "atlas-ranch", title: "SI Enviro irrigation meter fee letters, application, and CSAs",
      dueLabel: "Open", court: "Michael", externalParty: "Danna / Monica",
      notes: "Danna sent SI Enviro irrigation meter fee letters, application, and CSAs. Need review and checks. Court: Michael/Monica.",
    });

    await upsertTask(scope, "ridge-west", "Ridge West", (task) => /winstead hoa docs/i.test(text(task.title)), {
      id: "task-ridge-winstead-hoa", projectId: "ridge-west", title: "Winstead HOA docs",
      dueLabel: "None recorded yet", court: "Developer Legal", externalParty: "Winstead (Dawn/Preston)",
      notes: "No HOA docs recorded yet. Michael sent changes at 5:02 PM CT: LGI 4th Amendment leasing, builder assessments, $250 working capital, Niederwald ETJ fixes. Directors are Michael Lee, Clark Wilson, and Bradley Wilson, matching Atlas. Court: Winstead (Dawn/Preston).",
    });

    await upsertTask(scope, "ridge-west", "Ridge West", (task) => /ubank update call/i.test(text(task.title)), {
      id: "task-ridge-ubank-call", projectId: "ridge-west", title: "UBank update call",
      dueDate: "2027-01-04", dueLabel: "Jan 4, 3:00 PM CT", court: "Taylor", externalParty: "Ann Hall / UBank",
      notes: "UBank update call set for Mon 1/4 at 3:00 PM CT. Ann Hall invite.",
    });

    await upsertTask(scope, "ridge-west", "Ridge West", (task) => /high road improvements.*decision|high road capital/i.test(text(task.title)), {
      id: "task-ridge-high-road-decision", projectId: "ridge-west", title: "High Road improvements capital decision",
      dueLabel: "Open", court: "Michael", externalParty: "Taylor",
      notes: "Michael thinks High Road improvements are worth it but need more capital. Taylor wants to discuss. Decision: Michael/Taylor.",
    });

    await upsertTask(scope, "ridge-west", "Ridge West", (task) => /hcisd prelim survey/i.test(text(task.title)), {
      id: "task-ridge-hcisd-survey", projectId: "ridge-west", title: "HCISD prelim survey final signed and sealed survey",
      dueLabel: "Pending final survey", court: "Developer Engineer", externalParty: "GMH Team",
      notes: "GMH Team OK'd the HCISD prelim survey pending the final signed and sealed survey and field notes.",
    });

    await upsertTask(scope, "harvest-ridge", "Local at Hutto", (task) => /spectrum bulk/i.test(text(task.title)), {
      id: "task-hutto-spectrum", projectId: "harvest-ridge", title: "Spectrum Bulk Service Agreement and Memorandum",
      dueLabel: "Ready to execute", court: "Taylor", externalParty: "Bradley / Cole Claunch / Brad",
      notes: "Spectrum Bulk Service Agreement and Memorandum are executable. Cole Claunch confirmed at 4:50 PM CT; BBCG OK. Michael: circulate for signatures. On Taylor's desk to execute and notarize. W-9 requested from Brad. Court: Taylor/Bradley.",
    });

    await upsertTask(scope, "harvest-ridge", "Local at Hutto", (task) => /43\.56|buyout/i.test(text(task.title)), {
      id: "task-hutto-buyout", projectId: "harvest-ridge", title: "Hutto buyout budget and plan review",
      dueLabel: "Breakout coming", court: "Taylor", externalParty: "Paul Thiessen / Matt Loos (Olsson)",
      notes: "Budget confirmed at $43.56MM buyout (Paul Thiessen). Civil is not final; breakout coming. Olsson (Matt Loos) plan review update is in progress.",
    });

    await upsertTask(scope, "easton-park", "Local at Easton Park", (task) => /ozk guaranty|guaranty & environmental/i.test(text(task.title)), {
      id: "task-easton-ozk-package", projectId: "easton-park", title: "Bank OZK guaranty & environmental indemnity comments",
      court: "Developer Legal", externalParty: "Heather Smith / Taylor",
      notes: "Heather sent the wrong redline; a corrected one is coming. Taylor items 10.17 and 10.18(b) are open. Lender counsel comments on Note, Guaranty, and HMIA arrived at 4:59 PM CT.",
    });

    await upsertTask(scope, "blue-sky", "Blue Sky Lockhart", (task) => /co 9 water import/i.test(text(task.title)), {
      id: "blue-sky:2", projectId: "blue-sky", title: "CO 9 water import write-up ($230,670) & Jan 5 MUD consultant reports",
      court: "Developer Engineer", externalParty: "Kimley-Horn / Ty",
      notes: "Ty says the water import CO $230,670 is covered by the KH memo, in the engineering report, item 6. CFO item.",
    });

    await upsertTask(scope, "blue-sky", "Blue Sky Lockhart", (task) => /water tower heavy-equipment|heavy-equipment call/i.test(text(task.title)), {
      id: "task-bluesky-tower-call", projectId: "blue-sky", title: "Water tower heavy-equipment call",
      dueDate: "2027-01-05", dueLabel: "Jan 5 or Jan 7", court: "Michael", externalParty: "Richard Gallegos",
      notes: "Richard Gallegos offers Tue 1/5 or Thu 1/7. Michael asked the team what works.",
    });

    await upsertTask(scope, "other-pursuits", "Other Pursuits", (task) => /wild ridge/i.test(text(task.title)), {
      id: "task-wild-ridge-meeting", projectId: "other-pursuits", title: "Wild Ridge deal-structure meeting",
      dueDate: "2027-01-04", dueLabel: "Teams Jan 4, 11 AM; in person Jan 6", court: "Taylor", externalParty: "Meritage",
      notes: "Teams meeting Mon 1/4 at 11 AM proposed, in person Wed 1/6. Michael has the Blue Sky MUD board Tue 1/5 at 12 PM. Meritage sent the Teams invite.",
    });
    await sql(
      `update pursuits set next_step = $2, updated_at = $3, updated_by = $4 where scope = $1 and id = 'pu-wild-ridge'`,
      [scope, "Teams Mon 2027-01-04 11:00 AM CT proposed; in person Wed 1/6. Court: Taylor.", new Date().toISOString(), ACTOR],
    );

    await upsertTask(scope, "other-pursuits", "Other Pursuits", (task) => /agr.*title|gf 2626766/i.test(text(task.title)), {
      id: "task-agr-title", projectId: "other-pursuits", title: "AGR additional title objections (GF 2626766)",
      dueLabel: "Open", court: "Developer Legal", externalParty: "Zach Summers",
      notes: "AGR (GF 2626766) additional title objections. Zach Summers is coordinating the response.",
    });

    await upsertTask(scope, "mlk-tannehill", "Avenue at MLK", (task) => /title commitment/i.test(text(task.title)), {
      id: "mlk-tannehill:1", projectId: "mlk-tannehill", title: "Title commitment (10 days after Dec 21 PSA Effective Date)",
      dueDate: "2026-12-31", dueLabel: "Dec 31", court: "Developer Legal", externalParty: "Independence Title / GMH Team",
      notes: "Michael followed up with the GMH Team on 12/30 at 6:01 PM CT. Title commitment is due today, 12/31.",
    });

    await addMilestone(scope, {
      id: "ms-easton-harry-cai", projectId: "easton-park", kind: "Meeting", title: "Harry and Cai in office",
      dueDate: "2026-12-31", dueLabel: "Dec 31, 8–11 AM CT", notes: "Harry and Cai in office 8–11 AM CT. Taylor invite.",
    });
    await refreshHortonClose(scope);

    await upsertTask(scope, "atlas-ranch", "Atlas Ranch", (task) => /horton title objection/i.test(text(task.title)), {
      id: "task-atlas-jswsc-release", projectId: "atlas-ranch", title: "Horton title objection (JSWSC easement)",
      dueDate: "2026-12-28", dueLabel: "Cure lapsed Dec 28", court: "Developer Legal", externalParty: "Mona / JSWSC", critical: true,
      notes: "Cure lapsed 12/28. Mona is OOO. Still overdue.",
    });

    await sql(
      `insert into hub_meta (scope, key, value) values ($1, 'revision', $2) on conflict (scope, key) do update set value = excluded.value`,
      [scope, `${Date.now()}`],
    );
  } catch (error) {
    await sql("delete from hub_meta where scope = $1 and key = $2", [scope, SYNC_KEY]);
    throw error;
  }
}
