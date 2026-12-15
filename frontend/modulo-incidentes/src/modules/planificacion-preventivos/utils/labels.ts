import { diffDays } from "@/modules/coordinador/domain/dates";
import { formatDayMonthYear } from "@/shared/utils/dateUtils";
import type {
  ActivityKind,
  ExecutionItemStatus,
  ExecutionStatus,
  FrequencyUnit,
  Period,
  PlanSummary,
  PlanTarget,
  SkipReason,
  StatusCounts,
  TargetStatus,
  TargetType,
} from "../types";

export const STATUS: Record<
  TargetStatus,
  { label: string; tone: "emerald" | "blue" | "slate" | "red" | "amber" }
> = {
  done: { label: "Realizado", tone: "emerald" },
  in_progress: { label: "En curso", tone: "blue" },
  pending: { label: "Pendiente", tone: "slate" },
  overdue: { label: "Vencido", tone: "red" },
  not_executed: { label: "No ejecutado", tone: "amber" },
};

export const STATUS_ORDER: TargetStatus[] = [
  "pending",
  "in_progress",
  "done",
  "overdue",
  "not_executed",
];

export const SKIP_REASONS: Record<SkipReason, string> = {
  occupied: "Unidad ocupada",
  no_access: "Sin acceso",
  other: "Otro",
};

/** Singular y plural de lo que atiende un plan. */
export const NOUNS: Record<TargetType, { one: string; many: string }> = {
  asset: { one: "equipo", many: "equipos" },
  unit: { one: "unidad", many: "unidades" },
  common_area: { one: "área comunal", many: "áreas comunales" },
};

export const countOf = (n: number, type: TargetType) =>
  `${n} ${n === 1 ? NOUNS[type].one : NOUNS[type].many}`;

const UNITS: Record<FrequencyUnit, [string, string]> = {
  days: ["día", "días"],
  weeks: ["semana", "semanas"],
  months: ["mes", "meses"],
  years: ["año", "años"],
};

/** «Cada mes», «Cada 3 meses». */
export const frequencyText = (plan: Pick<PlanSummary, "frequency">) => {
  if (!plan.frequency) return "Sin frecuencia";
  const { every, unit } = plan.frequency;
  return every === 1
    ? `Cada ${UNITS[unit][0]}`
    : `Cada ${every} ${UNITS[unit][1]}`;
};

/** «4 veces, hasta 30 jun 2027» o «Sin fecha de fin». */
export const scheduleText = (
  plan: Pick<PlanSummary, "periodCount" | "endDate">,
) =>
  plan.endDate && plan.periodCount
    ? `${plan.periodCount} ${plan.periodCount === 1 ? "vez" : "veces"}, hasta ${formatDayMonthYear(plan.endDate)}`
    : "Sin fecha de fin";

export const periodRange = (period: Pick<Period, "start" | "end">) =>
  `${formatDayMonthYear(period.start)} – ${formatDayMonthYear(period.end)}`;

export const periodTag = (period: Period) =>
  period.isCurrent ? "Actual" : period.hasEnded ? "Cerrado" : "Próximo";

/** «Termina hoy», «Termina en 17 días»; nada si ya terminó. */
export const endsIn = (end: string, today: string) => {
  const days = diffDays(today, end);
  if (days < 0) return null;
  if (days === 0) return "Termina hoy";
  return `Termina en ${days} ${days === 1 ? "día" : "días"}`;
};

/** «3 de 8 realizados · 2 en curso». */
export const progressText = (progress: StatusCounts) => {
  const parts = [`${progress.done} de ${progress.total} realizados`];
  if (progress.in_progress) parts.push(`${progress.in_progress} en curso`);
  if (progress.overdue) parts.push(`${progress.overdue} vencidos`);
  if (progress.not_executed)
    parts.push(`${progress.not_executed} no ejecutados`);
  return parts.join(" · ");
};

/** Qué explica el estado de un activo o espacio en el tramo. */
export const targetDetail = (target: PlanTarget, period: Period) => {
  const { preventive: pm, skip } = target;
  switch (target.status) {
    case "done":
      return `Realizado el ${formatDayMonthYear(pm?.execEndDate)}${pm?.assignee ? ` · ${pm.assignee.name}` : ""}`;
    case "in_progress":
      return [pm?.assignee?.name ?? "Sin responsable", pm?.statusLabel]
        .filter(Boolean)
        .join(" · ");
    case "not_executed":
      return skip
        ? `${SKIP_REASONS[skip.reason]}${skip.notes ? `: ${skip.notes}` : ""} · ${skip.createdBy}`
        : "No ejecutado";
    case "overdue":
      return "El tramo terminó sin preventivo realizado";
    default:
      return period.hasEnded || period.isCurrent
        ? "Aún no tiene preventivo en este tramo"
        : "Aún no tiene preventivo";
  }
};

export const ACTIVITY_KINDS: Record<ActivityKind, string> = {
  posneg: "Correcto / Incorrecto",
  flag: "Hecho / Pendiente",
  text: "Texto",
  number: "Número",
};

/** «3 meses», «1 semana». */
export const durationText = (every: number, unit: FrequencyUnit) =>
  `${every} ${UNITS[unit][every === 1 ? 0 : 1]}`;

/** Para mostrar: también los tipos que la app no crea pero conserva. */
export const KIND_LABELS: Record<string, string> = {
  ...ACTIVITY_KINDS,
  date: "Fecha",
  time: "Hora",
  datetime: "Fecha y hora",
  lookup: "Lista",
};

export const kindLabel = (kind: string | null) =>
  (kind && KIND_LABELS[kind]) || "Otro tipo";

export const ITEM_STATUS: Record<
  ExecutionItemStatus,
  { label: string; tone: "emerald" | "blue" | "slate" | "red" | "amber" }
> = {
  pending: { label: "En cola", tone: "slate" },
  creating: { label: "Creando", tone: "blue" },
  assigned: { label: "Creado", tone: "emerald" },
  duplicate: { label: "Ya tenía preventivo", tone: "slate" },
  failed: { label: "No se creó", tone: "red" },
  interrupted: { label: "Interrumpido", tone: "amber" },
  canceled: { label: "Cancelado", tone: "slate" },
};

/** Inicio previsto por defecto: hoy a la hora siguiente, o el primer día del tramo a las 08:00. */
export const defaultStart = (
  periodStart: string,
  today: string,
  now = new Date(),
) =>
  periodStart > today
    ? { fecha: periodStart, hora: "08:00" }
    : {
        fecha: today,
        hora: `${String(Math.min(now.getHours() + 1, 23)).padStart(2, "0")}:00`,
      };

export const EXECUTION_STATUS: Record<
  ExecutionStatus,
  { label: string; tone: "emerald" | "blue" | "red" | "amber" }
> = {
  running: { label: "Creando", tone: "blue" },
  done: { label: "Terminada", tone: "emerald" },
  partial: { label: "Con fallos", tone: "amber" },
  stopped: { label: "Detenida", tone: "red" },
};

export const capitalize = (text: string) =>
  text ? text[0].toUpperCase() + text.slice(1) : text;
