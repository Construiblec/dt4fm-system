import { useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ClipboardList,
} from "lucide-react";
import type { SupervisedChecklistItem } from "@/modules/supervisor-mantenimiento/types/SupervisedMaintenance";
import { ChecklistNotes } from "@/modules/incidentes/components/ChecklistNotes";
import { groupByEquipment } from "@/modules/incidentes/utils/checklistGroups";
import type { EquipmentGroup } from "@/modules/incidentes/utils/checklistGroups";
import { stripLeadingCode } from "@/modules/incidentes/utils/equipmentLabel";

type Props = { items: SupervisedChecklistItem[] };

/** Resuelta sin valor y sin «No aplica» es una marcada N.D. al suspender. */
const describeOutcome = (item: SupervisedChecklistItem) => {
  if (item.notApplicable) {
    return { text: "No aplica", className: "text-slate-600" };
  }

  if (item.value !== null && item.value !== "") {
    return { text: String(item.value), className: "text-slate-900" };
  }

  return item.isResolved
    ? { text: "N.D.", className: "text-amber-700" }
    : { text: "Sin registrar", className: "text-slate-500" };
};

const Answers = ({ items }: Props) => (
  <>
    {items.map((item, index) => {
      const outcome = describeOutcome(item);

      return (
        <div key={index} className="rounded-2xl bg-slate-50 px-4 py-3">
          <p className="text-xs text-slate-600">
            {item.order}. {item.label}
          </p>
          <p className={`mt-1 text-sm font-semibold ${outcome.className}`}>
            {outcome.text}
          </p>
          <ChecklistNotes notes={item.notes} />
        </div>
      );
    })}
  </>
);

const resolvedIn = (items: SupervisedChecklistItem[]) =>
  items.filter((item) => item.isResolved).length;

type GroupProps = {
  group: EquipmentGroup<SupervisedChecklistItem>;
  isOpen: boolean;
  onToggle: () => void;
};

const GroupRow = ({ group, isOpen, onToggle }: GroupProps) => {
  const done = resolvedIn(group.items);
  const isComplete = done === group.items.length;
  const panelId = `equipo-${group.key}`;
  const Chevron = isOpen ? ChevronDown : ChevronRight;

  return (
    <li
      className={`rounded-2xl border ${
        isOpen
          ? "border-brand bg-white"
          : isComplete
            ? "border-emerald-200 bg-emerald-50"
            : "border-slate-200 bg-white"
      }`}
    >
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={isOpen}
        aria-controls={isOpen ? panelId : undefined}
        className="flex w-full items-center gap-3 px-4 py-3.5 text-left"
      >
        <Chevron
          className={`h-[18px] w-[18px] shrink-0 ${isComplete ? "text-emerald-700" : "text-slate-500"}`}
          aria-hidden
        />
        <span className="flex-1 text-sm font-semibold text-slate-800">
          {group.equipment ? stripLeadingCode(group.equipment) : "Equipo"}
        </span>
        <span
          className={`flex items-center gap-1.5 text-[13px] font-semibold ${isComplete ? "text-emerald-700" : "text-slate-600"}`}
        >
          {done}/{group.items.length}
          {isComplete ? (
            <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-hidden />
          ) : null}
        </span>
      </button>

      {isOpen ? (
        <div id={panelId} className="space-y-2 px-4 pb-4">
          <Answers items={group.items} />
        </div>
      ) : null}
    </li>
  );
};

/** La lista de operación tal como la va dejando el técnico; agrupada por equipo si el plan cubre varios. */
export const SupervisedChecklistCard = ({ items }: Props) => {
  const [openKey, setOpenKey] = useState<string | null>(null);

  if (items.length === 0) {
    return null;
  }

  const groups = groupByEquipment(items);
  const isGrouped = groups.length > 1;
  const resolved = resolvedIn(items);
  const completeGroups = groups.filter(
    (group) => resolvedIn(group.items) === group.items.length,
  ).length;

  return (
    <section className="rounded-3xl bg-white p-5 shadow-sm">
      <div className="flex items-center gap-2">
        <ClipboardList className="h-5 w-5 text-slate-500" aria-hidden />
        <h2 className="flex-1 text-base font-semibold text-slate-900">
          Lista de operación
        </h2>
        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-600">
          Solo lectura
        </span>
      </div>

      <p className="mt-1 text-sm text-slate-600">
        {isGrouped
          ? `${completeGroups} de ${groups.length} equipos completos · ${resolved} de ${items.length} actividades`
          : `${resolved} de ${items.length} actividades resueltas`}
      </p>

      <div className="mt-4 h-2 overflow-hidden rounded-full bg-slate-100">
        <div
          className="h-full rounded-full bg-brand"
          style={{ width: `${Math.round((resolved / items.length) * 100)}%` }}
        />
      </div>

      {isGrouped ? (
        <ul className="mt-5 space-y-2">
          {groups.map((group) => (
            <GroupRow
              key={group.key}
              group={group}
              isOpen={openKey === group.key}
              onToggle={() =>
                setOpenKey((current) =>
                  current === group.key ? null : group.key,
                )
              }
            />
          ))}
        </ul>
      ) : (
        <div className="mt-5 space-y-2">
          <Answers items={items} />
        </div>
      )}
    </section>
  );
};
