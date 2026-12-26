"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { courtLabel, formatStamp } from "@/lib/format";
import { safeHttpsUrl } from "@/lib/urls";
import { AccessPanel, ActivityView, ArchiveView, ContactsView, DrawsView, EntitlementsView, MilestonesView, MorningView, PursuitsView, TasksView } from "@/components/HubExtras";
import {
  COURT_CHOICES,
  STAGE_ORDER,
  type ContractCategory,
  type ContractRecord,
  type CourtChoice,
  type DeadlineItem,
  type HubSnapshot,
  type PendingItem,
  type ProjectRecord,
  type Stage,
} from "@/lib/types";

type NavView = "overview" | "morning" | "pending" | "deadlines" | "contracts" | "activity" | "milestones" | "draws" | "contacts" | "entitlements" | "pursuits" | "archive" | "access" | `court-${CourtChoice}` | `proj-${string}`;
type StageFilter = "All" | Stage;
type QuickFilter = "All" | "Critical" | "Overdue" | CourtChoice;
type AddKind = "pending" | "deadline" | "note";

const OTHER_COURTS = COURT_CHOICES.filter((court) => court !== "Michael" && court !== "Taylor");

const CAPITAL_ROWS = [
  ["Atlas Ranch", "$16.0M (2026)", "Encore land loan $26.0M, closed", "Not closed. $24.5M basis allocation still to decide"],
  ["Blue Sky Lockhart", "$30.0M (2025)", "Prosperity land $30.0M; Prosperity construction $20.0M ($13.1M funded); JPM subordinate bonds $500K", "Chisholm MUD No. 1 NFA Series 2026 CABs $22.35M par; Project Fund $7.22M (11/30). SH 130 BSI reimbursement up to $5.0M, separate"],
  ["Ridge West", "$55.0M (2026)", "UBank land loan $49.0M, closed", "Parklands MUD No. 1 NFA Series 2026 CABs $32.8M par; Project Fund $22.28M (11/30)"],
  ["Local at Easton Park", "$5.0M (2025)", "Encore acquisition $3.8M, closed. Bank OZK $34.5M committed, not closed", "—"],
  ["Local at Hutto", "$3.4M (2025)", "Encore acquisition $2.7M + second lien $1.6M, closed. VeraBank $34.2M planned", "—"],
  ["Local at Wildhorse", "$6.2M (2025)", "Encore acquisition $4.5M, closed. Construction loan $44.8M planned", "—"],
  ["Other active projects", "No equity on file", "No closed debt on file", "—"],
];

const BAR_COLORS = ["#BDA588", "#AC8D68", "#173E62", "#66717A", "#BDA588", "#AC8D68", "#173E62", "#66717A", "#BDA588"];

function isCritical(item: PendingItem): boolean {
  return item.critical || item.priority === "Critical";
}

function urgencyRank(item: PendingItem): number {
  if (isCritical(item)) return 0;
  if (item.overdue) return 1;
  if (item.dueIn7d) return 2;
  if (item.dueIn30d) return 3;
  return 4;
}

function sortByUrgency(items: PendingItem[]): PendingItem[] {
  return [...items].sort((a, b) => urgencyRank(a) - urgencyRank(b) || a.due.localeCompare(b.due) || a.title.localeCompare(b.title));
}

function matchesQuickFilter(item: PendingItem, filter: QuickFilter): boolean {
  if (item.done) return false;
  if (filter === "All") return true;
  if (filter === "Critical") return isCritical(item);
  if (filter === "Overdue") return item.overdue;
  return item.court === filter;
}

async function api(path: string, init?: RequestInit) {
  const response = await fetch(path, {
    ...init,
    headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error || "Could not save that change.");
  }
  return response.json();
}

