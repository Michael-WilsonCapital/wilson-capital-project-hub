import * as XLSX from "xlsx";
import { ensureSeeded, readSnapshot } from "@/lib/hub";
import { ensureWorkspace } from "@/lib/workspace";
import { requireHubViewer } from "@/lib/viewer";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const viewer = await requireHubViewer(request);
  if (!viewer.ok) return viewer.response;
  await ensureSeeded(viewer.scope);
  await ensureWorkspace(viewer.scope);
  const hub = await readSnapshot(viewer.scope, viewer.viewer);
  const book = XLSX.utils.book_new();
  const add = (name: string, rows: Record<string, unknown>[]) => {
    XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet(rows), name);
  };
  add("Projects", hub.projects.map((project) => ({
    Name: project.name,
    Stage: project.stage,
    Location: project.location,
    Scale: project.scale,
    Next: project.nextMilestone,
    Target: project.milestoneTarget,
    Budget: project.budgetSpent,
  })));
  add("Unified Tasks", hub.tasks.map((task) => ({
    Project: task.projectName,
    Title: task.title,
    Status: task.status,
    Court: task.court,
    Due: task.dueDate ?? "",
    Label: task.dueLabel,
    Critical: task.critical ? "Yes" : "No",
    External: task.externalParty,
  })));
  add("Milestones", hub.milestones.map((item) => ({
    Project: item.projectName,
    Kind: item.kind,
    Title: item.title,
    Date: item.dueDate ?? "",
    Label: item.dueLabel,
  })));
  add("Draws & Budget", [
    ...hub.draws.map((item) => ({ Project: item.projectName, Type: item.kind, Label: item.label, Amount: item.amount, Status: item.status, Vendor: item.vendor })),
    ...hub.budgets.map((item) => ({ Project: item.projectName, Type: "Budget", Label: "Budget vs actual", Amount: `${item.actual} / ${item.budget}`, Status: "", Vendor: "" })),
  ]);
  add("Contacts", hub.contacts.map((item) => ({ Name: item.name, Firm: item.firm, Role: item.role, Category: item.category, Email: item.email, Phone: item.phone })));
  add("Entitlements", hub.entitlements.map((item) => ({ Project: item.projectName, Kind: item.kind, Agency: item.agency, Status: item.status, Target: item.targetLabel })));
  add("Pursuits", hub.pursuits.map((item) => ({ Name: item.name, Location: item.location, Scale: item.scale, Status: item.status, Next: item.nextStep })));
  const bytes = XLSX.write(book, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
  return new Response(bytes, {
    headers: {
      "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "content-disposition": "attachment; filename=wilson-capital-hub.xlsx",
      "cache-control": "private, no-store",
    },
  });
}
