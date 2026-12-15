import { useState } from "react";
import type { ReactNode } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  MessageSquarePlus,
} from "lucide-react";
import { ChecklistNotes } from "@/modules/incidentes/components/ChecklistNotes";
import { OpenCorrectiveFromActivity } from "@/modules/incidentes/components/OpenCorrectiveFromActivity";
import { PreventiveChecklistItemField } from "@/modules/incidentes/components/PreventiveChecklistItemField";
import type { PreventiveChecklistItem } from "@/modules/incidentes/types/PreventiveChecklist";
import {
  checklistRowKey,
  countAnswered,
  groupByEquipment,
  isGroupComplete,
  NOT_APPLICABLE,
} from "@/modules/incidentes/utils/checklistGroups";
import type { EquipmentGroup } from "@/modules/incidentes/utils/checklistGroups";
import { stripLeadingCode } from "@/modules/incidentes/utils/equipmentLabel";

type Props = {
  items: PreventiveChecklistItem[];
  /** Por `checklistRowKey` */
  answers: Record<string, string>;
  onAnswerChange: (rowKey: string, value: string) => void;
  /** Observación nueva por `checklistRowKey` */
  notes: Record<string, string>;
  onNoteChange: (rowKey: string, value: string) => void;
  /** Bloquea la edición mientras se está guardando o si ya está cerrado */
  disabled?: boolean;
  /** Con él, cada actividad ofrece «Abrir correctivo». */
  preventiveId?: string;
};

type ActivityProps = {
  item: PreventiveChecklistItem;
  value: string;
  note: string;
  disabled: boolean;
  onChange: (value: string) => void;
  onNoteChange: (value: string) => void;
  preventiveId?: string;
};

