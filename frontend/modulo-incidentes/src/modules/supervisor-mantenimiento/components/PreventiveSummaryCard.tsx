import {
  AlertTriangle,
  Box,
  CalendarClock,
  Hourglass,
  MapPin,
  Play,
  Repeat,
  User,
  Users,
} from "lucide-react";
import { SummaryRow } from "@/modules/incidentes/components/corrective/CorrectiveSummaryCard";
import type { SupervisedMaintenance } from "@/modules/supervisor-mantenimiento/types/SupervisedMaintenance";
import { PILL_SHAPE } from "@/shared/constants/statusPalette";
import { formatDayMonthYearTime } from "@/shared/utils/dateUtils";
import { withoutCode } from "@/shared/utils/locationLabel";

type Props = { maintenance: SupervisedMaintenance };

/** Lo más importante del preventivo; la fecha límite ocupa el lugar de la prioridad. */
export const PreventiveSummaryCard = ({ maintenance }: Props) => {
  const { dueDate, isOverdue, execStartDate, plannedStart } = maintenance;

  return (
    <section className="space-y-4 rounded-3xl bg-white p-5 shadow-sm">
      <h2 className="text-xl font-bold leading-snug text-slate-900">
        {maintenance.subject || "Mantenimiento preventivo"}
      </h2>

      {dueDate ? (
        <span
          className={`${PILL_SHAPE} inline-flex items-center gap-1 ring-1 ${
            isOverdue
              ? "bg-red-50 text-red-700 ring-red-200"
              : "bg-slate-50 text-slate-700 ring-slate-300"
          }`}
        >
          {isOverdue ? (
            <AlertTriangle className="h-3.5 w-3.5" aria-hidden />
          ) : (
            <Hourglass className="h-3.5 w-3.5" aria-hidden />
          )}
          {isOverdue ? "Vencido" : "Vence"} el {formatDayMonthYearTime(dueDate)}
        </span>
      ) : null}

      <div className="space-y-3.5">
        {maintenance.asset ? (
          <SummaryRow icon={Box} label="Equipo" value={maintenance.asset.name} />
        ) : null}
        {maintenance.plan ? (
          <SummaryRow icon={Repeat} label="Plan" value={maintenance.plan.name} />
        ) : null}
        <SummaryRow
          icon={MapPin}
          label="Ubicación"
          value={withoutCode(maintenance.site) || "Sin ubicación"}
        />
        <SummaryRow
          icon={Users}
          label="Equipo de trabajo"
          value={maintenance.team?.name ?? "Sin equipo"}
          warn={!maintenance.team}
        />
        <SummaryRow
          icon={User}
          label="Responsable"
          value={maintenance.assignee?.name ?? "Sin responsable"}
          warn={!maintenance.assignee}
        />
        {execStartDate ? (
          <SummaryRow
            icon={Play}
            label="Inicio"
            value={formatDayMonthYearTime(execStartDate)}
            accent
          />
        ) : plannedStart ? (
          <SummaryRow
            icon={CalendarClock}
            label="Inicio previsto"
            value={formatDayMonthYearTime(plannedStart)}
            accent
          />
        ) : null}
      </div>
    </section>
  );
};
