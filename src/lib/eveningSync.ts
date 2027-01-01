import { sql } from "./db";
import type { CourtChoice, DataScope } from "./types";

const SYNC_KEY = "evening_sync_20261228";
const ACTOR = "Evening sync 2026-12-28";

type TaskRow = Record<string, unknown>;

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
      `act-eve-20261228-${Math.random().toString(36).slice(2, 10)}`,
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

async function loadTasks(scope: DataScope, projectId: string): Promise<TaskRow[]> {
  return sql<TaskRow>("select * from tasks where scope = $1 and project_id = $2", [scope, projectId]);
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
    isDecision?: boolean;
  },
): Promise<void> {
  await sql(
    `insert into tasks (
      scope, id, project_id, title, status, critical, due_date, due_label, court, external_party,
      is_decision, comments, direction, notes, updated_at, updated_by
    ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'[]'::jsonb,$12,$13,$14,$15)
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
      Boolean(task.isDecision),
      task.direction ?? "We Owe",
      task.notes,
      new Date().toISOString(),
      ACTOR,
    ],
  );
}

async function ensureTask(
  scope: DataScope,
  projectId: string,
  projectLabel: string,
  match: (task: TaskRow) => boolean,
  task: Parameters<typeof insertTask>[1],
): Promise<void> {
  const existing = (await loadTasks(scope, projectId)).find(match);
  if (existing) {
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
    if (task.status === "done" && text(existing.status) !== "done") {
      await sql(
        `update tasks set status = 'done', notes = $3, updated_at = $4, updated_by = $5
         where scope = $1 and id = $2`,
        [scope, text(existing.id), mergeNotes(text(existing.notes), task.notes), new Date().toISOString(), ACTOR],
      );
      await logChange(scope, {
        action: "checked_off",
        projectId,
        projectName: projectLabel,
        title: text(existing.title),
        detail: task.notes,
      });
      return;
    }
    if (text(existing.status) === "open") {
      await sql(
        `update tasks set title = $3, due_date = $4, due_label = $5, court = $6, external_party = $7,
          notes = $8, is_decision = $9, updated_at = $10, updated_by = $11
         where scope = $1 and id = $2`,
        [
          scope,
          text(existing.id),
          task.title,
          task.dueDate ?? existing.due_date ?? null,
          task.dueLabel ?? text(existing.due_label),
          task.court,
          task.externalParty ?? text(existing.external_party),
          mergeNotes(text(existing.notes), task.notes),
          task.isDecision ?? Boolean(existing.is_decision),
          new Date().toISOString(),
          ACTOR,
        ],
      );
    }
    await logChange(scope, {
      action: "updated",
      projectId,
      projectName: projectLabel,
      title: task.title,
      detail: task.notes,
    });
    return;
  }
  await insertTask(scope, task);
  await logChange(scope, {
    action: task.status === "done" ? "checked_off" : "added",
    projectId,
    projectName: projectLabel,
    title: task.title,
    detail: task.notes,
  });
}

async function markDone(
  scope: DataScope,
  projectId: string,
  projectLabel: string,
  task: TaskRow | undefined,
  notes: string,
): Promise<void> {
  if (!task) return;
  if (text(task.status) === "archived") {
    await logChange(scope, {
      action: "updated",
      projectId,
      projectName: projectLabel,
      title: text(task.title),
      detail: "Left the archived task in place.",
    });
    return;
  }
  if (text(task.status) !== "done") {
    await sql(
      `update tasks set status = 'done', notes = $3, updated_at = $4, updated_by = $5
       where scope = $1 and id = $2`,
      [scope, text(task.id), mergeNotes(text(task.notes), notes), new Date().toISOString(), ACTOR],
    );
  }
  await logChange(scope, {
    action: "checked_off",
    projectId,
    projectName: projectLabel,
    title: text(task.title),
    detail: notes,
  });
}

async function appendProjectNote(scope: DataScope, projectId: string, note: string): Promise<void> {
  const rows = await sql<{ notes: string; status: string }>(
    "select notes, status from projects where scope = $1 and id = $2",
    [scope, projectId],
  );
  if (!rows.length) return;
  const notes = text(rows[0].notes);
  if (notes.includes(note)) return;
  await sql(
    "update projects set notes = $3, updated_at = $4, updated_by = $5 where scope = $1 and id = $2",
    [scope, projectId, notes.trim() ? `${notes.trim()}\n${note}` : note, new Date().toISOString(), ACTOR],
  );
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
    submittedOn?: string;
    fundedOn?: string;
    notes: string;
    match: (row: TaskRow) => boolean;
  },
): Promise<void> {
  const rows = await sql<TaskRow>("select * from draws where scope = $1 and project_id = $2", [scope, draw.projectId]);
  const existing = rows.find((row) => text(row.id) === draw.id || draw.match(row));
  if (!existing) {
    await sql(
      `insert into draws (scope, id, project_id, kind, label, vendor, amount, status, submitted_on, funded_on, notes, updated_at, updated_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) on conflict do nothing`,
      [
        scope,
        draw.id,
        draw.projectId,
        draw.kind,
        draw.label,
        draw.vendor,
        draw.amount,
        draw.status,
        draw.submittedOn ?? "",
        draw.fundedOn ?? "",
        draw.notes,
        new Date().toISOString(),
        ACTOR,
      ],
    );
  } else {
    const current = text(existing.status);
    const nextStatus = current === "Funded" ? "Funded" : draw.status;
    const priorNotes = text(existing.notes);
    const staleSeedNote = /ready to pay before Dec 31|Listed with the Dec 31 Ridge West checklist|About \$17\.50M pro forma/i.test(priorNotes);
    await sql(
      `update draws set status = $3, funded_on = $4, notes = $5, amount = $6, updated_at = $7, updated_by = $8
       where scope = $1 and id = $2`,
      [
        scope,
        text(existing.id),
        nextStatus,
        draw.fundedOn || text(existing.funded_on),
        staleSeedNote ? draw.notes : mergeNotes(priorNotes, draw.notes),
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

async function upsertMilestone(
  scope: DataScope,
  milestone: {
    id: string;
    projectId: string;
    kind: string;
    title: string;
    dueDate: string | null;
    dueLabel: string;
    notes: string;
  },
): Promise<void> {
  const rows = await sql<TaskRow>("select * from milestones where scope = $1 and project_id = $2", [scope, milestone.projectId]);
  const existing = rows.find((row) => text(row.id) === milestone.id || text(row.title) === milestone.title);
  if (!existing) {
    await sql(
      `insert into milestones (scope, id, project_id, kind, title, due_date, due_label, notes, updated_at, updated_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) on conflict do nothing`,
      [
        scope,
        milestone.id,
        milestone.projectId,
        milestone.kind,
        milestone.title,
        milestone.dueDate,
        milestone.dueLabel,
        milestone.notes,
        new Date().toISOString(),
        ACTOR,
      ],
    );
  } else {
    await sql(
      `update milestones set title = $3, due_date = $4, due_label = $5, notes = $6, updated_at = $7, updated_by = $8
       where scope = $1 and id = $2`,
      [
        scope,
        text(existing.id),
        milestone.title,
        milestone.dueDate,
        milestone.dueLabel,
        mergeNotes(text(existing.notes), milestone.notes),
        new Date().toISOString(),
        ACTOR,
      ],
    );
  }
  const name = await projectName(scope, milestone.projectId, milestone.projectId);
  await logChange(scope, {
    action: existing ? "updated" : "added",
    projectId: milestone.projectId,
    projectName: name,
    title: milestone.title,
    detail: milestone.notes,
  });
}

async function syncRidgeWest(scope: DataScope): Promise<void> {
  const name = await projectName(scope, "ridge-west", "Ridge West");
  const tasks = await loadTasks(scope, "ridge-west");
  const emNotes =
    "Independence Title confirmed receipt on Dec 28. Title reports $582,200 held.";
  const emTasks = tasks.filter((task) => {
    const title = text(task.title);
    return /lgi/i.test(title) && /(earnest|wire|\$572)/i.test(title) && !/tri-party|subordinate dot|originals/i.test(title);
  });
  for (const task of emTasks) {
    await markDone(scope, "ridge-west", name, task, emNotes);
  }
  if (!emTasks.length) {
    await ensureTask(scope, "ridge-west", name, (task) => /lgi earnest money/i.test(text(task.title)), {
      id: "task-ridge-lgi-em",
      projectId: "ridge-west",
      title: "LGI earnest money receipt",
      status: "done",
      dueDate: "2026-12-28",
      dueLabel: "Dec 28",
      court: "Bradley",
      externalParty: "Independence Title",
      direction: "Owed to Us",
      notes: emNotes,
    });
  }

  const hold = (await loadTasks(scope, "ridge-west")).find((task) =>
    /tri-party|subordinate dot|hold dot/i.test(text(task.title)),
  );
  const holdNotes =
    "Taylor signed and notarized. UBank's signed Tri-Party and First Amendment scans were received Dec 28. Waiting on originals at Independence Title.";
  if (hold && text(hold.status) !== "archived" && text(hold.status) !== "done") {
    await sql(
      `update tasks set title = $3, due_date = null, due_label = $4, court = $5, external_party = $6,
        notes = $7, updated_at = $8, updated_by = $9
       where scope = $1 and id = $2`,
      [
        scope,
        text(hold.id),
        "LGI Tri-Party and Subordinate DOT originals",
        "Waiting on originals",
        "Taylor",
        "Independence Title",
        mergeNotes(text(hold.notes), holdNotes),
        new Date().toISOString(),
        ACTOR,
      ],
    );
    await logChange(scope, {
      action: "updated",
      projectId: "ridge-west",
      projectName: name,
      title: "LGI Tri-Party and Subordinate DOT originals",
      detail: holdNotes,
    });
  } else if (!hold) {
    await ensureTask(scope, "ridge-west", name, () => false, {
      id: "task-ridge-lgi-originals",
      projectId: "ridge-west",
      title: "LGI Tri-Party and Subordinate DOT originals",
      dueLabel: "Waiting on originals",
      court: "Taylor",
      externalParty: "Independence Title",
      notes: holdNotes,
    });
  }

  await ensureTask(
    scope,
    "ridge-west",
    name,
    (task) => /second amendments/i.test(text(task.title)) && /hakes|first america/i.test(text(task.title)),
    {
      id: "task-ridge-second-amendments",
      projectId: "ridge-west",
      title: "Second Amendments to the Hakes and First America PSAs",
      dueLabel: "Drafts out",
      court: "Bradley",
      externalParty: "Mona / DBC",
      notes: "Drafts are out from Mona. Court: Bradley.",
    },
  );

  await ensureTask(
    scope,
    "ridge-west",
    name,
    (task) => /sanitary sewer easement/i.test(text(task.title)),
    {
      id: "task-ridge-sewer-easement",
      projectId: "ridge-west",
      title: "Sanitary sewer easement language from Mariana Evans",
      dueDate: "2027-01-02",
      dueLabel: "This week",
      court: "Developer Legal",
      externalParty: "Mariana Evans",
      direction: "Owed to Us",
      notes: "Waiting on sanitary sewer easement language from Mariana Evans this week.",
    },
  );

  await upsertMilestone(scope, {
    id: "ms-ridge-site14",
    projectId: "ridge-west",
    kind: "Board Meeting",
    title: "Site 14 board meeting",
    dueDate: "2027-01-19",
    dueLabel: "Jan 19 (unconfirmed)",
    notes: "Site 14 board likely meets Jan 19. Date is unconfirmed.",
  });

  const payApp = (await loadTasks(scope, "ridge-west")).find((task) => /pay app #3/i.test(text(task.title)));
  if (payApp && text(payApp.status) === "open") {
    await sql(
      `update tasks set notes = $3, updated_at = $4, updated_by = $5 where scope = $1 and id = $2`,
      [
        scope,
        text(payApp.id),
        mergeNotes(
          text(payApp.notes),
          "CC Carlton Ridge Pay App #3 approved for payment. Checks couriered 2026-12-29. Curby COI and parcel merge remain open.",
        ),
        new Date().toISOString(),
        ACTOR,
      ],
    );
  }
}

async function syncMlk(scope: DataScope): Promise<void> {
  const name = await projectName(scope, "mlk-tannehill", "Avenue at MLK");
  const tasks = await loadTasks(scope, "mlk-tannehill");
  const combined = tasks.find((task) => /\$130,000|130k/i.test(text(task.title)) && /survey/i.test(text(task.title)));
  const emNotes = "Independence Title receipted the PSA on Dec 28. $130,000 earnest money receipt confirmed.";
  const surveyNotes = "Still waiting on Southwest Key for the seller survey and due diligence materials. Remains overdue.";

  if (combined && text(combined.status) !== "archived") {
    await sql(
      `update tasks set title = $3, status = 'open', due_date = '2026-12-24', due_label = 'Dec 24',
        court = 'Developer Legal', external_party = 'Southwest Key', direction = 'Owed to Us',
        notes = $4, updated_at = $5, updated_by = $6
       where scope = $1 and id = $2`,
      [
        scope,
        text(combined.id),
        "Seller survey and due diligence materials",
        mergeNotes(text(combined.notes), surveyNotes),
        new Date().toISOString(),
        ACTOR,
      ],
    );
    await logChange(scope, {
      action: "updated",
      projectId: "mlk-tannehill",
      projectName: name,
      title: "Seller survey and due diligence materials",
      detail: surveyNotes,
    });
  } else {
    const survey = tasks.find(
      (task) => /survey/i.test(text(task.title)) && /seller|due diligence|\bdd\b/i.test(text(task.title)) && !/fees|kimley/i.test(text(task.title)),
    );
    if (survey && text(survey.status) === "open") {
      await sql(
        `update tasks set notes = $3, external_party = $4, updated_at = $5, updated_by = $6 where scope = $1 and id = $2`,
        [scope, text(survey.id), mergeNotes(text(survey.notes), surveyNotes), "Southwest Key", new Date().toISOString(), ACTOR],
      );
      await logChange(scope, {
        action: "updated",
        projectId: "mlk-tannehill",
        projectName: name,
        title: text(survey.title),
        detail: surveyNotes,
      });
    } else if (!survey) {
      await ensureTask(scope, "mlk-tannehill", name, () => false, {
        id: "task-mlk-seller-survey",
        projectId: "mlk-tannehill",
        title: "Seller survey and due diligence materials",
        dueDate: "2026-12-24",
        dueLabel: "Dec 24",
        court: "Developer Legal",
        externalParty: "Southwest Key",
        direction: "Owed to Us",
        notes: surveyNotes,
        critical: true,
      });
    }
  }

  const em = (await loadTasks(scope, "mlk-tannehill")).find(
    (task) => /\$130,000|130k/i.test(text(task.title)) && !/survey/i.test(text(task.title)),
  );
  if (em) {
    await markDone(scope, "mlk-tannehill", name, em, emNotes);
  } else {
    await ensureTask(scope, "mlk-tannehill", name, (task) => /\$130,000 earnest money/i.test(text(task.title)), {
      id: "task-mlk-em-receipt",
      projectId: "mlk-tannehill",
      title: "Independence Title confirmation of $130,000 earnest money",
      status: "done",
      dueDate: "2026-12-28",
      dueLabel: "Dec 28",
      court: "Developer Legal",
      externalParty: "Independence Title",
      direction: "Owed to Us",
      notes: emNotes,
      critical: true,
    });
  }
}

async function syncAtlas(scope: DataScope): Promise<void> {
  const name = await projectName(scope, "atlas-ranch", "Atlas Ranch");
  await ensureTask(scope, "atlas-ranch", name, (task) => /don hoyt|130 county road 305/i.test(text(task.title)), {
    id: "task-atlas-hoyt-lease",
    projectId: "atlas-ranch",
    title: "Don Hoyt sign land lease (130 County Road 305)",
    status: "done",
    dueDate: "2026-12-28",
    dueLabel: "Dec 28",
    court: "Michael",
    notes: "Fully signed Dec 28.",
  });
  await ensureTask(scope, "atlas-ranch", name, (task) => /jswsc revised partial release/i.test(text(task.title)), {
    id: "task-atlas-jswsc-release",
    projectId: "atlas-ranch",
    title: "JSWSC revised partial release and easement amendment",
    dueLabel: "Exhibits next week",
    court: "Developer Legal",
    externalParty: "JSWSC",
    direction: "Owed to Us",
    notes: "Waiting on JSWSC. Exhibits next week.",
  });
  await ensureTask(scope, "atlas-ranch", name, (task) => /backflow preventer/i.test(text(task.title)), {
    id: "task-atlas-irrigation-drawings",
    projectId: "atlas-ranch",
    title: "Irrigation meter and backflow preventer drawings",
    dueLabel: "Waiting on Scott Brooks",
    court: "Developer Engineer",
    externalParty: "Scott Brooks",
    direction: "Owed to Us",
    notes: "Waiting on Scott Brooks for the irrigation meter and backflow preventer drawings.",
  });
  await ensureTask(scope, "atlas-ranch", name, (task) => /cameron reconciliation/i.test(text(task.title)), {
    id: "task-atlas-cameron-recon",
    projectId: "atlas-ranch",
    title: "Cameron reconciliation review meeting",
    dueDate: "2026-12-29",
    dueLabel: "Dec 29, 11:00 AM CT",
    court: "Taylor",
    notes: "Cameron reconciliation review meeting on 2026-12-29 at 11:00 AM CT. Court: Taylor.",
  });
  await ensureTask(scope, "atlas-ranch", name, (task) => /engineer lender consent/i.test(text(task.title)), {
    id: "task-atlas-lender-consent",
    projectId: "atlas-ranch",
    title: "Engineer lender consent",
    dueDate: "2027-01-04",
    dueLabel: "Jan 4",
    court: "Developer Engineer",
    externalParty: "Ryan Harper",
    direction: "Owed to Us",
    notes: "Ryan Harper is out until Jan 4 on the engineer lender consent.",
  });
}

async function syncBlueSky(scope: DataScope): Promise<void> {
  const name = await projectName(scope, "blue-sky", "Blue Sky Lockhart");
  await ensureTask(scope, "blue-sky", name, (task) => /2609619-com|lgi title commitment/i.test(text(task.title)), {
    id: "task-bluesky-lgi-title",
    projectId: "blue-sky",
    title: "LGI title commitment GF# 2609619-COM",
    dueDate: "2027-01-25",
    dueLabel: "Jan 25",
    court: "Developer Legal",
    externalParty: "Independence Title",
    direction: "Owed to Us",
    notes: "Waiting on Independence Title. LGI review period ends 2027-01-25.",
  });
  await ensureTask(scope, "blue-sky", name, (task) => /designation of improvement area|infrastructure covenant version/i.test(text(task.title)), {
    id: "task-bluesky-covenant",
    projectId: "blue-sky",
    title: "Resolve recorded Infrastructure Covenant version and missing Designation of Improvement Area",
    dueLabel: "Open",
    court: "Developer Legal",
    externalParty: "Mona / DBC",
    notes: "Resolve the recorded Infrastructure Covenant version (2026-010169) and the missing recorded Designation of Improvement Area. Court: Developer Legal, Mona.",
  });
  await ensureTask(scope, "blue-sky", name, (task) => /myblueskytx\.com|hoa website domain/i.test(text(task.title)), {
    id: "task-bluesky-domain",
    projectId: "blue-sky",
    title: "HOA website domain decision: myblueskytx.com",
    dueLabel: "Waiting on Carolyn",
    court: "Michael",
    externalParty: "Carolyn",
    notes: "HOA website domain decision is myblueskytx.com. Waiting on Carolyn.",
    isDecision: true,
  });
  await ensureTask(scope, "blue-sky", name, (task) => /december prosperity interest/i.test(text(task.title)), {
    id: "task-bluesky-prosperity-interest",
    projectId: "blue-sky",
    title: "December Prosperity interest",
    status: "done",
    dueDate: "2026-12-28",
    dueLabel: "Dec 28",
    court: "Taylor",
    notes: "December Prosperity interest paid with no late fee.",
  });
  await ensureTask(scope, "blue-sky", name, (task) => /planned environments invoice 5467|invoice 5467/i.test(text(task.title)), {
    id: "task-bluesky-pe-5467",
    projectId: "blue-sky",
    title: "Planned Environments invoice 5467 ($12,909.42)",
    status: "done",
    dueDate: "2026-12-28",
    dueLabel: "Dec 28",
    court: "Taylor",
    notes: "Planned Environments invoice 5467 ($12,909.42) approved.",
  });

  const payApp = (await loadTasks(scope, "blue-sky")).find((task) => /pay app #7/i.test(text(task.title)));
  await markDone(
    scope,
    "blue-sky",
    name,
    payApp,
    "CC Carlton Blue Sky Pay App #7 approved for payment. Checks couriered 2026-12-29.",
  );

  const tourNotes = "Cai and Harry tour of Blue Sky and Easton Park on 2026-12-31, 8:00 AM to 3:00 PM CT.";
  await upsertMilestone(scope, {
    id: "ms-bluesky-cai-tour",
    projectId: "blue-sky",
    kind: "Site Tour",
    title: "Cai + Harry tour of Blue Sky and Easton Park",
    dueDate: "2026-12-31",
    dueLabel: "Dec 31, 8 AM–3 PM CT",
    notes: tourNotes,
  });
  await upsertMilestone(scope, {
    id: "ms-easton-cai-tour",
    projectId: "easton-park",
    kind: "Site Tour",
    title: "Cai + Harry tour of Blue Sky and Easton Park",
    dueDate: "2026-12-31",
    dueLabel: "Dec 31, 8 AM–3 PM CT",
    notes: tourNotes,
  });
}

async function syncEaston(scope: DataScope): Promise<void> {
  const name = await projectName(scope, "easton-park", "Local at Easton Park");
  const tasks = await loadTasks(scope, "easton-park");
  const estoppel = tasks.find((task) => /estoppel/i.test(text(task.title)));
  await markDone(
    scope,
    "easton-park",
    name,
    estoppel,
    "Mona sent Wanda the signed Carma and Master Community estoppels on Dec 28. HOA and Declarant estoppels delivered to lender counsel.",
  );
  await ensureTask(scope, "easton-park", name, (task) => /architect and engineer consents/i.test(text(task.title)), {
    id: "task-easton-consents",
    projectId: "easton-park",
    title: "Architect and engineer consents",
    status: "done",
    dueDate: "2026-12-28",
    dueLabel: "Dec 28",
    court: "Developer Legal",
    externalParty: "Wanda",
    direction: "Owed to Us",
    notes: "Architect and engineer consents received by Wanda.",
  });

  const payoff = (await loadTasks(scope, "easton-park")).find((task) => /encore/i.test(text(task.title)) && /payoff/i.test(text(task.title)));
  const payoffNotes = "Encore payoff is good through 2027-01-29. Bank OZK closing moved to late January.";
  if (payoff && text(payoff.status) !== "archived") {
    await sql(
      `update tasks set title = $3, due_date = '2027-01-29', due_label = $4, notes = $5, updated_at = $6, updated_by = $7
       where scope = $1 and id = $2`,
      [
        scope,
        text(payoff.id),
        "Encore Bank payoff (good through Jan 29, 2027)",
        "Good through Jan 29, 2027",
        mergeNotes(text(payoff.notes), payoffNotes),
        new Date().toISOString(),
        ACTOR,
      ],
    );
    await logChange(scope, {
      action: "updated",
      projectId: "easton-park",
      projectName: name,
      title: "Encore Bank payoff (good through Jan 29, 2027)",
      detail: payoffNotes,
    });
  }

  await upsertMilestone(scope, {
    id: "ms-easton-park-target",
    projectId: "easton-park",
    kind: "Closing",
    title: "Bank OZK $34.5M construction loan funding",
    dueDate: null,
    dueLabel: "Late January 2027",
    notes: "Bank OZK closing moved to late January.",
  });
  await refreshEastonTarget(scope);

  await ensureTask(scope, "easton-park", name, (task) => /ozk borrower\/guarantor signature package|guaranty comments/i.test(text(task.title)), {
    id: "task-easton-ozk-package",
    projectId: "easton-park",
    title: "Review OZK borrower/guarantor signature package and DBC guaranty comments",
    dueLabel: "Late January",
    court: "Taylor",
    externalParty: "Developer Legal",
    notes: "Review the OZK borrower/guarantor signature package and the DBC guaranty comments. Court: Taylor, with Developer Legal.",
  });
}

async function syncDraws(scope: DataScope): Promise<void> {
  await upsertDraw(scope, {
    id: "draw-pay7",
    projectId: "blue-sky",
    kind: "Contractor Pay App",
    label: "Pay App #7",
    vendor: "CC Carlton",
    amount: "$2,569,021.76",
    status: "Approved",
    notes: "Approved for payment. Checks couriered 2026-12-29.",
    match: (row) => /pay app #7/i.test(text(row.label)),
  });
  await upsertDraw(scope, {
    id: "draw-pay3",
    projectId: "ridge-west",
    kind: "Contractor Pay App",
    label: "Pay App #3",
    vendor: "CC Carlton",
    amount: "$1.17M",
    status: "Approved",
    notes: "Approved for payment. Checks couriered 2026-12-29.",
    match: (row) => /pay app #3/i.test(text(row.label)),
  });
  await upsertDraw(scope, {
    id: "draw-prosperity-6",
    projectId: "blue-sky",
    kind: "Lender Draw",
    label: "Prosperity Draw #6",
    vendor: "Prosperity Bank",
    amount: "",
    status: "Funded",
    fundedOn: "Dec 18",
    notes: "Prosperity Draw #6 funded Dec 18.",
    match: (row) => /prosperity draw #6|draw #6/i.test(text(row.label)),
  });
  await upsertDraw(scope, {
    id: "draw-req1",
    projectId: "ridge-west",
    kind: "MUD Requisition",
    label: "Req #1",
    vendor: "Parklands MUD No. 1",
    amount: "$4.77M",
    status: "Funded",
    fundedOn: "Dec 16",
    notes: "Ridge NFA Req #1 funded Dec 16.",
    match: (row) => /^req\s*#?\s*1$/i.test(text(row.label).trim()),
  });
  await upsertDraw(scope, {
    id: "draw-plateau-31845",
    projectId: "ridge-west",
    kind: "Vendor Invoice",
    label: "Plateau invoice 31845",
    vendor: "Plateau",
    amount: "$5,005",
    status: "Approved",
    notes: "Plateau invoice 31845 ($5,005, due 2027-01-13) approved for Ridge West.",
    match: (row) => /31845/.test(text(row.label)),
  });
}

async function syncHuttoAndPursuits(scope: DataScope): Promise<void> {
  const hutto = await projectName(scope, "harvest-ridge", "Local at Hutto");
  const note = "Matt Loos at Olsson is reviewing the geotech report.";
  await appendProjectNote(scope, "harvest-ridge", note);
  await logChange(scope, {
    action: "note_added",
    projectId: "harvest-ridge",
    projectName: hutto,
    title: "Geotech report review",
    detail: note,
  });

  const pursuits = [
    {
      id: "pu-lake-travis",
      name: "Lake Travis",
      location: "Lake Travis",
      scale: "Land",
      summary: "Lake Travis LOIs were resent Dec 28.",
      nextStep: "Waiting on Clarke. LOIs good through 2027-01-12.",
    },
    {
      id: "pu-wild-ridge",
      name: "Wild Ridge",
      location: "Austin Metro",
      scale: "Land",
      summary: "Wild Ridge pursuit.",
      nextStep: "Waiting on Meritage diligence materials.",
    },
  ];
  for (const pursuit of pursuits) {
    const existing = await sql<TaskRow>("select * from pursuits where scope = $1 and (id = $2 or lower(name) = lower($3))", [
      scope,
      pursuit.id,
      pursuit.name,
    ]);
    if (!existing.length) {
      await sql(
        `insert into pursuits (scope, id, name, location, scale, summary, next_step, status, updated_at, updated_by)
         values ($1,$2,$3,$4,$5,$6,$7,'Under Review',$8,$9) on conflict do nothing`,
        [scope, pursuit.id, pursuit.name, pursuit.location, pursuit.scale, pursuit.summary, pursuit.nextStep, new Date().toISOString(), ACTOR],
      );
    } else {
      await sql(
        `update pursuits set summary = $3, next_step = $4, updated_at = $5, updated_by = $6 where scope = $1 and id = $2`,
        [
          scope,
          text(existing[0].id),
          mergeNotes(text(existing[0].summary), pursuit.summary),
          pursuit.nextStep,
          new Date().toISOString(),
          ACTOR,
        ],
      );
    }
    await logChange(scope, {
      action: existing.length ? "updated" : "added",
      projectId: "other-pursuits",
      projectName: "Other Pursuits",
      title: pursuit.name,
      detail: pursuit.nextStep,
    });
  }

  const pursuitsName = await projectName(scope, "other-pursuits", "Other Pursuits");
  await ensureTask(
    scope,
    "other-pursuits",
    pursuitsName,
    (task) => /monica hollins|otbc/i.test(text(task.title)),
    {
      id: "task-hollins-otbc",
      projectId: "other-pursuits",
      title: "Reply to Monica Hollins (OTBC) about meeting in early January",
      dueLabel: "Early Jan",
      court: "Michael",
      externalParty: "Monica Hollins (OTBC)",
      notes: "Reply to Monica Hollins (OTBC) about meeting in early January. Court: Michael.",
    },
  );
}

async function refreshStaleDrawNotes(scope: DataScope): Promise<void> {
  const updates = [
    ["draw-pay7", "Approved for payment. Checks couriered 2026-12-29.", /ready to pay before Dec 31/i],
    ["draw-pay3", "Approved for payment. Checks couriered 2026-12-29.", /Listed with the Dec 31 Ridge West checklist/i],
    ["draw-req1", "Ridge NFA Req #1 funded Dec 16.", /About \$17\.50M pro forma/i],
  ] as const;
  for (const [id, notes, stale] of updates) {
    const rows = await sql<{ notes: string }>("select notes from draws where scope = $1 and id = $2", [scope, id]);
    if (rows[0] && stale.test(rows[0].notes)) {
      await sql(
        "update draws set notes = $3, updated_at = $4, updated_by = $5 where scope = $1 and id = $2",
        [scope, id, notes, new Date().toISOString(), ACTOR],
      );
    }
  }
}

async function refreshEastonTarget(scope: DataScope): Promise<void> {
  const easton = await sql<{ milestone_target: string }>(
    "select milestone_target from projects where scope = $1 and id = 'easton-park'",
    [scope],
  );
  if (easton[0] && /jan 20/i.test(easton[0].milestone_target)) {
    await sql(
      "update projects set milestone_target = $2, updated_at = $3, updated_by = $4 where scope = $1 and id = 'easton-park'",
      [scope, "Late January 2027", new Date().toISOString(), ACTOR],
    );
  }
}

export async function applyEveningSync20261228(scope: DataScope): Promise<void> {
  const claimed = await sql<{ key: string }>(
    `insert into hub_meta (scope, key, value) values ($1, $2, '1')
     on conflict (scope, key) do nothing returning key`,
    [scope, SYNC_KEY],
  );
  if (!claimed.length) {
    await refreshEastonTarget(scope);
    await refreshStaleDrawNotes(scope);
    return;
  }

  try {
    await syncRidgeWest(scope);
    await syncMlk(scope);
    await syncAtlas(scope);
    await syncBlueSky(scope);
    await syncEaston(scope);
    await syncDraws(scope);
    await syncHuttoAndPursuits(scope);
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
