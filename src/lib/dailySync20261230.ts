import { sql } from "./db";
import type { CourtChoice, DataScope } from "./types";

const SYNC_KEY = "daily_sync_20261230";
const ACTOR = "Daily sync 2026-12-30";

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
      `act-daily-20261230-${Math.random().toString(36).slice(2, 10)}`,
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

async function tasksFor(scope: DataScope, projectId: string): Promise<Row[]> {
  return sql<Row>("select * from tasks where scope = $1 and project_id = $2", [scope, projectId]);
}

async function findTask(scope: DataScope, projectId: string, match: (task: Row) => boolean): Promise<Row | undefined> {
  return (await tasksFor(scope, projectId)).find(match);
}

async function insertTask(
  scope: DataScope,
  task: {
    id: string;
    projectId: string;
    title: string;
    status?: "open" | "done";
    dueDate?: string | null;
    dueLabel?: string;
    court: CourtChoice;
    externalParty?: string;
    notes: string;
    critical?: boolean;
  },
): Promise<void> {
  await sql(
    `insert into tasks (
      scope, id, project_id, title, status, critical, due_date, due_label, court, external_party,
      is_decision, comments, direction, notes, updated_at, updated_by
    ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,false,'[]'::jsonb,'We Owe',$11,$12,$13)
    on conflict do nothing`,
    [
      scope,
      task.id,
      task.projectId,
      task.title,
      task.status ?? "open",
      Boolean(task.critical),
      task.dueDate ?? null,
      task.dueLabel ?? "",
      task.court,
      task.externalParty ?? "",
      task.notes,
      new Date().toISOString(),
      ACTOR,
    ],
  );
}

async function upsertTask(
  scope: DataScope,
  projectId: string,
  fallbackName: string,
  match: (task: Row) => boolean,
  task: Parameters<typeof insertTask>[1],
  options?: { close?: boolean; reopen?: boolean },
): Promise<void> {
  const name = await projectName(scope, projectId, fallbackName);
  const existing = await findTask(scope, projectId, match);
  if (!existing) {
    await insertTask(scope, { ...task, status: options?.close ? "done" : task.status ?? "open" });
    await logChange(scope, {
      action: options?.close ? "checked_off" : "added",
      projectId,
      projectName: name,
      title: task.title,
      detail: task.notes,
    });
    return;
  }
  if (text(existing.status) === "archived") {
    await logChange(scope, {
      action: "updated",
      projectId,
      projectName: name,
      title: text(existing.title),
      detail: "Left the archived task in place.",
    });
    return;
  }
  const status = options?.close ? "done" : text(existing.status) === "done" && !options?.reopen ? "done" : "open";
  await sql(
    `update tasks set title = $3, status = $4, critical = $5, due_date = $6, due_label = $7, court = $8,
      external_party = $9, notes = $10, updated_at = $11, updated_by = $12
     where scope = $1 and id = $2`,
    [
      scope,
      text(existing.id),
      task.title || text(existing.title),
      status,
      task.critical ?? Boolean(existing.critical),
      task.dueDate === undefined ? existing.due_date ?? null : task.dueDate,
      task.dueLabel ?? text(existing.due_label),
      task.court,
      task.externalParty ?? text(existing.external_party),
      mergeNotes(text(existing.notes), task.notes),
      new Date().toISOString(),
      ACTOR,
    ],
  );
  await logChange(scope, {
    action: options?.close && text(existing.status) !== "done" ? "checked_off" : "updated",
    projectId,
    projectName: name,
    title: task.title || text(existing.title),
    detail: task.notes,
  });
}

