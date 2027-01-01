import { sql } from "./db";
import type { CourtChoice, DataScope } from "./types";

const SYNC_KEY = "daily_sync_20261229";
const ACTOR = "Daily sync 2026-12-29";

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

function gmailUrl(threadId: string): string {
  return `https://mail.google.com/mail/u/0/#all/${threadId}`;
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
      `act-daily-20261229-${Math.random().toString(36).slice(2, 10)}`,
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

async function loadTasks(scope: DataScope, projectId: string): Promise<Row[]> {
  return sql<Row>("select * from tasks where scope = $1 and project_id = $2", [scope, projectId]);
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
    direction?: "We Owe" | "Owed to Us";
    notes: string;
    critical?: boolean;
    sourceEmailUrl?: string;
    sourceEmailLabel?: string;
  },
): Promise<void> {
  await sql(
    `insert into tasks (
      scope, id, project_id, title, status, critical, due_date, due_label, court, external_party,
      is_decision, source_email_url, source_email_label, comments, direction, notes, updated_at, updated_by
    ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,false,$11,$12,'[]'::jsonb,$13,$14,$15,$16)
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
      task.sourceEmailUrl ?? null,
      task.sourceEmailLabel ?? null,
      task.direction ?? "We Owe",
      task.notes,
      new Date().toISOString(),
      ACTOR,
    ],
  );
}

async function ensureOpenTask(
  scope: DataScope,
  projectId: string,
  projectLabel: string,
  match: (task: Row) => boolean,
  task: Parameters<typeof insertTask>[1],
): Promise<void> {
  const existing = (await loadTasks(scope, projectId)).find(match);
  if (!existing) {
    await insertTask(scope, task);
    await logChange(scope, {
      action: "added",
      projectId,
      projectName: projectLabel,
      title: task.title,
      detail: task.notes,
    });
    return;
  }
  if (text(existing.status) === "archived") {
    await logChange(scope, {
      action: "updated",
      projectId,
      projectName: projectLabel,
      title: text(existing.title),
      detail: "Left the archived task in place.",
    });
    return;
  }
  if (text(existing.status) === "done") {
    await logChange(scope, {
      action: "updated",
      projectId,
      projectName: projectLabel,
      title: text(existing.title),
      detail: "Left the completed task in place.",
    });
    return;
  }
  await sql(
    `update tasks set title = $3, due_date = $4, due_label = $5, court = $6, external_party = $7,
      notes = $8, source_email_url = coalesce($9, source_email_url), source_email_label = coalesce($10, source_email_label),
      updated_at = $11, updated_by = $12
     where scope = $1 and id = $2`,
    [
      scope,
      text(existing.id),
      task.title,
      task.dueDate ?? null,
      task.dueLabel ?? "",
      task.court,
      task.externalParty ?? "",
      mergeNotes(text(existing.notes), task.notes),
      task.sourceEmailUrl ?? null,
      task.sourceEmailLabel ?? null,
      new Date().toISOString(),
      ACTOR,
    ],
  );
  await logChange(scope, {
    action: "updated",
    projectId,
    projectName: projectLabel,
    title: task.title,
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
    preserveAdvanced?: boolean;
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
  } else {
    const current = text(existing.status);
    const advanced = draw.preserveAdvanced && (current === "Approved" || current === "Funded");
    await sql(
      `update draws set status = $3, notes = $4, amount = $5, updated_at = $6, updated_by = $7
       where scope = $1 and id = $2`,
      [
        scope,
        text(existing.id),
        advanced ? current : draw.status,
        mergeNotes(text(existing.notes), draw.notes),
        draw.amount || text(existing.amount),
        new Date().toISOString(),
        ACTOR,
      ],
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

async function syncMlk(scope: DataScope): Promise<void> {
  const name = await projectName(scope, "mlk-tannehill", "Avenue at MLK");
  const tasks = await loadTasks(scope, "mlk-tannehill");
  const survey = tasks.find(
    (task) =>
      /survey/i.test(text(task.title)) &&
      /(seller|due diligence|\bdd\b)/i.test(text(task.title)) &&
      !/fees|kimley|review seller dd/i.test(text(task.title)),
  );
  const notes =
    "George Munoz (Southwest Key counsel) sent the DD materials on 2026-12-28 at 9:17 PM CT: 2021 geotechnical report, 2014 ESA (MLK-Webberville Road Tracts), property package, and Tannehill plat survey. Gmail thread 1a2bfce5bedf9ee2.";
  if (survey) {
    if (text(survey.status) !== "archived" && text(survey.status) !== "done") {
      await sql(
        `update tasks set status = 'done', notes = $3, source_email_url = $4, source_email_label = $5, updated_at = $6, updated_by = $7
         where scope = $1 and id = $2`,
        [
          scope,
          text(survey.id),
          notes,
          gmailUrl("1a2bfce5bedf9ee2"),
          "Gmail thread 1a2bfce5bedf9ee2",
          new Date().toISOString(),
          ACTOR,
        ],
      );
    }
    await logChange(scope, {
      action: "checked_off",
      projectId: "mlk-tannehill",
      projectName: name,
      title: text(survey.title),
      detail: notes,
    });
  } else {
    await insertTask(scope, {
      id: "task-mlk-seller-dd-received",
      projectId: "mlk-tannehill",
      title: "Seller existing survey & DD materials",
      status: "done",
      dueDate: "2026-12-24",
      dueLabel: "Dec 24",
      court: "Developer Legal",
      externalParty: "Southwest Key",
      direction: "Owed to Us",
      notes,
      sourceEmailUrl: gmailUrl("1a2bfce5bedf9ee2"),
      sourceEmailLabel: "Gmail thread 1a2bfce5bedf9ee2",
    });
    await logChange(scope, {
      action: "checked_off",
      projectId: "mlk-tannehill",
      projectName: name,
      title: "Seller existing survey & DD materials",
      detail: notes,
    });
  }

  await ensureOpenTask(
    scope,
    "mlk-tannehill",
    name,
    (task) => /review seller dd package/i.test(text(task.title)),
    {
      id: "task-mlk-review-dd",
      projectId: "mlk-tannehill",
      title: "Review seller DD package (geotech, ESA, survey)",
      dueDate: "2027-01-08",
      dueLabel: "Next week",
      court: "Michael",
      externalParty: "Southwest Key",
      notes: "Review the seller DD package: 2021 geotechnical report, 2014 ESA, property package, and Tannehill plat survey. Due next week.",
      sourceEmailUrl: gmailUrl("1a2bfce5bedf9ee2"),
      sourceEmailLabel: "Gmail thread 1a2bfce5bedf9ee2",
    },
  );
}

async function syncBlueSkyDocs(scope: DataScope): Promise<void> {
  const name = await projectName(scope, "blue-sky", "Blue Sky Lockhart");
  const notes =
    "Mona Ghogomu (DBC) confirmed on 2026-12-29 at 6:38 AM CT that the recorded Infrastructure Covenant is not the approved execution version. A corrective filing is needed for both the Infrastructure Covenant and the Assignment of Declarant Rights. Mona will call Preston, then coordinate with SH 130 counsel before anything is filed. Designation of Improvement Area, required before the first draw, remains open. Mona is out from 2026-12-29 at 1:30 PM CT through the rest of the week. Gmail thread 1a2bf9d0e55ab1c6.";
  await ensureOpenTask(
    scope,
    "blue-sky",
    name,
    (task) => /infrastructure covenant|designation of improvement area/i.test(text(task.title)),
    {
      id: "task-bluesky-covenant",
      projectId: "blue-sky",
      title: "Corrective filing for Infrastructure Covenant and Assignment of Declarant Rights",
      dueLabel: "Open",
      court: "Developer Legal",
      externalParty: "Mona Ghogomu (DBC) / SH 130 counsel",
      notes,
      sourceEmailUrl: gmailUrl("1a2bf9d0e55ab1c6"),
      sourceEmailLabel: "Gmail thread 1a2bf9d0e55ab1c6",
    },
  );
  await ensureOpenTask(
    scope,
    "blue-sky",
    name,
    (task) => /fresh lender consents/i.test(text(task.title)),
    {
      id: "task-bluesky-lender-consents",
      projectId: "blue-sky",
      title: "Fresh lender consents for corrective filing (Prosperity, UMB)",
      dueDate: "2027-01-08",
      dueLabel: "Next week",
      court: "Michael",
      externalParty: "Prosperity Bank and UMB",
      direction: "Owed to Us",
      notes: "Fresh original lender consents are needed from Prosperity and UMB for the corrective filing. Waiting on Prosperity Bank and UMB.",
      sourceEmailUrl: gmailUrl("1a2bf9d0e55ab1c6"),
      sourceEmailLabel: "Gmail thread 1a2bf9d0e55ab1c6",
    },
  );
}

async function syncEaston(scope: DataScope): Promise<void> {
  const name = await projectName(scope, "easton-park", "Local at Easton Park");
  const notes =
    "Taylor commented on 2026-12-29 at 5:33 AM CT: counter the completion guaranty to come from Clark Wilson Builder GC LLC (Taylor personally OK if the bank insists); try removing Taylor from the environmental indemnity, or limit it to the ownership period and conditions caused or controlled by the borrower. Waiting for others to weigh in. Bank OZK closing remains late January. Gmail thread 1a2bf1fb6e369561.";
  await ensureOpenTask(
    scope,
    "easton-park",
    name,
    (task) => /ozk guaranty|guaranty & environmental|guaranty comments|ozk borrower\/guarantor/i.test(text(task.title)),
    {
      id: "task-easton-ozk-package",
      projectId: "easton-park",
      title: "Bank OZK guaranty & environmental indemnity comments",
      dueLabel: "Early Jan",
      court: "Developer Legal",
      externalParty: "Bank counsel / team input",
      notes,
      sourceEmailUrl: gmailUrl("1a2bf1fb6e369561"),
      sourceEmailLabel: "Gmail thread 1a2bf1fb6e369561",
    },
  );
}

async function syncAtlasInvoices(scope: DataScope): Promise<void> {
  const name = await projectName(scope, "atlas-ranch", "Atlas Ranch");
  const notes =
    "LSI past-due invoices from Monograph reminders on 2026-12-29: Invoice 2053.01-003 $7,911.25 (120 days past due, dated 2026-08-31) and 2053.01-004 $10,498.75 (90 days past due, dated 2026-09-30). Confirm whether these unpaid soft-cost invoices have been paid.";
  await ensureOpenTask(scope, "atlas-ranch", name, (task) => /lsi invoices 003\/004|lsi invoices/i.test(text(task.title)), {
    id: "task-atlas-lsi-invoices",
    projectId: "atlas-ranch",
    title: "Confirm payment status of LSI invoices 003/004",
    dueDate: "2026-12-31",
    dueLabel: "Dec 31",
    court: "Monica",
    externalParty: "LSI",
    notes,
  });
  await upsertDraw(scope, {
    id: "draw-lsi-003",
    projectId: "atlas-ranch",
    kind: "Soft Cost Invoice",
    label: "LSI invoice 2053.01-003",
    vendor: "LSI",
    amount: "$7,911.25",
    status: "Past due",
    notes: "Unpaid soft cost invoice. Dated 2026-08-31, 120 days past due as of 2026-12-29. Status past due; unverified whether paid.",
    match: (row) => /2053\.01-003/.test(text(row.label)),
  });
  await upsertDraw(scope, {
    id: "draw-lsi-004",
    projectId: "atlas-ranch",
    kind: "Soft Cost Invoice",
    label: "LSI invoice 2053.01-004",
    vendor: "LSI",
    amount: "$10,498.75",
    status: "Past due",
    notes: "Unpaid soft cost invoice. Dated 2026-09-30, 90 days past due as of 2026-12-29. Status past due; unverified whether paid.",
    match: (row) => /2053\.01-004/.test(text(row.label)),
  });
}

async function syncReq7(scope: DataScope): Promise<void> {
  await upsertDraw(scope, {
    id: "draw-req7",
    projectId: "blue-sky",
    kind: "MUD Requisition",
    label: "Req #7",
    vendor: "Chisholm MUD No. 1",
    amount: "$2,728,830.76",
    status: "Submitted",
    preserveAdvanced: true,
    notes:
      "Ty Marwitz (Jones-Heroy) accepted Monica's retainage cap explanation and is reviewing. Still Submitted / pending engineer approval. MUD item; CFO owns.",
    match: (row) => /^req\s*#?\s*7$/i.test(text(row.label).trim()),
  });
}

async function syncHutto(scope: DataScope): Promise<void> {
  const name = await projectName(scope, "harvest-ridge", "Local at Hutto");
  const notes =
    "Draft follow-up to Matt Loos (Olsson) is in Michael's Gmail Drafts asking for the revised geotech amendment this week: remove the Page 4 borings exclusion, and fix the report/amendment dates and fee table. Court: Developer Engineer (Olsson).";
  await ensureOpenTask(scope, "harvest-ridge", name, (task) => /geotech amendment|matt loos/i.test(text(task.title)), {
    id: "task-hutto-geotech-amendment",
    projectId: "harvest-ridge",
    title: "Olsson geotech amendment follow-up",
    dueLabel: "This week",
    court: "Developer Engineer",
    externalParty: "Olsson (Matt Loos)",
    direction: "Owed to Us",
    notes,
  });
  const rows = await sql<{ notes: string }>("select notes from projects where scope = $1 and id = 'harvest-ridge'", [scope]);
  const current = text(rows[0]?.notes);
  if (rows.length && !current.includes("revised geotech amendment")) {
    await sql(
      "update projects set notes = $2, updated_at = $3, updated_by = $4 where scope = $1 and id = 'harvest-ridge'",
      [scope, current.trim() ? `${current.trim()}\n${notes}` : notes, new Date().toISOString(), ACTOR],
    );
  }
}

async function syncRossAndInfo(scope: DataScope): Promise<void> {
  const blueSky = await projectName(scope, "blue-sky", "Blue Sky Lockhart");
  const rossNotes =
    "Meredith Ross (Ross – Lockhart LOI) asked on 2026-12-29 to meet Wed 12/30 or Thu 12/31 late morning or early afternoon about possible signage on the property, or onsite next week. Court: Michael. Gmail thread 1a001e37089e197d.";
  await ensureOpenTask(scope, "blue-sky", blueSky, (task) => /meredith ross|ross – lockhart|signage/i.test(text(task.title)), {
    id: "task-bluesky-ross-signage",
    projectId: "blue-sky",
    title: "Meredith Ross meeting on Lockhart signage",
    dueDate: "2026-12-30",
    dueLabel: "Dec 30 or Dec 31",
    court: "Michael",
    externalParty: "Meredith Ross",
    notes: rossNotes,
    sourceEmailUrl: gmailUrl("1a001e37089e197d"),
    sourceEmailLabel: "Gmail thread 1a001e37089e197d",
  });

  const existing = await sql<Row>(
    "select * from pursuits where scope = $1 and (id = 'pu-ross-lockhart' or lower(name) = lower('Ross – Lockhart'))",
    [scope],
  );
  if (!existing.length) {
    await sql(
      `insert into pursuits (scope, id, name, location, scale, summary, next_step, status, updated_at, updated_by)
       values ($1,'pu-ross-lockhart','Ross – Lockhart','Lockhart','Signage','Ross – Lockhart LOI. Meredith Ross asked to discuss possible signage on the property.','Meet Wed 12/30 or Thu 12/31, or onsite next week. Court: Michael.','Under Review',$2,$3)
       on conflict do nothing`,
      [scope, new Date().toISOString(), ACTOR],
    );
  } else {
    await sql(
      `update pursuits set next_step = $3, summary = $4, updated_at = $5, updated_by = $6 where scope = $1 and id = $2`,
      [
        scope,
        text(existing[0].id),
        "Meet Wed 12/30 or Thu 12/31, or onsite next week. Court: Michael.",
        mergeNotes(text(existing[0].summary), "Meredith Ross asked on 2026-12-29 to discuss possible signage on the property."),
        new Date().toISOString(),
        ACTOR,
      ],
    );
  }
  await logChange(scope, {
    action: existing.length ? "updated" : "added",
    projectId: "blue-sky",
    projectName: blueSky,
    title: "Ross – Lockhart",
    detail: rossNotes,
  });

  const invoice = (await loadTasks(scope, "blue-sky")).find((task) => /invoice 5467|planned environments/i.test(text(task.title)));
  if (invoice && text(invoice.status) !== "archived") {
    const nextStatus = text(invoice.status) === "open" && text(invoice.updated_by) !== "Evening sync 2026-12-28" && text(invoice.updated_by) !== "Seed"
      ? "open"
      : "done";
    await sql(
      `update tasks set status = $3, notes = $4, updated_at = $5, updated_by = $6 where scope = $1 and id = $2`,
      [
        scope,
        text(invoice.id),
        nextStatus,
        "Planned Environments invoice 5467 ($12,909.42) approved. Monica to pay.",
        new Date().toISOString(),
        ACTOR,
      ],
    );
    await logChange(scope, {
      action: "updated",
      projectId: "blue-sky",
      projectName: blueSky,
      title: text(invoice.title),
      detail: "Planned Environments invoice 5467 ($12,909.42) approved. Monica to pay.",
    });
  }

  const milestones = await sql<Row>("select * from milestones where scope = $1 and project_id = 'blue-sky'", [scope]);
  const meeting = milestones.find((row) => /roy bechtol/i.test(text(row.title)));
  if (!meeting) {
    await sql(
      `insert into milestones (scope, id, project_id, kind, title, due_date, due_label, notes, updated_at, updated_by)
       values ($1,'ms-bluesky-bechtol','blue-sky','Meeting','Roy Bechtol meeting with Michael and Travis','2026-12-30','Wed Dec 30, 10:30 AM CT','Info only. Roy Bechtol meeting with Michael and Travis on Wed 12/30 at 10:30 AM CT (UTGC).',$2,$3)
       on conflict do nothing`,
      [scope, new Date().toISOString(), ACTOR],
    );
  }
  await logChange(scope, {
    action: meeting ? "updated" : "added",
    projectId: "blue-sky",
    projectName: blueSky,
    title: "Roy Bechtol meeting with Michael and Travis",
    detail: "Info only. Wed 12/30 10:30 AM CT (UTGC).",
  });
}

async function refreshInvoiceNote(scope: DataScope): Promise<void> {
  const rows = await sql<Row>(
    "select * from tasks where scope = $1 and project_id = 'blue-sky'",
    [scope],
  );
  const invoice = rows.find((task) => /invoice 5467|planned environments/i.test(text(task.title)));
  const clean = "Planned Environments invoice 5467 ($12,909.42) approved. Monica to pay.";
  if (!invoice || text(invoice.notes) === clean) return;
  if (!/invoice 5467/i.test(text(invoice.notes))) return;
  await sql(
    `update tasks set notes = $3, updated_at = $4, updated_by = $5 where scope = $1 and id = $2`,
    [scope, text(invoice.id), clean, new Date().toISOString(), ACTOR],
  );
}

async function refreshDoneSurveyNotes(scope: DataScope): Promise<void> {
  const rows = await sql<Row>(
    "select * from tasks where scope = $1 and project_id = 'mlk-tannehill' and status = 'done'",
    [scope],
  );
  const survey = rows.find(
    (task) => /survey/i.test(text(task.title)) && /due diligence|dd materials/i.test(text(task.title)) && /remains overdue/i.test(text(task.notes)),
  );
  if (!survey) return;
  await sql(
    `update tasks set notes = $3, updated_at = $4, updated_by = $5 where scope = $1 and id = $2`,
    [
      scope,
      text(survey.id),
      "George Munoz (Southwest Key counsel) sent the DD materials on 2026-12-28 at 9:17 PM CT: 2021 geotechnical report, 2014 ESA (MLK-Webberville Road Tracts), property package, and Tannehill plat survey. Gmail thread 1a2bfce5bedf9ee2.",
      new Date().toISOString(),
      ACTOR,
    ],
  );
}

export async function applyDailySync20261229(scope: DataScope): Promise<void> {
  const claimed = await sql<{ key: string }>(
    `insert into hub_meta (scope, key, value) values ($1, $2, '1')
     on conflict (scope, key) do nothing returning key`,
    [scope, SYNC_KEY],
  );
  if (!claimed.length) {
    await refreshDoneSurveyNotes(scope);
    await refreshInvoiceNote(scope);
    return;
  }

  try {
    await syncMlk(scope);
    await syncBlueSkyDocs(scope);
    await syncEaston(scope);
    await syncAtlasInvoices(scope);
    await syncReq7(scope);
    await syncHutto(scope);
    await syncRossAndInfo(scope);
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