const ChecklistActivity = ({
  item,
  value,
  note,
  disabled,
  onChange,
  onNoteChange,
  preventiveId,
}: ActivityProps) => {
  const isResolved = Boolean(value);
  const isNotApplicable = value === NOT_APPLICABLE;
  const [isWritingNote, setIsWritingNote] = useState(false);
  const noteId = `checklist-note-${checklistRowKey(item)}`;

  return (
    <div
      className={`rounded-2xl border p-4 transition ${
        isResolved
          ? "border-emerald-200 bg-emerald-50"
          : "border-slate-200 bg-slate-50"
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <label
          // Los tipos de dos botones no tienen un campo al que apuntar
          htmlFor={
            item.options && item.kind !== "lookup"
              ? undefined
              : `checklist-item-${checklistRowKey(item)}`
          }
          className="text-sm font-medium leading-6 text-slate-800"
        >
          {item.order}. {item.label}
        </label>

        {isResolved ? (
          <CheckCircle2 className="mt-1 h-4 w-4 shrink-0 text-emerald-600" />
        ) : null}
      </div>

      <div className="mt-3">
        <fieldset disabled={disabled} className="contents">
          {isNotApplicable ? null : (
            <PreventiveChecklistItemField
              item={item}
              value={value}
              onChange={onChange}
            />
          )}

          <div className="mt-2 flex flex-wrap items-center gap-x-5">
            <label className="inline-flex min-h-11 items-center gap-2 text-sm text-slate-700">
              <input
                type="checkbox"
                checked={isNotApplicable}
                onChange={(event) =>
                  onChange(event.target.checked ? NOT_APPLICABLE : "")
                }
                className="h-4 w-4 accent-brand"
              />
              No aplica
            </label>

            {isWritingNote || note || disabled ? null : (
              <button
                type="button"
                onClick={() => setIsWritingNote(true)}
                className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-brand"
              >
                <MessageSquarePlus className="h-4 w-4" aria-hidden />
                Agregar observación
              </button>
            )}
          </div>

          {isWritingNote || note ? (
            <div className="mt-1">
              <label
                htmlFor={noteId}
                className="block text-sm font-medium text-slate-700"
              >
                Observación
              </label>
              <textarea
                id={noteId}
                value={note}
                onChange={(event) => onNoteChange(event.target.value)}
                maxLength={500}
                rows={2}
                autoFocus={isWritingNote && !note}
                className="mt-1 w-full resize-none rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none transition focus:border-brand focus:ring-4 focus:ring-brand/20"
              />
            </div>
          ) : null}
        </fieldset>
      </div>

      <ChecklistNotes notes={item.notes} />

      {preventiveId && !disabled ? (
        <OpenCorrectiveFromActivity preventiveId={preventiveId} item={item} />
      ) : null}
    </div>
  );
};

type GroupProps = {
  group: EquipmentGroup;
  answers: Record<string, string>;
  isOpen: boolean;
  onToggle: () => void;
  renderActivity: (item: PreventiveChecklistItem) => ReactNode;
};

/** Un equipo del plan: plegado muestra su avance; abierto, sus actividades. */
const EquipmentSection = ({
  group,
  answers,
  isOpen,
  onToggle,
  renderActivity,
}: GroupProps) => {
  const done = countAnswered(group.items, answers);
  const isComplete = done === group.items.length;
  const panelId = `equipo-${group.key}`;
  const Chevron = isOpen ? ChevronDown : ChevronRight;

  const header = (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={isOpen}
      aria-controls={panelId}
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
        className={`flex items-center gap-1.5 text-[13px] font-semibold ${isComplete ? "text-emerald-700" : "text-slate-500"}`}
      >
        {done}/{group.items.length}
        {isComplete ? (
          <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-hidden />
        ) : null}
      </span>
    </button>
  );

  if (!isOpen) {
    return (
      <div
        className={`rounded-2xl border ${isComplete ? "border-emerald-200 bg-emerald-50" : "border-slate-200 bg-white"}`}
      >
        {header}
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-brand bg-white">
      {header}
      <div id={panelId} className="space-y-3 px-4 pb-4">
        {group.items.map(renderActivity)}
      </div>
    </div>
  );
};

export const PreventiveChecklist = ({
  items,
  answers,
  onAnswerChange,
  notes,
  onNoteChange,
  disabled = false,
  preventiveId,
}: Props) => {
  const groups = groupByEquipment(items);
  const isGrouped = groups.length > 1;
  const completedCount = countAnswered(items, answers);
  const completedGroups = groups.filter((group) =>
    isGroupComplete(group, answers),
  ).length;

  // Un solo equipo abierto; al entrar, el primero con actividades pendientes
  const [openKey, setOpenKey] = useState<string | null>(
    () => groups.find((group) => !isGroupComplete(group, answers))?.key ?? null,
  );

  const progressPercentage =
    items.length > 0 ? Math.round((completedCount / items.length) * 100) : 0;

  if (items.length === 0) {
    return null;
  }

  const renderActivity = (item: PreventiveChecklistItem) => {
    const rowKey = checklistRowKey(item);

    return (
      <ChecklistActivity
        key={rowKey}
        item={item}
        value={answers[rowKey] ?? ""}
        note={notes[rowKey] ?? ""}
        disabled={disabled}
        onChange={(next) => onAnswerChange(rowKey, next)}
        onNoteChange={(next) => onNoteChange(rowKey, next)}
        preventiveId={preventiveId}
      />
    );
  };

  return (
    <section className="rounded-3xl bg-white p-5 shadow-sm">
      <div className="flex items-center gap-2">
        <ClipboardList className="h-5 w-5 text-slate-500" />
        <h2 className="text-base font-semibold text-slate-900">
          Lista de operación
        </h2>
      </div>

      <p className="mt-1 text-sm text-slate-500">
        {isGrouped
          ? `${completedGroups} de ${groups.length} equipos completos · ${completedCount} de ${items.length} actividades`
          : `${completedCount} de ${items.length} actividades resueltas`}
      </p>

      <div className="mt-4 h-2 overflow-hidden rounded-full bg-slate-100">
        <div
          className="h-full rounded-full bg-brand transition-all"
          style={{ width: `${progressPercentage}%` }}
        />
      </div>

      {isGrouped ? (
        <div className="mt-5 space-y-2">
          {groups.map((group) => (
            <EquipmentSection
              key={group.key}
              group={group}
              answers={answers}
              isOpen={openKey === group.key}
              onToggle={() =>
                setOpenKey((current) =>
                  current === group.key ? null : group.key,
                )
              }
              renderActivity={renderActivity}
            />
          ))}
        </div>
      ) : (
        <div className="mt-5 space-y-3">{items.map(renderActivity)}</div>
      )}
    </section>
  );
};
