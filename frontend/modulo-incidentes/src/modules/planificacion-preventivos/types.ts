/** Respuestas de `/preventive-planning`, tal como las da el backend. */

export type TargetType = "asset" | "unit" | "common_area";

export type TargetStatus =
  "done" | "in_progress" | "not_executed" | "pending" | "overdue";

export type StatusCounts = Record<TargetStatus, number> & { total: number };

export type Ref = { id: number; name: string };

export type FrequencyUnit = "days" | "weeks" | "months" | "years";

export type Period = {
  index: number;
  start: string;
  end: string;
  isCurrent: boolean;
  hasEnded: boolean;
};

export type PlanSummary = {
  id: number;
  code: string | null;
  name: string;
  building: Ref | null;
  group: (Ref & { targetType: TargetType }) | null;
  checklist: Ref | null;
  team: Ref | null;
  frequency: { every: number; unit: FrequencyUnit } | null;
  startDate: string | null;
  endDate: string | null;
  periodCount: number | null;
  keepsManual: boolean;
};

export type PlanListItem = PlanSummary & {
  currentPeriod: (Period & { progress: StatusCounts }) | null;
  overdue: { count: number; period: Period } | null;
};

export type PlanList = {
  data: PlanListItem[];
  meta: { total: number; activePlans: number; overdue: number };
};

export type PlanDetail = PlanSummary & {
  periods: (Period & { progress: StatusCounts })[];
  isOneOff: boolean;
};

export type Preventive = {
  id: number;
  number: string | null;
  status: string | null;
  statusLabel: string | null;
  plan: Ref | null;
  assignee: Ref | null;
  dueDate: string | null;
  execEndDate: string | null;
};

export type SkipReason = "occupied" | "no_access" | "other";

export type Skip = {
  id: number;
  reason: SkipReason;
  notes: string | null;
  createdBy: string;
  createdAt: string;
};

export type PlanTarget = {
  type: TargetType;
  id: number;
  code: string | null;
  name: string;
  floor: string | null;
  status: TargetStatus;
  preventive: Preventive | null;
  skip: Skip | null;
};

export type PlanTargets = {
  plan: { id: number; name: string; targetType: TargetType };
  period: Period;
  summary: StatusCounts;
  targets: PlanTarget[];
};

export type OneOff = PlanSummary & {
  period: Period | null;
  progress: StatusCounts | null;
  createdBy: string;
  createdAt: string;
};

export type TargetHistory = {
  target: { type: TargetType; id: number; code: string | null; name: string };
  lastDoneAt: string | null;
  preventives: Preventive[];
};

export type ActivityKind = "posneg" | "flag" | "text" | "number";

export type ChecklistSummary = {
  id: number;
  name: string;
  activityCount: number;
};

export type Activity = {
  id: number;
  order: number | null;
  name: string;
  /** Puede ser un tipo que la app no crea (fecha, hora, lista…); `null` si no se reconoce. */
  kind: string | null;
};

export type ChecklistDetail = {
  id: number;
  name: string;
  activities: Activity[];
};

export type Group = Ref & { code: string | null; targetType: TargetType };

export type CatalogAsset = {
  id: number;
  code: string | null;
  name: string;
  className: string | null;
  groupId: number | null;
  systemId: number | null;
};

export type CatalogSystem = {
  id: number;
  code: string | null;
  name: string;
  className: string | null;
  assetIds: number[];
};

export type Catalogs = {
  equipmentGroups: Group[];
  spaceGroups: Group[];
  assets: CatalogAsset[];
  systems: CatalogSystem[];
  teams: Ref[];
};

/** Sin `kind`, una actividad existente conserva su tipo. */
export type ActivityInput = { id?: number; name: string; kind?: ActivityKind };

export type ChecklistInput = { name: string; activities: ActivityInput[] };

export type TargetRef = { type: TargetType; id: number };

export type PlanInput = {
  name: string;
  siteId: number;
  groupId: number;
  checklistId: number;
  teamId: number;
  frequency: { every: number; unit: FrequencyUnit };
  firstDueDate: string;
  endDate: string | null;
  targets: TargetRef[];
};

export type PlanUpdate = Partial<
  Pick<PlanInput, "name" | "teamId" | "endDate" | "targets">
>;

export type ExecutionStatus = "running" | "done" | "partial" | "stopped";

export type ExecutionItemStatus =
  | "pending"
  | "creating"
  | "assigned"
  | "duplicate"
  | "failed"
  | "interrupted"
  | "canceled";

export type ExecutionSummary = Record<ExecutionItemStatus, number> & {
  total: number;
};

export type Execution = {
  id: number;
  periodEnd: string;
  assigneeId: number;
  plannedStart: string;
  notes: string | null;
  status: ExecutionStatus;
  error: string | null;
  createdBy: string;
  createdAt: string;
  finishedAt: string | null;
  summary: ExecutionSummary;
};

export type ExecutionItem = {
  id: number;
  type: TargetType;
  targetId: number;
  name: string;
  preventive: { id: number; number: string | null } | null;
  status: ExecutionItemStatus;
  error: string | null;
};

export type ExecutionDetail = Execution & {
  plan: { id: number; targetType: TargetType };
  items: ExecutionItem[];
};

export type ExecutionInput = {
  targets: TargetRef[];
  assigneeId: number;
  plannedStart: string;
  notes?: string;
};

export type SkipInput = {
  period: number;
  targets: TargetRef[];
  reason: SkipReason;
  notes?: string;
};

export type OneOffInput = {
  reason: string;
  siteId: number;
  groupId: number;
  checklistId: number;
  teamId: number;
  targets: TargetRef[];
  assigneeId: number;
  plannedStart: string;
  dueDate: string;
  notes?: string;
};