async function upsertDraw(
  scope: DataScope,
  draw: {
    id: string;
    projectId: string;
    kind: string;
    label: string;
    vendor: string;
    amount: string;
    status: string;
    notes: string;
    match: (row: Row) => boolean;
  },
): Promise<void> {
  const rows = await sql<Row>("select * from draws where scope = $1 and project_id = $2", [scope, draw.projectId]);
  const existing = rows.find((row) => text(row.id) === draw.id || draw.match(row));
  if (!existing) {
    await sql(
      `insert into draws (scope, id, project_id, kind, label, vendor, amount, status, submitted_on, funded_on, notes, updated_at, updated_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,'','',$9,$10,$11) on conflict do nothing`,
      [scope, draw.id, draw.projectId, draw.kind, draw.label, draw.vendor, draw.amount, draw.status, draw.notes, new Date().toISOString(), ACTOR],
    );
  } else if (text(existing.status) !== "Funded") {
    await sql(
      `update draws set status = $3, notes = $4, amount = $5, updated_at = $6, updated_by = $7 where scope = $1 and id = $2`,
      [scope, text(existing.id), draw.status, mergeNotes(text(existing.notes), draw.notes), draw.amount || text(existing.amount), new Date().toISOString(), ACTOR],
    );
  }
  const name = await projectName(scope, draw.projectId, draw.projectId);
  await logChange(scope, {
    action: existing ? "updated" : "added",
    projectId: draw.projectId,
    projectName: name,
    title: draw.label,
    detail: draw.notes,
  });
}

async function updatePursuit(scope: DataScope, id: string, name: string, nextStep: string, summary: string): Promise<void> {
  const rows = await sql<Row>("select * from pursuits where scope = $1 and (id = $2 or lower(name) = lower($3))", [scope, id, name]);
  if (!rows.length) {
    await sql(
      `insert into pursuits (scope, id, name, location, scale, summary, next_step, status, updated_at, updated_by)
       values ($1,$2,$3,'','',$4,$5,'Under Review',$6,$7) on conflict do nothing`,
      [scope, id, name, summary, nextStep, new Date().toISOString(), ACTOR],
    );
  } else {
    await sql(
      `update pursuits set next_step = $3, summary = $4, updated_at = $5, updated_by = $6 where scope = $1 and id = $2`,
      [scope, text(rows[0].id), nextStep, mergeNotes(text(rows[0].summary), summary), new Date().toISOString(), ACTOR],
    );
  }
  await logChange(scope, {
    action: rows.length ? "updated" : "added",
    projectId: "other-pursuits",
    projectName: "Other Pursuits",
    title: name,
    detail: nextStep,
  });
}

async function appendProjectNote(scope: DataScope, projectId: string, note: string): Promise<void> {
  const rows = await sql<{ notes: string }>("select notes from projects where scope = $1 and id = $2", [scope, projectId]);
  if (!rows.length || text(rows[0].notes).includes(note)) return;
  const current = text(rows[0].notes).trim();
  await sql(
    "update projects set notes = $3, updated_at = $4, updated_by = $5 where scope = $1 and id = $2",
    [scope, projectId, current ? `${current}\n${note}` : note, new Date().toISOString(), ACTOR],
  );
}

async function repairLenderConsents(scope: DataScope): Promise<void> {
  const lender = await findTask(scope, "blue-sky", (task) => text(task.id) === "task-bluesky-lender-consents");
  if (lender && /corrective filing for infrastructure covenant/i.test(text(lender.title))) {
    await sql(
      `update tasks set title = $3, court = 'Michael', due_date = '2027-01-08', due_label = 'Next week',
        external_party = 'Prosperity Bank and UMB', notes = $4, updated_at = $5, updated_by = $6
       where scope = $1 and id = $2`,
      [
        scope,
        "task-bluesky-lender-consents",
        "Fresh lender consents for corrective filing (Prosperity, UMB)",
        "Fresh original lender consents are needed from Prosperity and UMB for the corrective filing. Waiting on Prosperity Bank and UMB.",
        new Date().toISOString(),
        ACTOR,
      ],
    );
  }
  const covenant = await findTask(scope, "blue-sky", (task) => text(task.id) === "task-bluesky-covenant");
  const covenantNote =
    "Winstead (Preston Patten / Catherine Bacon) proposes a Non-Material Correction Instrument. Mona wants to discuss with Preston. Signing and recording likely the week of 2027-01-04. Designation of Improvement Area is still open. Fresh Prosperity and UMB consents are still needed.";
  if (covenant && text(covenant.status) !== "archived" && !text(covenant.notes).includes("Non-Material Correction Instrument")) {
    await sql(
      `update tasks set notes = $3, due_label = $4, court = 'Developer Legal', external_party = $5, updated_at = $6, updated_by = $7
       where scope = $1 and id = $2`,
      [
        scope,
        "task-bluesky-covenant",
        mergeNotes(text(covenant.notes), covenantNote),
        "Week of Jan 4",
        "Winstead / Mona Ghogomu (DBC)",
        new Date().toISOString(),
        ACTOR,
      ],
    );
  }
}

