"use client";

import { useMemo, useState } from "react";
import { countdownLabel, formatDueDisplay } from "@/lib/dates";
import { COURT_CHOICES, type HubSnapshot, type ProjectRecord } from "@/lib/types";
import type { TaskRecord } from "@/lib/workspace";

async function api(path: string, init?: RequestInit) {
  const response = await fetch(path, { ...init, headers: { "content-type": "application/json", ...(init?.headers ?? {}) } });
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error || "Could not save that change.");
  }
  return response.json();
}

function calendarLink(title: string, dueDate: string | null): string | null {
  if (!dueDate) return null;
  const stamp = dueDate.replace(/-/g, "");
  return `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(title)}&dates=${stamp}/${stamp}`;
}

export function MorningView({
  hub,
  person,
  setPerson,
  readOnly,
  onReload,
  flash,
}: {
  hub: HubSnapshot;
  person: "Michael" | "Taylor" | "All";
  setPerson: (value: "Michael" | "Taylor" | "All") => void;
  readOnly: boolean;
  onReload: () => Promise<void>;
  flash: (message: string) => void;
}) {
  const mine = hub.tasks.filter((task) => task.status === "open" && (person === "All" || task.court === person));
  const overdue = [...mine.filter((task) => task.overdue)].sort((a, b) => (a.dueDate ?? "").localeCompare(b.dueDate ?? ""));
  const decisions = mine.filter((task) => task.isDecision);
  const court = [...mine].sort((a, b) => Number(b.critical) - Number(a.critical) || (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999"));
  const week = [...mine.filter((task) => task.dueIn7d)].sort((a, b) => (a.dueDate ?? "").localeCompare(b.dueDate ?? ""));
  const digest = [
    `Wilson Capital morning digest · ${person}`,
    "",
    "Overdue",
    ...overdue.map((task) => `- ${task.projectName}: ${task.title} (${formatDueDisplay(task.dueDate, task.dueLabel)})`),
    "",
    "Decisions waiting",
    ...decisions.map((task) => `- ${task.projectName}: ${task.title}`),
    "",
    "In court",
    ...court.map((task) => `- ${task.projectName}: ${task.title}`),
    "",
    "Due in next 7 days",
    ...week.map((task) => `- ${task.projectName}: ${task.title} (${formatDueDisplay(task.dueDate, task.dueLabel)})`),
  ].join("\n");

  return (
    <section className="panel">
      <div className="toolbar">
        <div>
          <h1 className="page-title">Morning View</h1>
          <p className="lede">Overdue work, decisions, court items, and the next 7 days.</p>
        </div>
        <div className="filters">
          {(["Michael", "Taylor", "All"] as const).map((value) => (
            <button key={value} type="button" className={`chip${person === value ? " active" : ""}`} onClick={() => setPerson(value)}>{value}</button>
          ))}
          <button type="button" className="btn" onClick={() => void navigator.clipboard.writeText(digest).then(() => flash("Digest copied"))}>Preview / Copy 7 AM Digest</button>
        </div>
      </div>
      <TaskSection title="Overdue" tasks={overdue} readOnly={readOnly} onReload={onReload} flash={flash} />
      <TaskSection title="Decisions Waiting on You" tasks={decisions} readOnly={readOnly} onReload={onReload} flash={flash} />
      <TaskSection title="In Your Court" tasks={court} readOnly={readOnly} onReload={onReload} flash={flash} />
      <TaskSection title="Due in Next 7 Days" tasks={week} readOnly={readOnly} onReload={onReload} flash={flash} />
      <details>
        <summary>7 AM digest preview</summary>
        <pre className="digest">{digest}</pre>
      </details>
    </section>
  );
}

function TaskSection({ title, tasks, readOnly, onReload, flash }: { title: string; tasks: TaskRecord[]; readOnly: boolean; onReload: () => Promise<void>; flash: (message: string) => void }) {
  return (
    <div style={{ marginTop: 18 }}>
      <h2>{title}</h2>
      {tasks.length ? tasks.map((task) => <TaskLine key={`${title}-${task.id}`} task={task} readOnly={readOnly} onReload={onReload} flash={flash} />) : <p className="caption">Nothing in this section.</p>}
    </div>
  );
}

export function TaskLine({ task, readOnly, onReload, flash }: { task: TaskRecord; readOnly: boolean; onReload: () => Promise<void>; flash: (message: string) => void }) {
  const [comment, setComment] = useState("");
  const [open, setOpen] = useState(false);
  const patch = async (body: Record<string, unknown>, message: string) => {
    await api(`/api/tasks/${encodeURIComponent(task.id)}`, { method: "PATCH", body: JSON.stringify(body) });
    flash(message);
    await onReload();
  };
  return (
    <div className={`item${task.status === "done" ? " done" : ""}${task.critical ? " critical" : ""}`}>
      <button type="button" className={`check${task.status === "done" ? " on" : ""}`} disabled={readOnly} onClick={() => void patch({ status: task.status === "done" ? "open" : "done" }, task.status === "done" ? "Marked open" : "Checked off")}>{task.status === "done" ? "✓" : ""}</button>
      <div>
        <div className="item-title">{task.title}</div>
        {task.notes ? <p className="caption">{task.notes}</p> : null}
        <div className="meta">
          <span>{task.projectName}</span>
          <span>{formatDueDisplay(task.dueDate, task.dueLabel)}</span>
          {task.externalParty ? <span className="badge">{task.externalParty}</span> : null}
          {task.critical ? <span className="badge critical">CRITICAL</span> : null}
          {task.overdue ? <span className="badge overdue">Overdue</span> : null}
          {task.isDecision ? <span className="badge soon">Decision</span> : null}
          {calendarLink(task.title, task.dueDate) ? <a href={calendarLink(task.title, task.dueDate) ?? "#"} target="_blank" rel="noreferrer">Add to Google Calendar</a> : null}
        </div>
        <div className="stamp">Updated by {task.updatedBy} · {task.comments.length} comment{task.comments.length === 1 ? "" : "s"}</div>
        <div className="filters" style={{ marginTop: 8 }}>
          {!readOnly ? <button type="button" className={`btn${task.critical ? " critical-btn on" : ""}`} onClick={() => void patch({ critical: !task.critical }, task.critical ? "Critical cleared" : "Marked critical")}>{task.critical ? "Critical" : "Mark Critical"}</button> : null}
          <button type="button" className="btn" onClick={() => setOpen((value) => !value)}>{open ? "Hide comments" : "Comments"}</button>
          {!readOnly ? <button type="button" className="btn" onClick={() => { if (window.confirm("Archive this task?")) void api(`/api/tasks/${encodeURIComponent(task.id)}`, { method: "PATCH", body: JSON.stringify({ status: "archived" }) }).then(async () => { flash("Task archived"); await onReload(); }); }}>Archive</button> : null}
        </div>
        {open ? (
          <div className="stack">
            {task.comments.map((item) => <p key={item.id} className="caption">{item.author}: {item.text}</p>)}
            {!readOnly ? (
              <form className="filters" onSubmit={(event) => { event.preventDefault(); if (!comment.trim()) return; void patch({ comment }, "Comment added").then(() => setComment("")); }}>
                <input className="field" value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Add a short comment" />
                <button className="btn brass" type="submit">Comment</button>
              </form>
            ) : null}
          </div>
        ) : null}
      </div>
      {!readOnly ? (
        <select className="field court-select" value={task.court} onChange={(e) => void patch({ court: e.target.value }, "Court updated")}>
          {COURT_CHOICES.map((court) => <option key={court} value={court}>{court}</option>)}
        </select>
      ) : <span className="badge">{task.court}</span>}
    </div>
  );
}

export function TasksView({ hub, readOnly, onReload, flash }: { hub: HubSnapshot; readOnly: boolean; onReload: () => Promise<void>; flash: (message: string) => void }) {
  const rows = hub.tasks.filter((task) => task.status !== "archived");
  return (
    <section className="panel">
      <h1 className="page-title">Tasks</h1>
      <p className="lede">{rows.filter((task) => task.status === "open").length} open. Dates sort chronologically, with undated items last.</p>
      {rows.map((task) => <TaskLine key={task.id} task={task} readOnly={readOnly} onReload={onReload} flash={flash} />)}
    </section>
  );
}

export function ActivityView({ hub, projectId }: { hub: HubSnapshot; projectId?: string }) {
  const rows = hub.activity.filter((item) => !projectId || item.projectId === projectId).slice(0, projectId ? 8 : 80);
  return (
    <section className="panel">
      <h2>{projectId ? "Activity" : "Activity Log"}</h2>
      {rows.length ? rows.map((item) => (
        <article key={item.id} className="record">
          <h3>{item.action.replace(/_/g, " ")}</h3>
          <p>{item.actor} · {item.projectName || "Hub"} · {item.title}</p>
          {item.detail ? <p className="caption">{item.detail}</p> : null}
          <p>{item.createdAt}</p>
        </article>
      )) : <p className="caption">No activity yet.</p>}
    </section>
  );
}

export function MilestonesView({ hub, projectId, readOnly, onReload, flash }: { hub: HubSnapshot; projectId?: string; readOnly: boolean; onReload: () => Promise<void>; flash: (message: string) => void }) {
  const rows = hub.milestones.filter((item) => !projectId || item.projectId === projectId);
  return (
    <section className="panel">
      <div className="toolbar">
        <h2>Deal & PSA Milestones</h2>
        <a className="btn" href={`/api/export/ics${projectId ? `?projectId=${encodeURIComponent(projectId)}` : ""}`}>Export Calendar (.ics)</a>
      </div>
      {rows.map((item) => (
        <article key={item.id} className="record">
          <h3>{item.projectName} · {item.kind}</h3>
          <p>{item.title}</p>
          {item.notes ? <p className="caption">{item.notes}</p> : null}
          <p>{countdownLabel(item.dueDate)} · {formatDueDisplay(item.dueDate, item.dueLabel)}</p>
          {calendarLink(item.title, item.dueDate) ? <p><a href={calendarLink(item.title, item.dueDate) ?? "#"} target="_blank" rel="noreferrer">Add to Google Calendar</a></p> : null}
        </article>
      ))}
      {!readOnly ? <MilestoneForm projects={hub.projects} projectId={projectId} onAdded={async () => { flash("Milestone added"); await onReload(); }} /> : null}
    </section>
  );
}

function MilestoneForm({ projects, projectId, onAdded }: { projects: ProjectRecord[]; projectId?: string; onAdded: () => Promise<void> }) {
  const [title, setTitle] = useState("");
  const [kind, setKind] = useState("Feasibility");
  const [project, setProject] = useState(projectId ?? projects[0]?.id ?? "");
  const [dueDate, setDueDate] = useState("");
  return (
    <form className="composer" onSubmit={(event) => { event.preventDefault(); if (!title.trim()) return; void api("/api/workspace", { method: "POST", body: JSON.stringify({ kind: "milestone", projectId: projectId ?? project, milestoneKind: kind, title, dueDate }) }).then(async () => { setTitle(""); await onAdded(); }); }}>
      <input className="field" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Milestone" />
      <select className="field" value={kind} onChange={(e) => setKind(e.target.value)}>{["Feasibility", "Earnest Money", "Title Objections", "Closing"].map((item) => <option key={item}>{item}</option>)}</select>
      {!projectId ? <select className="field" value={project} onChange={(e) => setProject(e.target.value)}>{projects.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select> : null}
      <input className="field" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
      <button className="btn brass" type="submit">+ Add milestone</button>
    </form>
  );
}

export function DrawsView({ hub, projectId, readOnly, onReload, flash }: { hub: HubSnapshot; projectId?: string; readOnly: boolean; onReload: () => Promise<void>; flash: (message: string) => void }) {
  const [kind, setKind] = useState("All");
  const draws = hub.draws.filter((item) => (!projectId || item.projectId === projectId) && (kind === "All" || item.kind === kind));
  const budgets = hub.budgets.filter((item) => !projectId || item.projectId === projectId);
  return (
    <section className="panel">
      <h2>Draws & Budget</h2>
      <div className="filters">{["All", "Lender Draw", "MUD Requisition", "Contractor Pay App"].map((item) => <button key={item} type="button" className={`chip${kind === item ? " active" : ""}`} onClick={() => setKind(item)}>{item}</button>)}</div>
      {draws.map((item) => (
        <article key={item.id} className="record">
          <h3>{item.projectName} · {item.label}</h3>
          <p>{item.kind} · {item.vendor} · {item.amount} · {item.status}</p>
          <p>{item.notes}</p>
          {!readOnly ? <button type="button" className="btn" onClick={() => void api("/api/workspace", { method: "POST", body: JSON.stringify({ kind: "draw", projectId: item.projectId, drawKind: item.kind, label: item.label, vendor: item.vendor, amount: item.amount, status: item.status === "Submitted" ? "Approved" : item.status === "Approved" ? "Funded" : "Funded", notes: item.notes }) }).then(async () => { flash("Draw updated"); await onReload(); })}>Advance status</button> : null}
        </article>
      ))}
      <h2 style={{ marginTop: 18 }}>Budget vs Actual</h2>
      {budgets.map((item) => {
        const budget = Number(String(item.budget).replace(/[^0-9.]/g, ""));
        const actual = Number(String(item.actual).replace(/[^0-9.]/g, ""));
        const pct = budget > 0 && actual > 0 ? Math.min(100, Math.round((actual / budget) * 100)) : 0;
        return (
          <article key={item.projectId} className="record">
            <h3>{item.projectName}</h3>
            <p>Budget {item.budget || "Not tracked"} · Actual {item.actual || "Not tracked"} · {pct ? `${pct}% spent` : "No percent on file"}</p>
            <div className="bar-track"><div className="bar-fill" style={{ width: `${pct}%`, background: "#173E62" }} /></div>
          </article>
        );
      })}
      {!readOnly ? <DrawForm projects={hub.projects} projectId={projectId} onAdded={async () => { flash("Draw added"); await onReload(); }} /> : null}
    </section>
  );
}

function DrawForm({ projects, projectId, onAdded }: { projects: ProjectRecord[]; projectId?: string; onAdded: () => Promise<void> }) {
  const [label, setLabel] = useState("");
  const [project, setProject] = useState(projectId ?? projects[0]?.id ?? "");
  return (
    <form className="composer" onSubmit={(event) => { event.preventDefault(); if (!label.trim()) return; void api("/api/workspace", { method: "POST", body: JSON.stringify({ kind: "draw", projectId: projectId ?? project, label, drawKind: "Lender Draw", status: "Submitted" }) }).then(async () => { setLabel(""); await onAdded(); }); }}>
      <input className="field" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Draw or pay app" />
      {!projectId ? <select className="field" value={project} onChange={(e) => setProject(e.target.value)}>{projects.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select> : null}
      <button className="btn brass" type="submit">+ Add draw</button>
    </form>
  );
}

export function ContactsView({ hub, projectId }: { hub: HubSnapshot; projectId?: string }) {
  const [category, setCategory] = useState("All");
  const rows = hub.contacts.filter((item) => (category === "All" || item.category === category) && (!projectId || item.projectIds.includes(projectId)));
  return (
    <section className="panel">
      <h2>Contacts</h2>
      <div className="filters">{["All", "Counsel", "Engineers", "Lenders", "Title", "Brokers / Consultants"].map((item) => <button key={item} type="button" className={`chip${category === item ? " active" : ""}`} onClick={() => setCategory(item)}>{item}</button>)}</div>
      {rows.map((item) => (
        <article key={item.id} className="record">
          <h3>{item.name}</h3>
          <p>{item.firm} · {item.role} · {item.category}</p>
          <p>{item.email ? <a href={`mailto:${item.email}`}>{item.email}</a> : "Email not on file"} · {item.phone ? <a href={`tel:${item.phone}`}>{item.phone}</a> : "Phone not on file"}</p>
        </article>
      ))}
    </section>
  );
}

export function EntitlementsView({ hub, projectId }: { hub: HubSnapshot; projectId?: string }) {
  const rows = hub.entitlements.filter((item) => !projectId || item.projectId === projectId);
  return (
    <section className="panel">
      <h2>Permits & Entitlements</h2>
      {rows.map((item) => (
        <article key={item.id} className="record">
          <h3>{item.projectName} · {item.kind}</h3>
          <p>{item.agency} · {item.status} · {item.targetLabel || "Add date"}</p>
          <p>{item.notes}</p>
        </article>
      ))}
    </section>
  );
}

export function PursuitsView({ hub, readOnly, onReload, flash }: { hub: HubSnapshot; readOnly: boolean; onReload: () => Promise<void>; flash: (message: string) => void }) {
  return (
    <section className="panel">
      <h1 className="page-title">Pursuits Pipeline</h1>
      <div className="project-grid">
        {hub.pursuits.map((item) => (
          <article key={item.id} className="record">
            <h3>{item.name}</h3>
            <p>{item.location} · {item.scale}</p>
            <p>{item.summary}</p>
            <p>Next: {item.nextStep || "Not set"}</p>
            {!readOnly ? (
              <select className="field" value={item.status} onChange={(e) => void api("/api/workspace", { method: "POST", body: JSON.stringify({ kind: "pursuit", id: item.id, status: e.target.value, nextStep: item.nextStep }) }).then(async () => { flash("Pursuit updated"); await onReload(); })}>
                {["Go", "Under Review", "Hold", "No-Go"].map((status) => <option key={status}>{status}</option>)}
              </select>
            ) : <span className="badge">{item.status}</span>}
            {!readOnly ? <button type="button" className="btn brass" onClick={() => void api("/api/workspace", { method: "POST", body: JSON.stringify({ kind: "promote-pursuit", id: item.id }) }).then(async () => { flash("Promoted to active project"); await onReload(); })}>Promote to Active Project</button> : null}
          </article>
        ))}
      </div>
    </section>
  );
}

export function ArchiveView({ hub, readOnly, onReload, flash }: { hub: HubSnapshot; readOnly: boolean; onReload: () => Promise<void>; flash: (message: string) => void }) {
  return (
    <section className="panel">
      <h1 className="page-title">Archive / Restore</h1>
      <h2>Archived Tasks</h2>
      {hub.archivedTasks.map((task) => (
        <article key={task.id} className="record">
          <h3>{task.title}</h3>
          <p>{task.projectName}</p>
          {!readOnly ? <button type="button" className="btn" onClick={() => void api("/api/workspace", { method: "POST", body: JSON.stringify({ kind: "restore-task", id: task.id, title: task.title }) }).then(async () => { flash("Task restored"); await onReload(); })}>Restore</button> : null}
          {!readOnly ? <button type="button" className="btn" onClick={() => { if (window.confirm("Permanently delete this archived task?")) void fetch(`/api/tasks/${encodeURIComponent(task.id)}?permanent=1`, { method: "DELETE" }).then(async () => { flash("Task deleted"); await onReload(); }); }}>Delete permanently</button> : null}
        </article>
      ))}
      <h2>Archived Projects</h2>
      {hub.archivedProjects.map((project) => (
        <article key={project.id} className="record">
          <h3>{project.name}</h3>
          {!readOnly ? <button type="button" className="btn" onClick={() => void api("/api/workspace", { method: "POST", body: JSON.stringify({ kind: "restore-project", id: project.id, title: project.name }) }).then(async () => { flash("Project restored"); await onReload(); })}>Restore</button> : null}
        </article>
      ))}
    </section>
  );
}

export function AccessPanel({ hub, onReload, flash }: { hub: HubSnapshot; onReload: () => Promise<void>; flash: (message: string) => void }) {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("Editor");
  if (hub.viewer.role !== "Admin") return null;
  return (
    <section className="panel">
      <h2>Permissions / Access</h2>
      {hub.roles.map((item) => <p key={item.email}>{item.email} · {item.role}</p>)}
      <form className="composer" onSubmit={(event) => { event.preventDefault(); void api("/api/workspace", { method: "POST", body: JSON.stringify({ kind: "role", email, role }) }).then(async () => { flash("Access updated"); setEmail(""); await onReload(); }); }}>
        <input className="field" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email" />
        <select className="field" value={role} onChange={(e) => setRole(e.target.value)}>{["Admin", "Editor", "Partner"].map((item) => <option key={item}>{item}</option>)}</select>
        <button className="btn brass" type="submit">Save role</button>
      </form>
    </section>
  );
}

