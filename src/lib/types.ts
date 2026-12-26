export type Stage = "Construction" | "Entitlement & Predevelopment" | "Underwriting";
export type CourtChoice =
  | "Michael"
  | "Taylor"
  | "Bradley"
  | "Monica"
  | "Sae"
  | "MUD Legal"
  | "Developer Legal"
  | "MUD Engineer"
  | "Developer Engineer";
export type PendingDirection = "We Owe" | "Owed to Us";
export type DeadlineDirection = "We Owe" | "Owed to Us" | "Deadline";
export type ContractCategory =
  | "PSA & Builder"
  | "SH 130 & Infra"
  | "MUD & Utility"
  | "Land & Leases"
  | "Construction & Design";
export type DataScope = "production" | "preview";

export const COURT_CHOICES: CourtChoice[] = [
  "Michael",
  "Taylor",
  "Bradley",
  "Monica",
  "Sae",
  "MUD Legal",
  "Developer Legal",
  "MUD Engineer",
  "Developer Engineer",
];

export const STAGE_ORDER: Stage[] = ["Construction", "Entitlement & Predevelopment", "Underwriting"];

export const OFFICIAL_PROJECT_NAMES = [
  "Local at Easton Park",
  "Local at Hutto",
  "Local at Wildhorse",
  "Avenue at MLK",
  "Dwell at Goodnight Ranch",
  "Jacob",
  "Frio",
  "Atlas Ranch",
  "Ridge West",
  "Ridge East",
  "Ridge Central",
  "Blue Sky Lockhart",
  "Wilson Tower",
  "Local on Main",
  "Georgetown BTR",
  "Other Pursuits",
] as const;

export interface ViewerInfo {
  name: string;
  email?: string;
  simulated: boolean;
  role?: "Admin" | "Editor" | "Partner";
}

export interface ProjectRecord {
  id: string;
  name: string;
  location: string;
  stage: Stage;
  scale: string;
  nextMilestone: string;
  milestoneTarget: string;
  budgetSpent: string;
  lastUpdated: string;
  dataRoom: string | null;
  status: string;
  needsConfirmation: string[];
  contacts: string;
  notes: string;
  imageSrc: string | null;
  imageAlt: string | null;
  imageFit: "cover" | "contain";
  sortOrder: number;
  archived: boolean;
  updatedAt: string;
  updatedBy: string;
}

export interface PendingItem {
  id: string;
  projectId: string;
  projectName: string;
  title: string;
  due: string;
  direction: PendingDirection;
  court: CourtChoice;
  courtLabel: string;
  notes: string;
  priority: string;
  overdue: boolean;
  dueIn7d: boolean;
  dueIn30d: boolean;
  critical: boolean;
  done: boolean;
  archived: boolean;
  sortOrder: number;
  updatedAt: string;
  updatedBy: string;
}

export interface DeadlineItem {
  id: string;
  projectId: string | null;
  projectName: string;
  date: string;
  window: "overdue" | "7d" | "30d" | "90d";
  critical: boolean;
  stage: string;
  title: string;
  court: string;
  owners: string[];
  direction: DeadlineDirection;
  note: string;
  statusLabel: string | null;
  statusTone: string | null;
  done: boolean;
  archived: boolean;
  sortOrder: number;
  updatedAt: string;
  updatedBy: string;
}

export interface ContractRecord {
  id: string;
  projectId: string;
  projectName: string;
  category: ContractCategory;
  name: string;
  counterparty: string;
  terms: string;
  deadline: string;
  status: string;
  tone: string | null;
  archived: boolean;
  sortOrder: number;
  updatedAt: string;
  updatedBy: string;
}

export interface DebtFacility {
  id: string;
  project: string;
  facility: string;
  closedDate: string;
  amount: string;
  fundedOrBalance: string;
  pendingAndCovenants: string;
  status: string;
}

export interface MudSummary {
  id: string;
  mud: string;
  project: string;
  team: string;
  latest: string;
  next: string;
  funding: string;
}

export interface HubSnapshot {
  revision: string;
  viewer: ViewerInfo;
  projects: ProjectRecord[];
  pending: PendingItem[];
  deadlines: DeadlineItem[];
  contracts: ContractRecord[];
  debt: DebtFacility[];
  mud: MudSummary[];
  tasks: import("./workspace").TaskRecord[];
  archivedTasks: import("./workspace").TaskRecord[];
  archivedProjects: ProjectRecord[];
  activity: import("./workspace").ActivityRecord[];
  milestones: import("./workspace").MilestoneRecord[];
  draws: import("./workspace").DrawRecord[];
  budgets: import("./workspace").BudgetRecord[];
  contacts: import("./workspace").ContactRecord[];
  entitlements: import("./workspace").EntitlementRecord[];
  pursuits: import("./workspace").PursuitRecord[];
  roles: import("./workspace").RoleRecord[];
}

export function isCourtChoice(value: string): value is CourtChoice {
  return (COURT_CHOICES as string[]).includes(value);
}

export function isStage(value: string): value is Stage {
  return (STAGE_ORDER as string[]).includes(value);
}