export async function applyDailySync20261230(scope: DataScope): Promise<void> {
  const claimed = await sql<{ key: string }>(
    `insert into hub_meta (scope, key, value) values ($1, $2, '1')
     on conflict (scope, key) do nothing returning key`,
    [scope, SYNC_KEY],
  );
  if (!claimed.length) {
    await repairLenderConsents(scope);
    return;
  }

  try {
    await upsertTask(scope, "blue-sky", "Blue Sky Lockhart", (task) => /myblueskytx\.com|hoa website domain/i.test(text(task.title)), {
      id: "task-bluesky-domain",
      projectId: "blue-sky",
      title: "HOA website domain decision: myblueskytx.com",
      dueDate: "2026-12-29",
      dueLabel: "Approved Dec 29",
      court: "Michael",
      externalParty: "Carolyn Boden",
      notes: "Carolyn Boden approved myblueskytx.com on 12/29. Also secure matching social handles; Sara Huff is working on that.",
    }, { close: true });

    await upsertTask(scope, "blue-sky", "Blue Sky Lockhart", (task) => /ag application|ag lease/i.test(text(task.title)), {
      id: "blue-sky:1",
      projectId: "blue-sky",
      title: "2027 ag application completeness confirmation",
      dueDate: "2026-12-29",
      dueLabel: "Dec 29",
      court: "Michael",
      externalParty: "Caldwell CAD (Julia Crawford)",
      notes: "Caldwell CAD (Julia Crawford) confirmed the ag lease is active on 12/29.",
    }, { close: true });

    await upsertTask(scope, "blue-sky", "Blue Sky Lockhart", (task) => /3d massing/i.test(text(task.title)), {
      id: "task-bluesky-massing",
      projectId: "blue-sky",
      title: "3D massing exhibit",
      dueDate: "2026-12-29",
      dueLabel: "Dec 29",
      court: "Taylor",
      notes: "Taylor approved the 3D massing exhibit to print on 12/29.",
    }, { close: true });

    await upsertTask(scope, "mlk-tannehill", "Avenue at MLK", (task) => /seller survey and due diligence|seller dd delivery/i.test(text(task.title)), {
      id: "mlk-tannehill:0",
      projectId: "mlk-tannehill",
      title: "Seller survey and due diligence materials",
      court: "Developer Legal",
      externalParty: "Southwest Key",
      notes: "Seller DD delivery is complete. Reid Gilbreath confirmed on 12/29 that George's 12/28 package is everything the seller has.",
    }, { close: true });

    await upsertTask(scope, "atlas-ranch", "Atlas Ranch", (task) => /lsi invoices 003\/004|confirm payment status of lsi/i.test(text(task.title)), {
      id: "task-atlas-lsi-invoices",
      projectId: "atlas-ranch",
      title: "Confirm payment status of LSI invoices 003/004",
      dueDate: "2026-12-29",
      dueLabel: "Dec 29",
      court: "Monica",
      externalParty: "LSI",
      notes: "Michael approved LSI invoices 2053.01-003 ($7,911.25) and 2053.01-004 ($10,498.75) on 12/29 as Atlas Ph 1 soft costs, misc design. Court: Monica to pay.",
    }, { close: true });

    await upsertTask(scope, "atlas-ranch", "Atlas Ranch", (task) => /pay lsi invoices 003\/004/i.test(text(task.title)), {
      id: "task-atlas-lsi-pay",
      projectId: "atlas-ranch",
      title: "Pay LSI invoices 2053.01-003 and 2053.01-004",
      dueLabel: "After approval",
      court: "Monica",
      externalParty: "LSI",
      notes: "Approved by Michael on 12/29. Monica to pay. Atlas Ph 1 soft costs, misc design.",
    });

    await upsertDraw(scope, {
      id: "draw-lsi-003",
      projectId: "atlas-ranch",
      kind: "Soft Cost Invoice",
      label: "LSI invoice 2053.01-003",
      vendor: "LSI",
      amount: "$7,911.25",
      status: "Approved",
      notes: "Approved by Michael on 12/29. Atlas Ph 1 soft costs, misc design. Monica to pay.",
      match: (row) => /2053\.01-003/.test(text(row.label)),
    });
    await upsertDraw(scope, {
      id: "draw-lsi-004",
      projectId: "atlas-ranch",
      kind: "Soft Cost Invoice",
      label: "LSI invoice 2053.01-004",
      vendor: "LSI",
      amount: "$10,498.75",
      status: "Approved",
      notes: "Approved by Michael on 12/29. Atlas Ph 1 soft costs, misc design. Monica to pay.",
      match: (row) => /2053\.01-004/.test(text(row.label)),
    });

    await upsertTask(scope, "blue-sky", "Blue Sky Lockhart", (task) => /mh outdoor media 89769/i.test(text(task.title)), {
      id: "task-mh-outdoor-89769",
      projectId: "blue-sky",
      title: "MH Outdoor Media invoice 89769",
      dueDate: "2026-12-29",
      dueLabel: "Approved Dec 29",
      court: "Monica",
      externalParty: "MH Outdoor Media",
      notes: "Approved 12/29. Court: Monica to pay.",
    }, { close: true });
    await upsertTask(scope, "blue-sky", "Blue Sky Lockhart", (task) => /alana cribbs december/i.test(text(task.title)), {
      id: "task-bluesky-alana-dec",
      projectId: "blue-sky",
      title: "Alana Cribbs December services invoice",
      dueDate: "2026-12-29",
      dueLabel: "Approved Dec 29",
      court: "Monica",
      externalParty: "Alana Cribbs",
      notes: "Blue Sky December services invoice approved 12/29. Court: Monica to pay.",
    }, { close: true });
    await upsertTask(scope, "ridge-west", "Ridge West", (task) => /alana cribbs december/i.test(text(task.title)), {
      id: "task-ridge-alana-dec",
      projectId: "ridge-west",
      title: "Alana Cribbs December services invoice",
      dueDate: "2026-12-29",
      dueLabel: "Approved Dec 29",
      court: "Monica",
      externalParty: "Alana Cribbs",
      notes: "Ridge December services invoice approved 12/29. Court: Monica to pay.",
    }, { close: true });

    await upsertTask(scope, "atlas-ranch", "Atlas Ranch", (task) => /jswsc revised partial release|horton title objection/i.test(text(task.title)), {
      id: "task-atlas-jswsc-release",
      projectId: "atlas-ranch",
      title: "Horton title objection (JSWSC easement)",
      dueDate: "2026-12-28",
      dueLabel: "Cure period ended Dec 28",
      court: "Developer Legal",
      externalParty: "JSWSC / Horton / Mona",
      critical: true,
      notes: "Cure period ended 12/28. Mona said on 12/29 that Horton could elect to terminate for the uncured objection at any time. JSWSC release and revised alignment are still pending. Risk flagged.",
    });

    await upsertTask(scope, "atlas-ranch", "Atlas Ranch", (task) => /lot option buy-back|1st amendment \(223 lots\)/i.test(text(task.title)), {
      id: "task-atlas-horton-option",
      projectId: "atlas-ranch",
      title: "Horton lot option buy-back contract and 1st Amendment (223 lots)",
      dueDate: "2027-01-08",
      dueLabel: "Local signatures Jan 8",
      court: "Taylor",
      externalParty: "Mike Bohm / D.R. Horton",
      notes: "Mike Bohm lot option buy-back contract and 1st Amendment for 223 lots. Local signatures target 2027-01-08. Closing early Feb 2027.",
    });

    await upsertTask(scope, "atlas-ranch", "Atlas Ranch", (task) => /irrigation meter application/i.test(text(task.title)), {
      id: "atlas-ranch:4",
      projectId: "atlas-ranch",
      title: "Sign HOA irrigation meter application & send Lamar billboard creative (Dec 31)",
      court: "Michael",
      externalParty: "Danna Oakes / ABHR",
      notes: "Duggan Baker says sign the applications and set meters now. Tim Carter says double-check valves are installed. Danna Oakes is preparing the fee letter and updated application and asked for HOA account addresses and location names. Follow-up draft to Danna is in Michael's Gmail Drafts.",
    });

    await upsertTask(scope, "atlas-ranch", "Atlas Ranch", (task) => /wwtp meter box|coby shaw/i.test(text(task.title)), {
      id: "task-atlas-wwtp-meter",
      projectId: "atlas-ranch",
      title: "WWTP meter box price and WWTF remaining work",
      dueDate: "2026-12-30",
      dueLabel: "Dec 30",
      court: "Developer Engineer",
      externalParty: "Coby Shaw (JL Gray) / Jacob Taylor",
      notes: "WWTP meter box price from Coby Shaw (JL Gray) is due 2026-12-30. WWTF: operator is finishing low-voltage wiring; force main plumbing remains (Jacob Taylor).",
    });

    await upsertTask(scope, "atlas-ranch", "Atlas Ranch", (task) => /2053\.01-006/i.test(text(task.title)), {
      id: "task-atlas-lsi-006",
      projectId: "atlas-ranch",
      title: "LSI invoice 2053.01-006 ($2,425)",
      dueDate: "2026-12-30",
      dueLabel: "30 days past due",
      court: "Michael",
      externalParty: "LSI",
      critical: true,
      notes: "LSI invoice 2053.01-006 for $2,425, dated Nov 30, is now 30 days past due. Court: Michael to approve, then Monica.",
    });
    await upsertDraw(scope, {
      id: "draw-lsi-006",
      projectId: "atlas-ranch",
      kind: "Soft Cost Invoice",
      label: "LSI invoice 2053.01-006",
      vendor: "LSI",
      amount: "$2,425",
      status: "Past due",
      notes: "Dated Nov 30. Now 30 days past due as of 2026-12-30. Michael to approve, then Monica.",
      match: (row) => /2053\.01-006/.test(text(row.label)),
    });

    await upsertTask(scope, "atlas-ranch", "Atlas Ranch", (task) => /abj media/i.test(text(task.title)), {
      id: "task-atlas-abj",
      projectId: "atlas-ranch",
      title: "ABJ media inquiry response",
      dueDate: "2026-12-29",
      dueLabel: "Dec 29",
      court: "Taylor",
      notes: "Michael sent the revised draft to Taylor on 12/29 at 4:35 PM CT.",
    });

    await upsertTask(scope, "atlas-ranch", "Atlas Ranch", (task) => /cave call outcome/i.test(text(task.title)), {
      id: "atlas-ranch:1",
      projectId: "atlas-ranch",
      title: "Document Dec 23 cave call outcome",
      dueDate: "2026-12-23",
      dueLabel: "Dec 23 (Overdue)",
      court: "Michael",
      externalParty: "Crystal Hall / Gray Civil",
      notes: "Still overdue since 12/23. Michael followed up with Crystal on 12/29. Gray Civil is back 2027-01-04.",
    });

    await upsertTask(scope, "atlas-ranch", "Atlas Ranch", (task) => /road acceptance/i.test(text(task.title)), {
      id: "atlas-ranch:0",
      projectId: "atlas-ranch",
      title: "Williamson County Phase 1 road acceptance",
      dueDate: "2026-12-21",
      dueLabel: "Dec 21 (Overdue)",
      court: "Michael",
      externalParty: "Steve / Leah Bojo",
      critical: true,
      notes: "Still overdue since 12/21. Michael followed up with Steve and Leah on 12/29.",
    });

    await upsertTask(scope, "ridge-west", "Ridge West", (task) => /hcisd land swap|gf#2621863|hcisd exchange/i.test(text(task.title)) && !/feasibility extension/i.test(text(task.title)), {
      id: "task-ridge-hcisd-exchange",
      projectId: "ridge-west",
      title: "HCISD exchange closing path",
      dueDate: "2027-01-04",
      dueLabel: "Not by Jan 4",
      court: "Developer Legal",
      externalParty: "Independence Title / Mona / Eren / Mariana Evans",
      critical: true,
      notes: "Independence Title (Gay Heavilin) issued updated commitment GF#2621863-COM on 12/29 responding to the objection letter and prelim survey. Mona: a closing path exists but not by 1/4. Open items: Walton title cleanup, survey revisions (surveyor confirmation still pending via Eren), and HCISD sewer easement reservation (Mariana Evans).",
    });

    await upsertTask(scope, "ridge-west", "Ridge West", (task) => /wtg/i.test(text(task.title)), {
      id: "ridge-west:5",
      projectId: "ridge-west",
      title: "Pay The Ridge WC LP general liability renewal & respond to WTG gas easement redlines",
      court: "Developer Legal",
      externalParty: "WTG (Kevin Cannon)",
      notes: "WTG pipeline IOL packet: Mona sent the revised draft, including crossings and cover, to Kevin Cannon on 12/29. Court: WTG.",
    });

    await upsertTask(scope, "ridge-west", "Ridge West", (task) => /high road improvements tirz/i.test(text(task.title)), {
      id: "task-ridge-tirz",
      projectId: "ridge-west",
      title: "High Road improvements TIRZ market study",
      dueLabel: "Open",
      court: "Michael",
      externalParty: "Hays County (Aaron Jones)",
      notes: "Ridge West/Central. Hays County (Aaron Jones) had a positive staff meeting on 12/29 and requested a market study on tax revenues and growth.",
    });

    await upsertTask(scope, "ridge-east", "Ridge East", (task) => /graphic exhibits|comments to joe/i.test(text(task.title)), {
      id: "task-ridge-east-exhibits",
      projectId: "ridge-east",
      title: "Ridge East graphic exhibits",
      dueDate: "2026-12-29",
      dueLabel: "Dec 29",
      court: "Developer Engineer",
      externalParty: "Joe",
      notes: "Michael sent initial comments to Joe on 12/29. Team is on PTO.",
    });

    await upsertDraw(scope, {
      id: "draw-ridge-req2",
      projectId: "ridge-west",
      kind: "MUD Requisition",
      label: "Req #2",
      vendor: "Parklands MUD No. 1",
      amount: "",
      status: "Submitted",
      notes: "December Req #2 / Draw #3. Monica reported on 12/29. Michael consolidated the West/East/Central source doc on 12/29 at 5:48 PM CT. Monica to audit permits, impact fees, and LUEs. Gray MUD-eligible approval pending (CFO).",
      match: (row) => /^req\s*#?\s*2$/i.test(text(row.label).trim()),
    });
    await upsertTask(scope, "ridge-west", "Ridge West", (task) => /req #2|draw #3/i.test(text(task.title)), {
      id: "task-ridge-req2",
      projectId: "ridge-west",
      title: "Ridge Req #2 / Draw #3 audit",
      dueLabel: "Open",
      court: "Monica",
      externalParty: "Gray / CFO",
      notes: "Monica to audit permits, impact fees, and LUEs. Gray MUD-eligible approval pending (CFO). Michael consolidated the West/East/Central source doc on 12/29.",
    });

    await upsertTask(scope, "ridge-west", "Ridge West", (task) => /second amendments/i.test(text(task.title)), {
      id: "task-ridge-second-amendments",
      projectId: "ridge-west",
      title: "Second Amendments to the Hakes and First America PSAs",
      court: "Bradley",
      externalParty: "Mona / DBC",
      notes: "Michael nudged Bradley on 12/29.",
    });

    await upsertTask(scope, "blue-sky", "Blue Sky Lockhart", (task) => text(task.id) === "task-bluesky-covenant" || /infrastructure covenant|designation of improvement/i.test(text(task.title)), {
      id: "task-bluesky-covenant",
      projectId: "blue-sky",
      title: "Corrective filing for Infrastructure Covenant and Assignment of Declarant Rights",
      dueLabel: "Week of Jan 4",
      court: "Developer Legal",
      externalParty: "Winstead / Mona Ghogomu (DBC)",
      notes: "Winstead (Preston Patten / Catherine Bacon) proposes a Non-Material Correction Instrument. Mona wants to discuss with Preston. Signing and recording likely the week of 2027-01-04. Designation of Improvement Area is still open. Fresh Prosperity and UMB consents are still needed.",
    });

    await upsertDraw(scope, {
      id: "draw-req7",
      projectId: "blue-sky",
      kind: "MUD Requisition",
      label: "Req #7",
      vendor: "Chisholm MUD No. 1",
      amount: "$2,728,830.76",
      status: "Submitted",
      notes: "Req #7 / Prosperity Draw #7 source doc: Michael sent corrections to Monica on 12/29. Move the $1,909,280 Maxwell SUD payment from Impact Fees to the Maxwell line, and remove duplicates. Court: Monica. MUD eligibility review (Ty), then CFO.",
      match: (row) => /^req\s*#?\s*7$/i.test(text(row.label).trim()),
    });
    await upsertDraw(scope, {
      id: "draw-prosperity-7",
      projectId: "blue-sky",
      kind: "Lender Draw",
      label: "Prosperity Draw #7",
      vendor: "Prosperity Bank",
      amount: "",
      status: "Submitted",
      notes: "Source doc corrections sent by Michael to Monica on 12/29. Court: Monica. MUD eligibility review (Ty), then CFO.",
      match: (row) => /prosperity draw #7|draw #7/i.test(text(row.label)),
    });
    await upsertTask(scope, "blue-sky", "Blue Sky Lockhart", (task) => /req #7.*source|prosperity draw #7/i.test(text(task.title)), {
      id: "task-bluesky-req7-source",
      projectId: "blue-sky",
      title: "Req #7 / Prosperity Draw #7 source doc corrections",
      dueLabel: "Open",
      court: "Monica",
      externalParty: "Ty / CFO",
      notes: "Michael sent corrections to Monica on 12/29: move the $1,909,280 Maxwell SUD payment from Impact Fees to the Maxwell line, and remove duplicates. MUD eligibility review (Ty), then CFO.",
    });

    await upsertTask(scope, "blue-sky", "Blue Sky Lockhart", (task) => /meredith ross/i.test(text(task.title)), {
      id: "task-bluesky-ross-signage",
      projectId: "blue-sky",
      title: "Meredith Ross meeting on Lockhart signage",
      court: "Michael",
      externalParty: "Meredith Ross",
      notes: "Michael is unavailable 12/30–12/31 and will text Meredith.",
    });

    await upsertTask(scope, "easton-park", "Local at Easton Park", (task) => /ozk guaranty|guaranty & environmental/i.test(text(task.title)), {
      id: "task-easton-ozk-package",
      projectId: "easton-park",
      title: "Bank OZK guaranty & environmental indemnity comments",
      dueLabel: "Late January",
      court: "Developer Legal",
      externalParty: "Heather Smith / Taylor",
      notes: "Heather Smith revised the guaranty: completion guaranty restored, with a footnote on Clark Wilson Builder GC as completion guarantor. Taylor commented on 12/29 at 4:43 PM CT. Heather is revising. Section 10.17 number is still open. Tom Etheredge agrees on environmental. Court: Developer Legal / Taylor. Closing late January.",
    });

    await appendProjectNote(
      scope,
      "harvest-ridge",
      "SDP approved and stamped plans received (Olsson / Matt Loos). Building permitted. Budget $43.7MM, about 98% of bids in. Paul Thiessen is working VE. Need about $1MM savings for the impact fee increase. Taylor asked Brad for an updated bank budget. Plans sent to Miller Imaging for binding on 12/29. Geotech amendment still with Matt Loos.",
    );
    await upsertTask(scope, "harvest-ridge", "Local at Hutto", (task) => /fireline sheets|restamp/i.test(text(task.title)), {
      id: "task-hutto-fireline",
      projectId: "harvest-ridge",
      title: "Decide fireline sheet re-issue versus full restamp",
      dueLabel: "Open",
      court: "Michael",
      externalParty: "Matt Loos (Olsson)",
      notes: "SDP approved and stamped plans received. Matt asks whether to re-issue only the changed fireline sheets or do a full restamp.",
    });
    await upsertTask(scope, "harvest-ridge", "Local at Hutto", (task) => /ifc milestone/i.test(text(task.title)), {
      id: "task-hutto-ifc",
      projectId: "harvest-ridge",
      title: "IFC milestone",
      dueDate: "2027-01-18",
      dueLabel: "Jan 18",
      court: "Developer Engineer",
      externalParty: "Hieu Tran",
      notes: "Building permitted. IFC milestone 2027-01-18 (Hieu Tran).",
    });
    await upsertTask(scope, "harvest-ridge", "Local at Hutto", (task) => /permit fees/i.test(text(task.title)), {
      id: "task-hutto-permit-fees",
      projectId: "harvest-ridge",
      title: "Hutto permit fees",
      dueLabel: "Open",
      court: "Developer Legal",
      externalParty: "Drenner",
      notes: "About $4MM permit fees owed (Drenner).",
    });
    await upsertTask(scope, "harvest-ridge", "Local at Hutto", (task) => /geotech amendment/i.test(text(task.title)), {
      id: "task-hutto-geotech-amendment",
      projectId: "harvest-ridge",
      title: "Olsson geotech amendment follow-up",
      court: "Developer Engineer",
      externalParty: "Matt Loos (Olsson)",
      notes: "Geotech amendment still with Matt Loos.",
    });

    await upsertTask(scope, "mlk-tannehill", "Avenue at MLK", (task) => /title commitment/i.test(text(task.title)), {
      id: "mlk-tannehill:1",
      projectId: "mlk-tannehill",
      title: "Title commitment (10 days after Dec 21 PSA Effective Date)",
      dueDate: "2026-12-31",
      dueLabel: "Dec 31",
      court: "Developer Legal",
      externalParty: "Independence Title",
      notes: "Title commitment due 2026-12-31 from Independence Title. Follow-up draft to Independence Title is in Gmail Drafts. After the commitment, order the survey.",
    });
    await upsertTask(scope, "mlk-tannehill", "Avenue at MLK", (task) => /order survey|survey\/dd fees/i.test(text(task.title)), {
      id: "mlk-tannehill:2",
      projectId: "mlk-tannehill",
      title: "Confirm Oct 1 survey/DD fees & crew schedule",
      court: "Developer Engineer",
      externalParty: "Kimley-Horn (Harrison Hudson)",
      notes: "After the title commitment, order the survey. Kimley-Horn / Harrison Hudson proposal. Michael followed up on 12/29.",
    });

    await updatePursuit(
      scope,
      "pu-wild-ridge",
      "Wild Ridge",
      "In-person deal-structure meeting proposed Mon 2027-01-04 11:00 AM CT at the WC office. Court: Taylor.",
      "Meritage / Matt Janke and Justin.",
    );
    await upsertTask(scope, "other-pursuits", "Other Pursuits", (task) => /wild ridge/i.test(text(task.title)), {
      id: "task-wild-ridge-meeting",
      projectId: "other-pursuits",
      title: "Wild Ridge deal-structure meeting",
      dueDate: "2027-01-04",
      dueLabel: "Jan 4, 11:00 AM CT",
      court: "Taylor",
      externalParty: "Meritage (Matt Janke and Justin)",
      notes: "In-person deal-structure meeting proposed Mon 2027-01-04 at 11:00 AM CT at the WC office.",
    });

    await updatePursuit(
      scope,
      "pu-lake-travis",
      "Lake Travis",
      "Still with Clarke Nolley.",
      "Lake Travis / Batte LOIs remain with Clarke Nolley.",
    );

    await upsertTask(scope, "other-pursuits", "Other Pursuits", (task) => /donation agreement/i.test(text(task.title)), {
      id: "task-donation-agreement",
      projectId: "other-pursuits",
      title: "Donation Agreement: Mark's proposed changes",
      dueLabel: "Awaiting Michael",
      court: "Michael",
      externalParty: "Mona / DBC",
      notes: "Mark's proposed changes, 10/19 Meeting thread. Mona sent margin recommendations on 12/29. Awaiting Michael's input.",
    });

    await appendProjectNote(scope, "blue-sky", "CFO info only: Kimley-Horn Blue Sky water import memo delivered 12/29 and forwarded to Ty/Olivia (Olivia OOO). Chisholm MUD 1 wholesale wastewater follow-up to Don on 12/29.");
    await appendProjectNote(scope, "atlas-ranch", "CFO info only: Atlas Ranch MUD director lot deeds signed and held in escrow pending Encore consent. Mona is handling with Troutman.");
    await appendProjectNote(scope, "ridge-west", "CFO info only: Ridge Req #2 Gray MUD-eligible approval is pending.");
    await logChange(scope, {
      action: "note_added",
      projectId: "blue-sky",
      projectName: "Blue Sky Lockhart",
      title: "CFO MUD items",
      detail: "Info only: Kimley-Horn water import memo, Chisholm wholesale wastewater follow-up, Atlas MUD director deeds, and Ridge Req #2 Gray approval.",
    });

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