export function HubApp() {
  const [hub, setHub] = useState<HubSnapshot | null>(null);
  const [error, setError] = useState("");
  const [view, setView] = useState<NavView>("overview");
  const [toast, setToast] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const editingRef = useRef<string | null>(null);
  const [query, setQuery] = useState("");

  const [overviewStage, setOverviewStage] = useState<StageFilter>("All");
  const [layout, setLayout] = useState<"Grid" | "List">("Grid");
  const [pendingDir, setPendingDir] = useState<"All" | "We Owe" | "Owed to Us">("All");
  const [pendingCourt, setPendingCourt] = useState<"All" | CourtChoice>("All");
  const [pendingProject, setPendingProject] = useState("All");
  const [pendingWindow, setPendingWindow] = useState<"All" | "Overdue" | "Due in 7d">("All");
  const [showDone, setShowDone] = useState(false);
  const [dlWindow, setDlWindow] = useState("All");
  const [contractCat, setContractCat] = useState<"All" | ContractCategory>("All");
  const [quickFilter, setQuickFilter] = useState<QuickFilter>("All");
  const [addOpen, setAddOpen] = useState(false);
  const [partnerPreview, setPartnerPreview] = useState(false);
  const [morningPerson, setMorningPerson] = useState<"Michael" | "Taylor" | "All">("All");

  editingRef.current = editing;

  const load = useCallback(async (quiet = false) => {
    try {
      const snapshot = (await api("/api/hub")) as HubSnapshot;
      setHub((prev) => {
        if (!prev || !editingRef.current) return snapshot;
        return mergeWhileEditing(prev, snapshot, editingRef.current);
      });
      if (!quiet) setError("");
    } catch (err) {
      if (!quiet) setError(err instanceof Error ? err.message : "Could not load the hub.");
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(true), 3500);
    return () => window.clearInterval(timer);
  }, [load]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(""), 2200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const navigate = (next: NavView) => {
    setView(next);
    setEditing(null);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const flash = (message: string) => setToast(message);

  const projects = hub?.projects ?? [];
  const pending = hub?.pending ?? [];
  const deadlines = hub?.deadlines ?? [];
  const contracts = hub?.contracts ?? [];
  const openPending = pending.filter((item) => !item.done);

  const courtCounts = useMemo(() => {
    const counts = Object.fromEntries(COURT_CHOICES.map((court) => [court, { open: 0, overdue: 0 }])) as Record<
      CourtChoice,
      { open: number; overdue: number }
    >;
    for (const item of openPending) {
      counts[item.court].open += 1;
      if (item.overdue) counts[item.court].overdue += 1;
    }
    return counts;
  }, [openPending]);

  const projectsByStage = useMemo(() => {
    const map: Record<Stage, ProjectRecord[]> = {
      Construction: [],
      "Entitlement & Predevelopment": [],
      Underwriting: [],
    };
    for (const project of projects) map[project.stage]?.push(project);
    return map;
  }, [projects]);

  const patchPending = async (id: string, body: Record<string, unknown>, message = "Saved") => {
    const stamp = { updatedAt: new Date().toISOString(), updatedBy: hub?.viewer.name || "Team member" };
    setHub((prev) =>
      prev
        ? {
            ...prev,
            pending: prev.pending.map((item) => (item.id === id ? ({ ...item, ...optimisticPending(body), ...stamp } as PendingItem) : item)),
          }
        : prev,
    );
    try {
      await api(`/api/pending/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(body) });
      flash(message);
      await load(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save.");
      await load(true);
    }
  };

  if (!hub) {
    return (
      <div className="app">
        <header className="brand-bar">
          <img src="/images/wc-logo-padded.png" alt="Wilson Capital logo" />
        </header>
        <div className="shell">
          <main className="main">
            <section className="panel">
              <h2>Wilson Capital Project Hub</h2>
              <p className="lede">{error || "Loading the shared portfolio…"}</p>
            </section>
          </main>
        </div>
      </div>
    );
  }

  const readOnly = partnerPreview || hub.viewer.role === "Partner";

  const mobileOptions: { value: NavView; label: string }[] = [
    { value: "overview", label: "Home" },
    { value: "pending", label: `Pending Checklist (${openPending.length})` },
    { value: "deadlines", label: "Deadlines & Tasks" },
    { value: "contracts", label: "Contracts & Financing" },
    ...COURT_CHOICES.map((court) => ({ value: `court-${court}` as NavView, label: `${courtLabel(court)} (${courtCounts[court].open})` })),
    ...STAGE_ORDER.flatMap((stage) =>
      projectsByStage[stage].map((project) => ({ value: `proj-${project.id}` as NavView, label: `${project.name} · ${stage}` })),
    ),
  ];

  return (
    <div className="app">
      <header className="brand-bar">
        <button type="button" className="brand-home" onClick={() => navigate("overview")} aria-label="Wilson Capital, go to Home">
          <img src="/images/wc-logo-padded.png" alt="Wilson Capital logo" />
        </button>
        <div className="header-actions">
          <a className="btn" href="/api/export/xlsx">Export Excel</a>
          <button type="button" className="btn" onClick={() => window.print()}>Export PDF</button>
          {hub.viewer.role === "Admin" ? <button type="button" className="btn" onClick={() => setPartnerPreview((value) => !value)}>{partnerPreview ? "Exit Partner View" : "Preview Partner View"}</button> : null}
          {!readOnly ? <button type="button" className="btn header-add" onClick={() => setAddOpen(true)}>+ Add</button> : null}
        </div>
      </header>

      <div className="shell">
        <div className="mobile-nav">
          <select className="field" aria-label="Navigate" value={view} onChange={(e) => navigate(e.target.value as NavView)} style={{ width: "100%" }}>
            {mobileOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>

        <aside className="rail">
          <NavButton active={view === "overview"} onClick={() => navigate("overview")} label="Home" />
          <NavButton active={view === "morning"} onClick={() => navigate("morning")} label="Morning View" />
          <NavButton active={view === "pending"} onClick={() => navigate("pending")} label="Tasks" count={String(openPending.length)} />
          <NavButton active={view === "milestones"} onClick={() => navigate("milestones")} label="Milestones" />
          <NavButton active={view === "draws"} onClick={() => navigate("draws")} label="Draws & Budget" />
          <NavButton active={view === "contacts"} onClick={() => navigate("contacts")} label="Contacts" />
          <NavButton active={view === "entitlements"} onClick={() => navigate("entitlements")} label="Permits & Entitlements" />
          <NavButton active={view === "pursuits"} onClick={() => navigate("pursuits")} label="Pursuits Pipeline" />
          <NavButton active={view === "activity"} onClick={() => navigate("activity")} label="Activity Log" />
          <NavButton active={view === "archive"} onClick={() => navigate("archive")} label="Archive / Restore" />
          {hub.viewer.role === "Admin" ? <NavButton active={view === "access"} onClick={() => navigate("access")} label="Permissions" /> : null}
          <NavButton active={view === "contracts"} onClick={() => navigate("contracts")} label="Contracts & Financing" count={String(contracts.length)} />

          <div className="group-label">Whose Court</div>
          {COURT_CHOICES.map((court) => (
            <NavButton
              key={court}
              active={view === `court-${court}`}
              onClick={() => navigate(`court-${court}`)}
              label={courtLabel(court)}
              count={courtCounts[court].overdue ? `${courtCounts[court].overdue} late` : String(courtCounts[court].open)}
              late={courtCounts[court].overdue > 0}
            />
          ))}

          {STAGE_ORDER.map((stage) => (
            <div key={stage}>
              <div className="group-label">{stage}</div>
              {projectsByStage[stage].map((project) => {
                const open = openPending.filter((item) => item.projectId === project.id);
                const late = open.filter((item) => item.overdue).length;
                return (
                  <NavButton
                    key={project.id}
                    active={view === `proj-${project.id}`}
                    onClick={() => navigate(`proj-${project.id}`)}
                    label={project.name}
                    count={late ? `${late} late` : String(open.length)}
                    late={late > 0}
                  />
                );
              })}
            </div>
          ))}
        </aside>

        <main className="main">
          <CourtFilterBar
            filter={quickFilter}
            pending={pending}
            onChange={setQuickFilter}
          />
          {quickFilter !== "All" ? (
            <FilteredQueue
              filter={quickFilter}
              hub={hub}
              editing={editing}
              setEditing={setEditing}
              onPatch={patchPending}
              onReload={() => load(true)}
              flash={flash}
              navigate={navigate}
            />
          ) : null}
          {error ? <section className="panel"><p className="lede">{error}</p></section> : null}
          {view === "overview" ? (
            <HomeView
              hub={hub}
              query={query}
              setQuery={setQuery}
              overviewStage={overviewStage}
              setOverviewStage={setOverviewStage}
              layout={layout}
              setLayout={setLayout}
              courtCounts={courtCounts}
              navigate={navigate}
              quickFilter={quickFilter}
              pendingRow={(item) => (
                <PendingRow
                  key={item.id}
                  item={item}
                  projects={projects}
                  showProject
                  editing={editing === item.id}
                  setEditing={setEditing}
                  onPatch={patchPending}
                  onOpenProject={(id) => navigate(`proj-${id}`)}
                  onArchive={async () => {
                    await api(`/api/pending/${encodeURIComponent(item.id)}`, { method: "DELETE" });
                    flash("Item archived");
                    await load(true);
                  }}
                />
              )}
            />
          ) : null}
          {view === "morning" ? <MorningView hub={hub} person={morningPerson} setPerson={setMorningPerson} readOnly={readOnly} onReload={() => load(true)} flash={flash} /> : null}
          {view === "activity" ? <ActivityView hub={hub} /> : null}
          {view === "milestones" ? <MilestonesView hub={hub} readOnly={readOnly} onReload={() => load(true)} flash={flash} /> : null}
          {view === "draws" ? <DrawsView hub={hub} readOnly={readOnly} onReload={() => load(true)} flash={flash} /> : null}
          {view === "contacts" ? <ContactsView hub={hub} /> : null}
          {view === "entitlements" ? <EntitlementsView hub={hub} /> : null}
          {view === "pursuits" ? <PursuitsView hub={hub} readOnly={readOnly} onReload={() => load(true)} flash={flash} /> : null}
          {view === "archive" ? <ArchiveView hub={hub} readOnly={readOnly} onReload={() => load(true)} flash={flash} /> : null}
          {view === "access" ? <AccessPanel hub={hub} onReload={() => load(true)} flash={flash} /> : null}
          {view === "pending" ? (
            <TasksView hub={hub} readOnly={readOnly} onReload={() => load(true)} flash={flash} />
          ) : null}
          {view === "deadlines" ? (
            <PendingView
              hub={hub}
              query={query}
              setQuery={setQuery}
              pendingDir={pendingDir}
              setPendingDir={setPendingDir}
              pendingCourt={pendingCourt}
              setPendingCourt={setPendingCourt}
              pendingProject={pendingProject}
              setPendingProject={setPendingProject}
              pendingWindow={pendingWindow}
              setPendingWindow={setPendingWindow}
              showDone={showDone}
              setShowDone={setShowDone}
              editing={editing}
              setEditing={setEditing}
              onPatch={patchPending}
              onReload={() => load(true)}
              flash={flash}
              navigate={navigate}
            />
          ) : null}
          {view === "deadlines" ? (
            <DeadlinesView
              hub={hub}
              query={query}
              setQuery={setQuery}
              dlWindow={dlWindow}
              setDlWindow={setDlWindow}
              editing={editing}
              setEditing={setEditing}
              onReload={() => load(true)}
              flash={flash}
              navigate={navigate}
            />
          ) : null}
          {view === "contracts" ? (
            <ContractsView
              hub={hub}
              query={query}
              setQuery={setQuery}
              contractCat={contractCat}
              setContractCat={setContractCat}
              editing={editing}
              setEditing={setEditing}
              onReload={() => load(true)}
              flash={flash}
              navigate={navigate}
            />
          ) : null}
          {view.startsWith("court-") ? (
            <CourtView
              court={view.slice(6) as CourtChoice}
              hub={hub}
              query={query}
              setQuery={setQuery}
              showDone={showDone}
              setShowDone={setShowDone}
              editing={editing}
              setEditing={setEditing}
              onPatch={patchPending}
              onReload={() => load(true)}
              flash={flash}
              navigate={navigate}
              count={courtCounts[view.slice(6) as CourtChoice]}
            />
          ) : null}
          {view.startsWith("proj-") ? (
            <ProjectView
              project={projects.find((project) => project.id === view.slice(5))}
              hub={hub}
              readOnly={readOnly}
              editing={editing}
              setEditing={setEditing}
              onPatch={patchPending}
              onReload={() => load(true)}
              flash={flash}
              navigate={navigate}
            />
          ) : null}
          <p className="footer-note">
            Wilson Capital Project Hub · Shared with the development team · Signed in as {hub.viewer.name}
            {hub.viewer.simulated ? " (local preview viewer)" : ""}
          </p>
        </main>
      </div>
      {addOpen ? (
        <QuickAddModal
          projects={projects}
          onClose={() => setAddOpen(false)}
          onAdded={async (message) => {
            setAddOpen(false);
            flash(message);
            await load(true);
          }}
        />
      ) : null}
      {toast ? <div className="toast">{toast}</div> : null}
    </div>
  );
}

function CourtFilterBar({
  filter,
  pending,
  onChange,
}: {
  filter: QuickFilter;
  pending: PendingItem[];
  onChange: (value: QuickFilter) => void;
}) {
  const open = pending.filter((item) => !item.done);
  const countFor = (value: QuickFilter) => open.filter((item) => matchesQuickFilter(item, value)).length;
  const pills: { value: QuickFilter; label: string }[] = [
    { value: "All", label: "All" },
    { value: "Michael", label: "Michael" },
    { value: "Taylor", label: "Taylor" },
    { value: "Overdue", label: "Overdue" },
    { value: "Critical", label: "Critical" },
    ...OTHER_COURTS.map((court) => ({ value: court, label: court })),
  ];
  return (
    <div className="court-filter" role="toolbar" aria-label="My Court quick filter">
      <span className="label">My Court</span>
      {pills.map((pill) => (
        <button
          key={pill.value}
          type="button"
          className={`chip${filter === pill.value ? " active" : ""}${pill.value === "Overdue" ? " overdue" : ""}${pill.value === "Critical" ? " critical" : ""}`}
          onClick={() => onChange(pill.value)}
        >
          {pill.label}
          <span className="count">{countFor(pill.value)}</span>
        </button>
      ))}
    </div>
  );
}

function FilteredQueue({
  filter,
  hub,
  editing,
  setEditing,
  onPatch,
  onReload,
  flash,
  navigate,
}: {
  filter: QuickFilter;
  hub: HubSnapshot;
  editing: string | null;
  setEditing: (value: string | null) => void;
  onPatch: (id: string, body: Record<string, unknown>, message?: string) => Promise<void>;
  onReload: () => Promise<void>;
  flash: (message: string) => void;
  navigate: (view: NavView) => void;
}) {
  const rows = sortByUrgency(hub.pending.filter((item) => matchesQuickFilter(item, filter)));
  const title =
    filter === "Overdue"
      ? "Overdue across all projects"
      : filter === "Critical"
        ? "Critical across all projects"
        : `${filter}'s court across all projects`;
  return (
    <section className="panel">
      <h2>{title}</h2>
      <p className="caption">{rows.length} open item{rows.length === 1 ? "" : "s"}, sorted by urgency and due date.</p>
      <div>
        {rows.length ? rows.map((item) => (
          <PendingRow
            key={item.id}
            item={item}
            projects={hub.projects}
            showProject
            editing={editing === item.id}
            setEditing={setEditing}
            onPatch={onPatch}
            onOpenProject={(id) => navigate(`proj-${id}`)}
            onArchive={async () => {
              await api(`/api/pending/${encodeURIComponent(item.id)}`, { method: "DELETE" });
              flash("Item archived");
              await onReload();
            }}
          />
        )) : <p className="caption">No open items match this filter.</p>}
      </div>
    </section>
  );
}

function QuickAddModal({
  projects,
  onClose,
  onAdded,
}: {
  projects: ProjectRecord[];
  onClose: () => void;
  onAdded: (message: string) => Promise<void>;
}) {
  const [kind, setKind] = useState<AddKind>("pending");
  const [projectId, setProjectId] = useState(projects[0]?.id ?? "");
  const [title, setTitle] = useState("");
  const [court, setCourt] = useState<CourtChoice>("Michael");
  const [due, setDue] = useState("");
  const [critical, setCritical] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const selected = projects.find((project) => project.id === projectId) ?? projects[0];

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <form
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-label="Add a pending item, deadline, or note"
        onClick={(event) => event.stopPropagation()}
        onSubmit={(event) => {
          event.preventDefault();
          if (!title.trim() || !selected) return;
          setSaving(true);
          setError("");
          const request =
            kind === "deadline"
              ? api("/api/deadlines", {
                  method: "POST",
                  body: JSON.stringify({
                    title: title.trim(),
                    projectId: selected.id,
                    projectName: selected.name,
                    date: due.trim() || "TBD",
                    court,
                    stage: selected.stage,
                    window: "30d",
                    note: "",
                  }),
                })
              : api("/api/pending", {
                  method: "POST",
                  body: JSON.stringify({
                    title: title.trim(),
                    projectId: selected.id,
                    court,
                    due: due.trim(),
                    direction: "We Owe",
                    priority: critical ? "Critical" : "Normal",
                    critical,
                    notes: kind === "note" ? title.trim() : "",
                    kind,
                  }),
                });
          void request
            .then(async () => {
              await onAdded(kind === "deadline" ? "Deadline added" : kind === "note" ? "Note added" : "Item added");
            })
            .catch((err: unknown) => {
              setError(err instanceof Error ? err.message : "Could not save.");
              setSaving(false);
            });
        }}
      >
        <h2>Add to the hub</h2>
        <p className="caption">Save a pending item, deadline, or note to the shared project record.</p>
        <div className="filters" style={{ marginTop: 14 }}>
          {([
            ["pending", "Pending item"],
            ["deadline", "Deadline"],
            ["note", "Note"],
          ] as const).map(([value, label]) => (
            <button key={value} type="button" className={`chip${kind === value ? " active" : ""}`} onClick={() => setKind(value)}>
              {label}
            </button>
          ))}
        </div>
        <div className="edit-grid" style={{ marginTop: 12 }}>
          <label className="stack-field">
            Project
            <select className="field" value={selected?.id ?? ""} onChange={(e) => setProjectId(e.target.value)}>
              {projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
            </select>
          </label>
          <label className="stack-field">
            Whose Court
            <select className="field" value={court} onChange={(e) => setCourt(e.target.value as CourtChoice)}>
              {COURT_CHOICES.map((item) => <option key={item} value={item}>{item}</option>)}
            </select>
          </label>
          <label className="stack-field wide">
            {kind === "note" ? "Note" : "Title"}
            <input className="field" value={title} onChange={(e) => setTitle(e.target.value)} placeholder={kind === "note" ? "Add a note" : "What needs to happen"} />
          </label>
          <label className="stack-field wide">
            Due date (optional)
            <input className="field" value={due} onChange={(e) => setDue(e.target.value)} placeholder="Optional due date" />
          </label>
          <label className="critical-toggle wide">
            <input type="checkbox" checked={critical} onChange={(e) => setCritical(e.target.checked)} />
            Mark as Critical
          </label>
        </div>
        {error ? <p className="caption" style={{ color: "var(--overdue)" }}>{error}</p> : null}
        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn brass" disabled={saving || !title.trim()}>{saving ? "Saving…" : "+ Add"}</button>
        </div>
      </form>
    </div>
  );
}

function NavButton({
  active,
  onClick,
  label,
  count,
  late,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
  count?: string;
  late?: boolean;
}) {
  return (
    <button type="button" className={`nav-btn${active ? " active" : ""}`} onClick={onClick} title={label}>
      <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{label}</span>
      {count ? <span className={`nav-count${late ? " late" : ""}`}>{count}</span> : null}
    </button>
  );
}

function Kpi({ label, value, detail, overdue }: { label: string; value: string | number; detail: string; overdue?: boolean }) {
  return (
    <div className={`kpi${overdue ? " overdue" : ""}`}>
      <div className="label">{label}</div>
      <div className="value">{value}</div>
      <div className="detail">{detail}</div>
    </div>
  );
}

function HomeView({
  hub,
  query,
  setQuery,
  overviewStage,
  setOverviewStage,
  layout,
  setLayout,
  courtCounts,
  navigate,
  quickFilter,
  pendingRow,
}: {
  hub: HubSnapshot;
  query: string;
  setQuery: (value: string) => void;
  overviewStage: StageFilter;
  setOverviewStage: (value: StageFilter) => void;
  layout: "Grid" | "List";
  setLayout: (value: "Grid" | "List") => void;
  courtCounts: Record<CourtChoice, { open: number; overdue: number }>;
  navigate: (view: NavView) => void;
  quickFilter: QuickFilter;
  pendingRow: (item: PendingItem) => React.ReactNode;
}) {
  const openPending = hub.pending.filter((item) => !item.done);
  const attention = sortByUrgency(openPending.filter((item) => item.overdue || item.dueIn7d || item.dueIn30d || item.critical));
  const maxCourt = Math.max(1, ...COURT_CHOICES.map((court) => courtCounts[court].open));
  const q = query.trim().toLowerCase();
  const filtered = hub.projects.filter((project) => {
    if (overviewStage !== "All" && project.stage !== overviewStage) return false;
    if (!q) return true;
    return `${project.name} ${project.location} ${project.nextMilestone} ${project.status}`.toLowerCase().includes(q);
  });

  return (
    <>
      <section className="panel">
        <h1 className="page-title">Home</h1>
        <p className="lede">Live command center across {hub.projects.length} active projects. Reassign a court, check an item off, or open a project to edit the full record.</p>
        <div className="kpis">
          <Kpi label="Active Projects" value={hub.projects.length} detail="Land, MPC, multifamily, and BTR" />
          <Kpi label="Equity Raised" value="$116M" detail="Blue Sky $30M · Local at Easton Park $5M · Local at Hutto $3.4M · Local at Wildhorse $6.2M · Atlas Ranch $16M · Ridge West $55M" />
          <Kpi label="Debt Raised" value="$138M" detail="Closed loans. Excludes $500K JPM subordinate bonds" />
          <Kpi label="Forward Funding" value="$55.15M" detail="Par. Project Funds $29.50M on 11/30" />
          <Kpi label="Overdue" value={openPending.filter((item) => item.overdue).length} detail="Open checklist items" overdue />
          <Kpi label="Due in 7 Days" value={openPending.filter((item) => item.dueIn7d && !item.overdue).length} detail="Open checklist items" />
          <Kpi label="Due in 30 Days" value={openPending.filter((item) => item.dueIn30d && !item.overdue && !item.dueIn7d).length} detail="Open checklist items" />
          <Kpi label="Open Pending" value={openPending.length} detail="Checklist items still open" />
        </div>
      </section>

      <section className="panel">
        <h2>Portfolio Scale</h2>
        <div className="section-kicker">Completed / Delivered Portfolio</div>
        <div className="kpis">
          <Kpi label="Lots & Units Developed" value="14,500+" detail="Delivered track record" />
          <Kpi label="Homes Built" value="8,000+" detail="Single-family homes built" />
          <Kpi label="Units Completed" value="1,678" detail="Multifamily and active-adult, 7 communities" />
          <Kpi label="BTR Homes Sold" value="463" detail="6 communities, 100% sold" />
        </div>
        <div className="section-kicker">Under Development / Active Pipeline</div>
        <div className="kpis" style={{ gridTemplateColumns: "repeat(2, minmax(0, 1fr))" }}>
          <Kpi label="Lots Under Development" value="~13,400" detail="Ridge, Blue Sky and Atlas Ranch" />
          <Kpi label="Units Under Development" value="3,003" detail="Active multifamily, BTR, and high-rise" />
        </div>
      </section>

      {quickFilter === "All" ? (
      <section className="panel">
        <div className="toolbar">
          <div>
            <h2>Critical Deadlines</h2>
            <p className="caption">Overdue items, the next 7 and 30 days, and other critical work. Change Whose Court on the row.</p>
          </div>
          <button type="button" className="btn" onClick={() => navigate("pending")}>Pending Checklist</button>
        </div>
        <div>{attention.length ? attention.map(pendingRow) : <p className="caption">Nothing open needs attention.</p>}</div>
      </section>
      ) : null}

      <section className="panel">
        <h2>Capital Stack Snapshot</h2>
        <p className="caption">Equity raised to date is $116M closed: 2025 $44.6M (Blue Sky Lockhart $30M, Local at Easton Park $5M, Local at Hutto $3.4M, Local at Wildhorse $6.2M) and 2026 $71M (Atlas Ranch $16M, Ridge West $55M). Planned and committed loans are listed separately and are not in Debt Raised.</p>
        <div className="stack">
          {CAPITAL_ROWS.map((row) => (
            <article key={row[0]} className="record">
              <h3>{row[0]}</h3>
              <p>Equity: {row[1]}</p>
              <p>Debt: {row[2]}</p>
              <p>Forward funding: {row[3]}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="panel">
        <h2>Whose Court</h2>
        <p className="caption">Open pending items by court. Counts update when a row is reassigned or checked off.</p>
        <div className="court-grid">
          {COURT_CHOICES.map((court) => (
            <button key={court} type="button" className="court-tile" onClick={() => navigate(`court-${court}`)}>
              <div className="caption" style={{ margin: 0 }}>{court}</div>
              <div className="value" style={{ fontSize: 26, fontWeight: 600, marginTop: 4 }}>{courtCounts[court].open}</div>
              <div className="caption" style={{ color: courtCounts[court].overdue ? "var(--overdue)" : undefined }}>
                {courtCounts[court].overdue ? `${courtCounts[court].overdue} overdue` : "Open items"}
              </div>
            </button>
          ))}
        </div>
        <div className="bars">
          {COURT_CHOICES.map((court, index) => (
            <div key={court} className="bar-row">
              <span className="caption" style={{ margin: 0 }}>{court}</span>
              <div className="bar-track"><div className="bar-fill" style={{ width: `${Math.round((courtCounts[court].open / maxCourt) * 100)}%`, background: BAR_COLORS[index] }} /></div>
              <span>{courtCounts[court].open}</span>
            </div>
          ))}
        </div>
      </section>

      <section className="panel">
        <div className="toolbar">
          <div>
            <h2>Projects ({hub.projects.length})</h2>
            <p className="caption">Open any project for status, checklist, deadlines, and contracts.</p>
          </div>
          <AddProjectForm onCreated={(id) => navigate(`proj-${id}`)} />
        </div>
        <div className="filters" style={{ marginTop: 12 }}>
          <button type="button" className={`chip${layout === "Grid" ? " active" : ""}`} onClick={() => setLayout("Grid")}>Grid</button>
          <button type="button" className={`chip${layout === "List" ? " active" : ""}`} onClick={() => setLayout("List")}>List</button>
          {(["All", "Construction", "Entitlement & Predevelopment", "Underwriting"] as StageFilter[]).map((stage) => (
            <button key={stage} type="button" className={`chip${overviewStage === stage ? " active" : ""}`} onClick={() => setOverviewStage(stage)}>
              {stage === "Entitlement & Predevelopment" ? "Entitlement" : stage}
            </button>
          ))}
          <input className="field" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search projects or milestones" style={{ flex: "1 1 220px" }} />
        </div>
        {layout === "Grid" ? (
          <div className="project-grid">
            {filtered.map((project) => {
              const open = openPending.filter((item) => item.projectId === project.id);
              const late = open.filter((item) => item.overdue).length;
              return (
                <button key={project.id} type="button" className="project-card" onClick={() => navigate(`proj-${project.id}`)}>
                  {project.imageSrc ? (
                    <div className={`media ${project.imageFit}`}>
                      <img src={project.imageSrc} alt={project.imageAlt ?? project.name} />
                    </div>
                  ) : null}
                  <div className="project-body">
                    <div className="toolbar">
                      <div>
                        <div className="project-name">{project.name}</div>
                        <div className="project-loc">{project.location} · {project.scale}</div>
                      </div>
                      <span className="badge">{project.stage === "Entitlement & Predevelopment" ? "Entitlement" : project.stage}</span>
                    </div>
                    <div className="status-copy">{project.status}</div>
                    <div className="project-foot">
                      <span>Next: {project.nextMilestone} ({project.milestoneTarget})</span>
                      <span style={{ color: late ? "var(--overdue)" : "var(--navy)" }}>{late ? `${late} late · ` : ""}{open.length} open</span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="stack">
            {filtered.map((project) => {
              const open = openPending.filter((item) => item.projectId === project.id);
              return (
                <button key={project.id} type="button" className="record" onClick={() => navigate(`proj-${project.id}`)} style={{ textAlign: "left", color: "inherit" }}>
                  <h3>{project.name}</h3>
                  <p>{project.stage} · {project.scale}</p>
                  <p>Next: {project.nextMilestone} ({project.milestoneTarget}) · {open.length} open</p>
                </button>
              );
            })}
          </div>
        )}
      </section>
    </>
  );
}

function PendingView(props: {
  hub: HubSnapshot;
  query: string;
  setQuery: (value: string) => void;
  pendingDir: "All" | "We Owe" | "Owed to Us";
  setPendingDir: (value: "All" | "We Owe" | "Owed to Us") => void;
  pendingCourt: "All" | CourtChoice;
  setPendingCourt: (value: "All" | CourtChoice) => void;
  pendingProject: string;
  setPendingProject: (value: string) => void;
  pendingWindow: "All" | "Overdue" | "Due in 7d";
  setPendingWindow: (value: "All" | "Overdue" | "Due in 7d") => void;
  showDone: boolean;
  setShowDone: (value: boolean | ((prev: boolean) => boolean)) => void;
  editing: string | null;
  setEditing: (value: string | null) => void;
  onPatch: (id: string, body: Record<string, unknown>, message?: string) => Promise<void>;
  onReload: () => Promise<void>;
  flash: (message: string) => void;
  navigate: (view: NavView) => void;
  projectId?: string;
}) {
  const open = props.hub.pending.filter((item) => !item.done);
  const rows = sortByUrgency(props.hub.pending.filter((item) => {
    if (props.projectId && item.projectId !== props.projectId) return false;
    if (!props.showDone && item.done) return false;
    if (props.pendingDir !== "All" && item.direction !== props.pendingDir) return false;
    if (props.pendingCourt !== "All" && item.court !== props.pendingCourt) return false;
    if (!props.projectId && props.pendingProject !== "All" && item.projectId !== props.pendingProject) return false;
    if (props.pendingWindow === "Overdue" && !item.overdue) return false;
    if (props.pendingWindow === "Due in 7d" && !(item.dueIn7d || item.overdue)) return false;
    const q = props.query.trim().toLowerCase();
    if (!q) return true;
    return `${item.title} ${item.projectName} ${item.courtLabel} ${item.notes}`.toLowerCase().includes(q);
  }));

  return (
    <section className="panel">
      <h2>{props.projectId ? "Pending Checklist" : `Pending Checklist (${open.length} open)`}</h2>
      <p className="caption">Check a box to mark an item done, switch Whose Court instantly, or open Edit for title, due date, priority, and notes.</p>
      <div className="filters" style={{ marginTop: 14 }}>
        {(["All", "We Owe", "Owed to Us"] as const).map((dir) => (
          <button key={dir} type="button" className={`chip${props.pendingDir === dir ? " active" : ""}`} onClick={() => props.setPendingDir(dir)}>{dir}</button>
        ))}
        {(["All", "Overdue", "Due in 7d"] as const).map((windowKey) => (
          <button key={windowKey} type="button" className={`chip${props.pendingWindow === windowKey ? " active" : ""}`} onClick={() => props.setPendingWindow(windowKey)}>
            {windowKey === "All" ? "Any timing" : windowKey}
          </button>
        ))}
        <button type="button" className={`chip${props.showDone ? " active" : ""}`} onClick={() => props.setShowDone((value) => !value)}>
          {props.showDone ? "Hide completed" : "Show completed"}
        </button>
      </div>
      <div className="filters" style={{ marginTop: 10 }}>
        <select className="field" value={props.pendingCourt} onChange={(e) => props.setPendingCourt(e.target.value as "All" | CourtChoice)}>
          <option value="All">All courts</option>
          {COURT_CHOICES.map((court) => <option key={court} value={court}>{court}</option>)}
        </select>
        {!props.projectId ? (
          <select className="field" value={props.pendingProject} onChange={(e) => props.setPendingProject(e.target.value)}>
            <option value="All">All projects</option>
            {props.hub.projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
          </select>
        ) : null}
        <input className="field" value={props.query} onChange={(e) => props.setQuery(e.target.value)} placeholder="Search pending items" style={{ flex: "1 1 180px" }} />
      </div>
      <AddPendingForm projects={props.hub.projects} projectId={props.projectId} onAdded={async () => { props.flash("Item added"); await props.onReload(); }} />
      <div>
        {rows.length ? rows.map((item) => (
          <PendingRow
            key={item.id}
            item={item}
            projects={props.hub.projects}
            showProject={!props.projectId}
            editing={props.editing === item.id}
            setEditing={props.setEditing}
            onPatch={props.onPatch}
            onOpenProject={(id) => props.navigate(`proj-${id}`)}
            onArchive={async () => {
              await api(`/api/pending/${encodeURIComponent(item.id)}`, { method: "DELETE" });
              props.flash("Item archived");
              await props.onReload();
            }}
          />
        )) : <p className="caption">No pending items match these filters.</p>}
      </div>
    </section>
  );
}

function PendingRow({
  item,
  projects,
  showProject,
  editing,
  setEditing,
  onPatch,
  onOpenProject,
  onArchive,
}: {
  item: PendingItem;
  projects: ProjectRecord[];
  showProject: boolean;
  editing: boolean;
  setEditing: (value: string | null) => void;
  onPatch: (id: string, body: Record<string, unknown>, message?: string) => Promise<void>;
  onOpenProject: (id: string) => void;
  onArchive: () => Promise<void>;
}) {
  const [draft, setDraft] = useState(item);
  useEffect(() => { if (!editing) setDraft(item); }, [item, editing]);

  return (
    <div className={`item${item.done ? " done" : ""}${isCritical(item) && !item.done ? " critical" : ""}`}>
      <button type="button" className={`check${item.done ? " on" : ""}`} aria-label={item.done ? "Mark not done" : "Mark done"} onClick={() => void onPatch(item.id, { done: !item.done }, item.done ? "Marked open" : "Checked off")}>
        {item.done ? "✓" : ""}
      </button>
      <div>
        <div className="item-title">{item.title}</div>
        <div className="meta">
          {showProject ? <button type="button" className="linkish" onClick={() => onOpenProject(item.projectId)}>{item.projectName}</button> : null}
          <span>{item.direction}</span>
          <span>Due {item.due || "No date"}</span>
          {item.courtLabel ? <span>Listed with {item.courtLabel}</span> : null}
          {isCritical(item) && !item.done ? <span className="badge critical">CRITICAL</span> : null}
          {item.done ? <span className="badge ok">Done</span> : item.overdue ? <span className="badge overdue">Overdue</span> : item.dueIn7d ? <span className="badge soon">Due in 7d</span> : null}
        </div>
        {item.notes ? <p className="caption">{item.notes}</p> : null}
        <div className="stamp">{formatStamp(item.updatedBy, item.updatedAt)}</div>
        <div className="filters" style={{ marginTop: 8 }}>
          <button
            type="button"
            className={`btn critical-btn${isCritical(item) ? " on" : ""}`}
            aria-pressed={isCritical(item)}
            onClick={() => void onPatch(item.id, { critical: !isCritical(item), priority: isCritical(item) ? "Normal" : "Critical" }, isCritical(item) ? "Critical cleared" : "Marked critical")}
          >
            {isCritical(item) ? "Critical" : "Mark Critical"}
          </button>
          <button type="button" className="btn" onClick={() => setEditing(editing ? null : item.id)}>{editing ? "Close" : "Edit"}</button>
          <button type="button" className="btn" onClick={() => { if (window.confirm("Archive this item?")) void onArchive(); }}>Archive</button>
        </div>
        {editing ? (
          <div className="edit-grid">
            <input className="field wide" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
            <select className="field" value={draft.projectId} onChange={(e) => setDraft({ ...draft, projectId: e.target.value })}>
              {projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
            </select>
            <input className="field" value={draft.due} onChange={(e) => setDraft({ ...draft, due: e.target.value })} placeholder="Due date" />
            <select className="field" value={draft.direction} onChange={(e) => setDraft({ ...draft, direction: e.target.value as PendingItem["direction"] })}>
              <option>We Owe</option>
              <option>Owed to Us</option>
            </select>
            <select className="field" value={draft.priority} onChange={(e) => setDraft({ ...draft, priority: e.target.value })}>
              <option>Normal</option>
              <option>Critical</option>
            </select>
            <textarea className="field wide" value={draft.notes} onChange={(e) => setDraft({ ...draft, notes: e.target.value })} placeholder="Notes" rows={3} />
            <button
              type="button"
              className="btn brass"
              onClick={() => {
                void onPatch(item.id, {
                  title: draft.title,
                  projectId: draft.projectId,
                  due: draft.due,
                  direction: draft.direction,
                  priority: draft.priority,
                  notes: draft.notes,
                }, "Item saved").then(() => setEditing(null));
              }}
            >
              Save item
            </button>
          </div>
        ) : null}
      </div>
      <select className="field court-select" aria-label="Whose court" value={item.court} onChange={(e) => void onPatch(item.id, { court: e.target.value }, "Court updated")}>
        {COURT_CHOICES.map((court) => <option key={court} value={court}>{court}</option>)}
      </select>
    </div>
  );
}

function AddPendingForm({ projects, projectId, onAdded }: { projects: ProjectRecord[]; projectId?: string; onAdded: () => Promise<void> }) {
  const [title, setTitle] = useState("");
  const [project, setProject] = useState(projectId ?? projects[0]?.id ?? "");
  const [court, setCourt] = useState<CourtChoice>("Michael");
  const [due, setDue] = useState("");
  const [direction, setDirection] = useState<"We Owe" | "Owed to Us">("We Owe");
  const [priority, setPriority] = useState("Normal");

  return (
    <form
      className="composer"
      onSubmit={(event) => {
        event.preventDefault();
        if (!title.trim()) return;
        void api("/api/pending", {
          method: "POST",
          body: JSON.stringify({ title, projectId: projectId ?? project, court, due, direction, priority }),
        }).then(async () => {
          setTitle("");
          setDue("");
          await onAdded();
        });
      }}
    >
      <input className="field wide" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Add a pending item" />
      <select className="field" value={projectId ?? project} disabled={Boolean(projectId)} onChange={(e) => setProject(e.target.value)}>
        {projects.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select>
      <select className="field" value={court} onChange={(e) => setCourt(e.target.value as CourtChoice)}>
        {COURT_CHOICES.map((item) => <option key={item} value={item}>{item}</option>)}
      </select>
      <select className="field" value={direction} onChange={(e) => setDirection(e.target.value as "We Owe" | "Owed to Us")}>
        <option>We Owe</option>
        <option>Owed to Us</option>
      </select>
      <select className="field" value={priority} onChange={(e) => setPriority(e.target.value)}>
        <option>Normal</option>
        <option>Critical</option>
      </select>
      <input className="field" value={due} onChange={(e) => setDue(e.target.value)} placeholder="Due date" />
      <button type="submit" className="btn brass">+ Add item</button>
    </form>
  );
}

function CourtView({
  court,
  hub,
  query,
  setQuery,
  showDone,
  setShowDone,
  editing,
  setEditing,
  onPatch,
  onReload,
  flash,
  navigate,
  count,
}: {
  court: CourtChoice;
  hub: HubSnapshot;
  query: string;
  setQuery: (value: string) => void;
  showDone: boolean;
  setShowDone: (value: boolean | ((prev: boolean) => boolean)) => void;
  editing: string | null;
  setEditing: (value: string | null) => void;
  onPatch: (id: string, body: Record<string, unknown>, message?: string) => Promise<void>;
  onReload: () => Promise<void>;
  flash: (message: string) => void;
  navigate: (view: NavView) => void;
  count: { open: number; overdue: number };
}) {
  const rows = sortByUrgency(hub.pending.filter((item) => {
    if (item.court !== court) return false;
    if (!showDone && item.done) return false;
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return `${item.projectName} ${item.title}`.toLowerCase().includes(q);
  }));
  return (
    <>
      <button type="button" className="btn" onClick={() => navigate("overview")}>← Back to Home</button>
      <section className="panel">
        <h2>{courtLabel(court)}</h2>
        <p className="caption">{count.open} open · {count.overdue} overdue. Reassign with the dropdown, or check an item off.</p>
        <div className="filters" style={{ marginTop: 12 }}>
          <button type="button" className={`chip${showDone ? " active" : ""}`} onClick={() => setShowDone((value) => !value)}>{showDone ? "Hide completed" : "Show completed"}</button>
          <input className="field" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search project or task" style={{ flex: "1 1 180px" }} />
        </div>
        {rows.map((item) => (
          <PendingRow
            key={item.id}
            item={item}
            projects={hub.projects}
            showProject
            editing={editing === item.id}
            setEditing={setEditing}
            onPatch={onPatch}
            onOpenProject={(id) => navigate(`proj-${id}`)}
            onArchive={async () => {
              await api(`/api/pending/${encodeURIComponent(item.id)}`, { method: "DELETE" });
              flash("Item archived");
              await onReload();
            }}
          />
        ))}
      </section>
    </>
  );
}

function DeadlinesView({
  hub, query, setQuery, dlWindow, setDlWindow, editing, setEditing, onReload, flash, navigate, projectId,
}: {
  hub: HubSnapshot;
  query: string;
  setQuery: (value: string) => void;
  dlWindow: string;
  setDlWindow: (value: string) => void;
  editing: string | null;
  setEditing: (value: string | null) => void;
  onReload: () => Promise<void>;
  flash: (message: string) => void;
  navigate: (view: NavView) => void;
  projectId?: string;
}) {
  const rows = hub.deadlines.filter((item) => {
    if (projectId && item.projectId !== projectId) return false;
    if (dlWindow === "Overdue & Critical" && !(item.window === "overdue" || item.critical)) return false;
    if (dlWindow === "Due in 7 Days" && item.window !== "overdue" && item.window !== "7d") return false;
    if (dlWindow === "Next 30 Days" && item.window === "90d") return false;
    if (dlWindow === "Next 90 Days" && item.window !== "90d") return false;
    if (dlWindow === "We Owe" && item.direction !== "We Owe") return false;
    if (dlWindow === "Owed to Us" && item.direction !== "Owed to Us") return false;
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return `${item.projectName} ${item.title} ${item.court} ${item.note}`.toLowerCase().includes(q);
  });

  return (
    <section className="panel">
      <h2>Deadlines & Tasks ({rows.length})</h2>
      <p className="caption">Add, edit, mark done, or archive a milestone. Times shown in Central Time after each save.</p>
      <div className="filters" style={{ margin: "14px 0 10px" }}>
        {["All", "Overdue & Critical", "Due in 7 Days", "Next 30 Days", "Next 90 Days", "We Owe", "Owed to Us"].map((windowKey) => (
          <button key={windowKey} type="button" className={`chip${dlWindow === windowKey ? " active" : ""}`} onClick={() => setDlWindow(windowKey)}>{windowKey}</button>
        ))}
        <input className="field" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search deadlines" style={{ flex: "1 1 200px" }} />
      </div>
      <AddDeadlineForm projects={hub.projects} projectId={projectId} onAdded={async () => { flash("Deadline added"); await onReload(); }} />
      <div className="stack">
        {rows.map((item) => (
          <DeadlineCard
            key={item.id}
            item={item}
            projects={hub.projects}
            editing={editing === `dl-${item.id}`}
            setEditing={setEditing}
            onReload={onReload}
            flash={flash}
            navigate={navigate}
          />
        ))}
      </div>
    </section>
  );
}

function DeadlineCard({
  item, projects, editing, setEditing, onReload, flash, navigate,
}: {
  item: DeadlineItem;
  projects: ProjectRecord[];
  editing: boolean;
  setEditing: (value: string | null) => void;
  onReload: () => Promise<void>;
  flash: (message: string) => void;
  navigate: (view: NavView) => void;
}) {
  const [draft, setDraft] = useState(item);
  useEffect(() => { if (!editing) setDraft(item); }, [item, editing]);
  return (
    <article className="record">
      <div className="toolbar">
        <div>
          <h3>{item.title}</h3>
          <p>
            {item.projectId ? <button type="button" className="linkish" onClick={() => navigate(`proj-${item.projectId}`)}>{item.projectName}</button> : item.projectName}
            {" · "}{item.date} · {item.court} · {item.direction}
          </p>
        </div>
        <span className={`badge ${item.window === "overdue" ? "overdue" : item.critical || item.window === "7d" ? "soon" : ""}`}>
          {item.done ? "Done" : item.statusLabel ?? (item.window === "overdue" ? "Overdue" : item.window === "7d" ? "Due in 7d" : "Scheduled")}
        </span>
      </div>
      <p>{item.note}</p>
      <div className="stamp">{formatStamp(item.updatedBy, item.updatedAt)}</div>
      <div className="filters" style={{ marginTop: 8 }}>
        <button type="button" className="btn" onClick={() => void api(`/api/deadlines/${item.id}`, { method: "PATCH", body: JSON.stringify({ done: !item.done }) }).then(async () => { flash(item.done ? "Marked open" : "Marked done"); await onReload(); })}>
          {item.done ? "Undo done" : "Mark done"}
        </button>
        <button type="button" className="btn" onClick={() => setEditing(editing ? null : `dl-${item.id}`)}>{editing ? "Close" : "Edit"}</button>
        <button type="button" className="btn" onClick={() => void api(`/api/deadlines/${item.id}`, { method: "DELETE" }).then(async () => { flash("Deadline archived"); await onReload(); })}>Archive</button>
      </div>
      {editing ? (
        <div className="edit-grid">
          <input className="field wide" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
          <input className="field" value={draft.date} onChange={(e) => setDraft({ ...draft, date: e.target.value })} />
          <input className="field" value={draft.court} onChange={(e) => setDraft({ ...draft, court: e.target.value })} />
          <select className="field" value={draft.projectId ?? ""} onChange={(e) => {
            const project = projects.find((entry) => entry.id === e.target.value);
            setDraft({ ...draft, projectId: project?.id ?? null, projectName: project?.name ?? draft.projectName, stage: project?.stage ?? draft.stage });
          }}>
            {projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
          </select>
          <textarea className="field wide" rows={3} value={draft.note} onChange={(e) => setDraft({ ...draft, note: e.target.value })} />
          <button type="button" className="btn brass" onClick={() => void api(`/api/deadlines/${item.id}`, { method: "PATCH", body: JSON.stringify(draft) }).then(async () => { flash("Deadline saved"); setEditing(null); await onReload(); })}>Save deadline</button>
        </div>
      ) : null}
    </article>
  );
}

function AddDeadlineForm({ projects, projectId, onAdded }: { projects: ProjectRecord[]; projectId?: string; onAdded: () => Promise<void> }) {
  const [title, setTitle] = useState("");
  const [project, setProject] = useState(projectId ?? projects[0]?.id ?? "");
  const [date, setDate] = useState("");
  const [court, setCourt] = useState("Michael");
  return (
    <form className="composer" onSubmit={(event) => {
      event.preventDefault();
      const selected = projects.find((item) => item.id === (projectId ?? project));
      if (!title.trim() || !selected) return;
      void api("/api/deadlines", { method: "POST", body: JSON.stringify({ title, projectId: selected.id, projectName: selected.name, date, court, stage: selected.stage, window: "30d" }) }).then(async () => {
        setTitle("");
        setDate("");
        await onAdded();
      });
    }}>
      <input className="field wide" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Add a deadline or milestone" />
      <select className="field" value={projectId ?? project} disabled={Boolean(projectId)} onChange={(e) => setProject(e.target.value)}>
        {projects.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select>
      <input className="field" value={date} onChange={(e) => setDate(e.target.value)} placeholder="Date" />
      <input className="field" value={court} onChange={(e) => setCourt(e.target.value)} placeholder="Whose court" />
      <button type="submit" className="btn brass">+ Add deadline</button>
    </form>
  );
}

function ContractsView({
  hub, query, setQuery, contractCat, setContractCat, editing, setEditing, onReload, flash, navigate, projectId,
}: {
  hub: HubSnapshot;
  query: string;
  setQuery: (value: string) => void;
  contractCat: "All" | ContractCategory;
  setContractCat: (value: "All" | ContractCategory) => void;
  editing: string | null;
  setEditing: (value: string | null) => void;
  onReload: () => Promise<void>;
  flash: (message: string) => void;
  navigate: (view: NavView) => void;
  projectId?: string;
}) {
  const rows = hub.contracts.filter((item) => {
    if (projectId && item.projectId !== projectId) return false;
    if (contractCat !== "All" && item.category !== contractCat) return false;
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return `${item.projectName} ${item.name} ${item.counterparty} ${item.terms}`.toLowerCase().includes(q);
  });
  return (
    <>
      <section className="panel">
        <h2>Master Contracts Register ({rows.length})</h2>
        <p className="caption">Active PSAs, builder contracts, SH 130 agreements, utility and MUD contracts, leases, and construction commitments.</p>
        <div className="filters" style={{ margin: "14px 0" }}>
          {(["All", "PSA & Builder", "SH 130 & Infra", "MUD & Utility", "Land & Leases", "Construction & Design"] as const).map((cat) => (
            <button key={cat} type="button" className={`chip${contractCat === cat ? " active" : ""}`} onClick={() => setContractCat(cat)}>{cat}</button>
          ))}
          <input className="field" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search contracts or counterparties" style={{ flex: "1 1 200px" }} />
        </div>
        <AddContractForm projects={hub.projects} projectId={projectId} onAdded={async () => { flash("Contract added"); await onReload(); }} />
        <div className="stack">
          {rows.map((item) => (
            <ContractCard key={item.id} item={item} projects={hub.projects} editing={editing === `ct-${item.id}`} setEditing={setEditing} onReload={onReload} flash={flash} navigate={navigate} />
          ))}
        </div>
      </section>
      {!projectId ? (
        <>
          <section className="panel">
            <h2>Debt & Forward Funding</h2>
            <p className="caption">Closed loans, NFA Series 2026 Special Revenue CABs, and planned facilities.</p>
            <div className="stack">
              {hub.debt.map((facility) => (
                <article key={facility.id} className="record">
                  <h3>{facility.project} · {facility.facility}</h3>
                  <p>{facility.closedDate} · {facility.amount} · {facility.fundedOrBalance} · {facility.status}</p>
                  <p>{facility.pendingAndCovenants}</p>
                </article>
              ))}
            </div>
          </section>
          <section className="panel">
            <h2>MUD Governance & Bond Status</h2>
            <p className="caption">Tracked for portfolio visibility. CFO owns all MUD matters going forward.</p>
            <div className="stack">
              {hub.mud.map((mud) => (
                <article key={mud.id} className="record">
                  <h3>{mud.mud}</h3>
                  <p>{mud.project} · {mud.team}</p>
                  <p>{mud.latest}</p>
                  <p>Next: {mud.next}</p>
                  <p>{mud.funding}</p>
                </article>
              ))}
            </div>
          </section>
        </>
      ) : null}
    </>
  );
}

function ContractCard({
  item, projects, editing, setEditing, onReload, flash, navigate,
}: {
  item: ContractRecord;
  projects: ProjectRecord[];
  editing: boolean;
  setEditing: (value: string | null) => void;
  onReload: () => Promise<void>;
  flash: (message: string) => void;
  navigate: (view: NavView) => void;
}) {
  const [draft, setDraft] = useState(item);
  useEffect(() => { if (!editing) setDraft(item); }, [item, editing]);
  return (
    <article className="record">
      <div className="toolbar">
        <div>
          <h3>{item.name}</h3>
          <p><button type="button" className="linkish" onClick={() => navigate(`proj-${item.projectId}`)}>{item.projectName}</button> · {item.counterparty} · {item.category}</p>
        </div>
        <span className="badge">{item.status}</span>
      </div>
      <p>{item.terms}</p>
      <p>Deadline: {item.deadline}</p>
      <div className="stamp">{formatStamp(item.updatedBy, item.updatedAt)}</div>
      <div className="filters" style={{ marginTop: 8 }}>
        <button type="button" className="btn" onClick={() => setEditing(editing ? null : `ct-${item.id}`)}>{editing ? "Close" : "Edit"}</button>
        <button type="button" className="btn" onClick={() => void api(`/api/contracts/${item.id}`, { method: "DELETE" }).then(async () => { flash("Contract archived"); await onReload(); })}>Archive</button>
      </div>
      {editing ? (
        <div className="edit-grid">
          <input className="field wide" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
          <select className="field" value={draft.projectId} onChange={(e) => setDraft({ ...draft, projectId: e.target.value })}>
            {projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
          </select>
          <input className="field" value={draft.counterparty} onChange={(e) => setDraft({ ...draft, counterparty: e.target.value })} />
          <input className="field" value={draft.deadline} onChange={(e) => setDraft({ ...draft, deadline: e.target.value })} />
          <input className="field" value={draft.status} onChange={(e) => setDraft({ ...draft, status: e.target.value })} />
          <textarea className="field wide" rows={3} value={draft.terms} onChange={(e) => setDraft({ ...draft, terms: e.target.value })} />
          <button type="button" className="btn brass" onClick={() => void api(`/api/contracts/${item.id}`, { method: "PATCH", body: JSON.stringify(draft) }).then(async () => { flash("Contract saved"); setEditing(null); await onReload(); })}>Save contract</button>
        </div>
      ) : null}
    </article>
  );
}

function AddContractForm({ projects, projectId, onAdded }: { projects: ProjectRecord[]; projectId?: string; onAdded: () => Promise<void> }) {
  const [name, setName] = useState("");
  const [project, setProject] = useState(projectId ?? projects[0]?.id ?? "");
  const [counterparty, setCounterparty] = useState("");
  const [category, setCategory] = useState<ContractCategory>("Construction & Design");
  return (
    <form className="composer" onSubmit={(event) => {
      event.preventDefault();
      if (!name.trim()) return;
      void api("/api/contracts", { method: "POST", body: JSON.stringify({ name, projectId: projectId ?? project, counterparty, category, status: "Active" }) }).then(async () => {
        setName("");
        setCounterparty("");
        await onAdded();
      });
    }}>
      <input className="field wide" value={name} onChange={(e) => setName(e.target.value)} placeholder="Add a contract" />
      <select className="field" value={projectId ?? project} disabled={Boolean(projectId)} onChange={(e) => setProject(e.target.value)}>
        {projects.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select>
      <input className="field" value={counterparty} onChange={(e) => setCounterparty(e.target.value)} placeholder="Counterparty" />
      <select className="field" value={category} onChange={(e) => setCategory(e.target.value as ContractCategory)}>
        {(["PSA & Builder", "SH 130 & Infra", "MUD & Utility", "Land & Leases", "Construction & Design"] as ContractCategory[]).map((item) => <option key={item}>{item}</option>)}
      </select>
      <button type="submit" className="btn brass">+ Add contract</button>
    </form>
  );
}

function ProjectView({
  project, hub, editing, setEditing, onPatch, onReload, flash, navigate, readOnly,
}: {
  project?: ProjectRecord;
  hub: HubSnapshot;
  readOnly: boolean;
  editing: string | null;
  setEditing: (value: string | null) => void;
  onPatch: (id: string, body: Record<string, unknown>, message?: string) => Promise<void>;
  onReload: () => Promise<void>;
  flash: (message: string) => void;
  navigate: (view: NavView) => void;
}) {
  const [draft, setDraft] = useState(project);
  const [showDone, setShowDone] = useState(false);
  const [query, setQuery] = useState("");
  const editingProject = editing === `proj-${project?.id ?? ""}`;
  useEffect(() => {
    if (!editingProject) setDraft(project);
  }, [project, editingProject]);
  if (!project || !draft) return <section className="panel"><p className="lede">That project is no longer on the active list.</p></section>;
  const items = hub.pending.filter((item) => item.projectId === project.id);
  const open = items.filter((item) => !item.done);

  return (
    <>
      <div className="toolbar">
        <button type="button" className="btn" onClick={() => navigate("overview")}>← Back to Home</button>
        <div className="filters">
          <span className="badge">{project.stage}</span>
          {open.some((item) => item.overdue) ? <span className="badge overdue">{open.filter((item) => item.overdue).length} overdue</span> : null}
        </div>
      </div>
      <div className="project-hero-head">
        <h1 className="page-title">{project.name}</h1>
        <p className="lede">{project.location} · {project.scale} · Updated {project.lastUpdated}</p>
      </div>
      <ProjectGallery project={project} />
      {!readOnly ? <button type="button" className="btn" onClick={() => { if (window.confirm(`Archive ${project.name}?`)) void api("/api/workspace", { method: "POST", body: JSON.stringify({ kind: "archive-project", id: project.id, title: project.name }) }).then(async () => { flash("Project archived"); navigate("archive"); await onReload(); }); }}>Archive Project</button> : null}
      <MilestonesView hub={hub} projectId={project.id} readOnly={readOnly} onReload={onReload} flash={flash} />
      <DrawsView hub={hub} projectId={project.id} readOnly={readOnly} onReload={onReload} flash={flash} />
      <ContactsView hub={hub} projectId={project.id} />
      <EntitlementsView hub={hub} projectId={project.id} />
      <ActivityView hub={hub} projectId={project.id} />
      <section className="panel">
        <div className="metrics">
          <div className="metric"><div className="k">Stage</div><div className="v">{project.stage}</div></div>
          <div className="metric"><div className="k">Scale</div><div className="v">{project.scale}</div></div>
          <div className="metric"><div className="k">Next Milestone</div><div className="v">{project.nextMilestone} ({project.milestoneTarget})</div></div>
          <div className="metric"><div className="k">Budget Spent</div><div className="v">{project.budgetSpent}</div></div>
          <div className="metric"><div className="k">Open Pending</div><div className="v">{open.length} open · {items.filter((item) => item.done).length} done</div></div>
          <div className="metric"><div className="k">Last Updated</div><div className="v">{formatStamp(project.updatedBy, project.updatedAt)}</div></div>
        </div>
      </section>
      <section className="panel">
        <div className="toolbar">
          <h2>Current Status</h2>
          <button type="button" className="btn" onClick={() => setEditing(editingProject ? null : `proj-${project.id}`)}>{editingProject ? "Close" : "Edit project"}</button>
        </div>
        <p className="lede" style={{ color: "var(--body)" }}>{project.status}</p>
        {project.notes ? <p className="caption">{project.notes}</p> : null}
        {project.contacts ? <p className="caption">Contacts: {project.contacts}</p> : <p className="caption">No contacts on file yet.</p>}
        {safeHttpsUrl(project.dataRoom) ? <p><a href={safeHttpsUrl(project.dataRoom) ?? undefined} target="_blank" rel="noreferrer">{project.name} — Dropbox Data Room</a></p> : <p className="caption">No Dropbox data room on file.</p>}
        {editingProject ? (
          <div className="edit-grid">
            <label className="stack-field">Project name<input className="field" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></label>
            <label className="stack-field">Stage
              <select className="field" value={draft.stage} onChange={(e) => setDraft({ ...draft, stage: e.target.value as Stage })}>
                {STAGE_ORDER.map((stage) => <option key={stage}>{stage}</option>)}
              </select>
            </label>
            <label className="stack-field">Location<input className="field" value={draft.location} onChange={(e) => setDraft({ ...draft, location: e.target.value })} /></label>
            <label className="stack-field">Scale<input className="field" value={draft.scale} onChange={(e) => setDraft({ ...draft, scale: e.target.value })} /></label>
            <label className="stack-field">Next milestone<input className="field" value={draft.nextMilestone} onChange={(e) => setDraft({ ...draft, nextMilestone: e.target.value })} /></label>
            <label className="stack-field">Milestone target<input className="field" value={draft.milestoneTarget} onChange={(e) => setDraft({ ...draft, milestoneTarget: e.target.value })} /></label>
            <label className="stack-field wide">Budget spent<input className="field" value={draft.budgetSpent} onChange={(e) => setDraft({ ...draft, budgetSpent: e.target.value })} /></label>
            <label className="stack-field wide">Status<textarea className="field" rows={5} value={draft.status} onChange={(e) => setDraft({ ...draft, status: e.target.value })} /></label>
            <label className="stack-field wide">Contacts<textarea className="field" rows={3} value={draft.contacts} onChange={(e) => setDraft({ ...draft, contacts: e.target.value })} placeholder="Names, roles, and how to reach them" /></label>
            <label className="stack-field wide">Key metrics and notes<textarea className="field" rows={3} value={draft.notes} onChange={(e) => setDraft({ ...draft, notes: e.target.value })} /></label>
            <label className="stack-field wide">Needs confirmation<textarea className="field" rows={3} value={draft.needsConfirmation.join("\n")} onChange={(e) => setDraft({ ...draft, needsConfirmation: e.target.value.split("\n") })} placeholder="One item per line" /></label>
            <button type="button" className="btn brass" onClick={() => void api(`/api/projects/${project.id}`, { method: "PATCH", body: JSON.stringify(draft) }).then(async () => { flash("Project saved"); setEditing(null); await onReload(); })}>Save project</button>
          </div>
        ) : null}
      </section>
      {project.needsConfirmation.length ? (
        <section className="panel">
          <h2>Needs Confirmation</h2>
          <ul>{project.needsConfirmation.map((note) => <li key={note} style={{ marginBottom: 6 }}>{note}</li>)}</ul>
        </section>
      ) : null}
      <PendingView
        hub={hub}
        query={query}
        setQuery={setQuery}
        pendingDir="All"
        setPendingDir={() => undefined}
        pendingCourt="All"
        setPendingCourt={() => undefined}
        pendingProject={project.id}
        setPendingProject={() => undefined}
        pendingWindow="All"
        setPendingWindow={() => undefined}
        showDone={showDone}
        setShowDone={setShowDone}
        editing={editing}
        setEditing={setEditing}
        onPatch={onPatch}
        onReload={onReload}
        flash={flash}
        navigate={navigate}
        projectId={project.id}
      />
      <DeadlinesView hub={hub} query="" setQuery={() => undefined} dlWindow="All" setDlWindow={() => undefined} editing={editing} setEditing={setEditing} onReload={onReload} flash={flash} navigate={navigate} projectId={project.id} />
      <ContractsView hub={hub} query="" setQuery={() => undefined} contractCat="All" setContractCat={() => undefined} editing={editing} setEditing={setEditing} onReload={onReload} flash={flash} navigate={navigate} projectId={project.id} />
    </>
  );
}

type GalleryImage = { src: string; alt: string; caption: string };

function projectGallery(project: ProjectRecord): GalleryImage[] {
  if (project.id === "ridge-west" || project.id === "ridge-east") {
    const masterCaption = project.id === "ridge-west" ? "Ridge West — Community Concept Plan" : "Ridge East — Master Plan";
    const masterSrc = project.imageSrc ?? (project.id === "ridge-west" ? "/images/proj-ridge-west.jpg" : "/images/proj-ridge-east.jpg");
    return [
      {
        src: "/images/proj-ridge-central.jpg",
        alt: "The Ridge overall community concept plan",
        caption: "The Ridge — Overall Concept Plan",
      },
      {
        src: masterSrc,
        alt: project.imageAlt ?? masterCaption,
        caption: masterCaption,
      },
    ];
  }
  if (!project.imageSrc) return [];
  const caption = project.id === "ridge-central" ? "The Ridge — Overall Concept Plan" : project.name;
  return [{ src: project.imageSrc, alt: project.imageAlt ?? caption, caption }];
}

function ProjectGallery({ project }: { project: ProjectRecord }) {
  const images = projectGallery(project);
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const dual = images.length > 1;

  useEffect(() => {
    setOpenIndex(null);
  }, [project.id]);

  useEffect(() => {
    if (openIndex === null) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpenIndex(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [openIndex]);

  if (!images.length) return null;

  return (
    <>
      <div className={dual ? "plan-grid" : "plan-single"}>
        {images.map((image, index) => (
          <figure key={image.src} className="plan-card">
            <button
              type="button"
              className="plan-open"
              onClick={() => setOpenIndex(index)}
              aria-label={`Open ${image.caption} full screen`}
            >
              <img src={image.src} alt={image.alt} />
            </button>
          </figure>
        ))}
      </div>
      {openIndex !== null ? (
        <div className="lightbox" role="dialog" aria-modal="true" aria-label={images[openIndex].caption} onClick={() => setOpenIndex(null)}>
          <button type="button" className="lightbox-close" onClick={() => setOpenIndex(null)} aria-label="Close full screen plan">
            ×
          </button>
          <img
            src={images[openIndex].src}
            alt={images[openIndex].alt}
            onClick={(event) => event.stopPropagation()}
          />
          <p>{images[openIndex].caption}</p>
        </div>
      ) : null}
    </>
  );
}

function AddProjectForm({ onCreated }: { onCreated: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [stage, setStage] = useState<Stage>("Underwriting");
  if (!open) return <button type="button" className="btn brass" onClick={() => setOpen(true)}>+ Add project</button>;
  return (
    <form className="composer" onSubmit={(event) => {
      event.preventDefault();
      if (!name.trim()) return;
      void api("/api/projects", { method: "POST", body: JSON.stringify({ name, stage }) }).then((result: { id: string }) => {
        setName("");
        setOpen(false);
        onCreated(result.id);
      });
    }}>
      <input className="field" value={name} onChange={(e) => setName(e.target.value)} placeholder="New project name" />
      <select className="field" value={stage} onChange={(e) => setStage(e.target.value as Stage)}>
        {STAGE_ORDER.map((item) => <option key={item}>{item}</option>)}
      </select>
      <button type="submit" className="btn brass">Save project</button>
    </form>
  );
}

function optimisticPending(body: Record<string, unknown>): Partial<PendingItem> {
  const next: Partial<PendingItem> = {};
  if (typeof body.done === "boolean") next.done = body.done;
  if (typeof body.court === "string") next.court = body.court as CourtChoice;
  if (typeof body.title === "string") next.title = body.title;
  if (typeof body.due === "string") next.due = body.due;
  if (typeof body.notes === "string") next.notes = body.notes;
  if (typeof body.priority === "string") next.priority = body.priority;
  if (typeof body.critical === "boolean") {
    next.critical = body.critical;
    next.priority = body.critical ? "Critical" : "Normal";
  }
  if (typeof body.projectId === "string") next.projectId = body.projectId;
  if (body.direction === "We Owe" || body.direction === "Owed to Us") next.direction = body.direction;
  return next;
}

function mergeWhileEditing(prev: HubSnapshot, next: HubSnapshot, editing: string): HubSnapshot {
  if (editing.startsWith("proj-")) {
    const id = editing.slice(5);
    return {
      ...next,
      projects: next.projects.map((project) => (project.id === id ? prev.projects.find((row) => row.id === id) ?? project : project)),
    };
  }
  if (editing.startsWith("dl-")) {
    const id = editing.slice(3);
    return {
      ...next,
      deadlines: next.deadlines.map((item) => (item.id === id ? prev.deadlines.find((row) => row.id === id) ?? item : item)),
    };
  }
  if (editing.startsWith("ct-")) {
    const id = editing.slice(3);
    return {
      ...next,
      contracts: next.contracts.map((item) => (item.id === id ? prev.contracts.find((row) => row.id === id) ?? item : item)),
    };
  }
  return {
    ...next,
    pending: next.pending.map((item) => (item.id === editing ? prev.pending.find((row) => row.id === editing) ?? item : item)),
  };
}
