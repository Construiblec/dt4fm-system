import { useMemo, useState } from "react";
import type {
  ChecklistAnswer,
  PreventiveChecklistItem,
} from "@/modules/incidentes/types/PreventiveChecklist";
import {
  buildChecklistPayload,
  checklistRowKey,
  countAnswered,
  NOT_APPLICABLE,
} from "@/modules/incidentes/utils/checklistGroups";

type Result = {
  /** Respuestas por `checklistRowKey` */
  answers: Record<string, string>;
  setAnswer: (rowKey: string, value: string) => void;
  /** Observación nueva por `checklistRowKey` */
  notes: Record<string, string>;
  setNote: (rowKey: string, value: string) => void;
  completedCount: number;
  totalCount: number;
  isComplete: boolean;
  /** Respuestas listas para enviar al backend */
  payload: ChecklistAnswer[];
};

/**
 * Estado de las respuestas del checklist.
 *
 * Parte de lo que ya haya guardado en OpenMAINT, de modo que reabrir un
 * mantenimiento a medias muestra el avance real. No se persiste en
 * `localStorage` a propósito: la fuente de verdad es OpenMAINT y una copia
 * local competiría con ella en cuanto se guardase.
 *
 * Solo se guardan las ediciones del técnico y se fusionan con lo ya registrado
 * al leer. Sembrar el estado desde un efecto haría que un `items` recreado en
 * cada render (p. ej. `detalle?.checklist ?? []` mientras carga) disparase
 * actualizaciones en bucle.
 */
export const usePreventiveChecklist = (
  items: PreventiveChecklistItem[],
): Result => {
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});

  const answers = useMemo(() => {
    const registered = items
      .filter(
        (item) =>
          item.notApplicable || (item.value !== null && item.value !== ""),
      )
      .map(
        (item) =>
          [
            checklistRowKey(item),
            item.notApplicable ? NOT_APPLICABLE : String(item.value),
          ] as const,
      );

    return { ...Object.fromEntries(registered), ...edits };
  }, [items, edits]);

  const setAnswer = (rowKey: string, value: string) =>
    setEdits((current) => ({ ...current, [rowKey]: value }));

  const setNote = (rowKey: string, value: string) =>
    setNotes((current) => ({ ...current, [rowKey]: value }));

  const completedCount = countAnswered(items, answers);

  const payload = buildChecklistPayload(items, answers, edits, notes);

  return {
    answers,
    setAnswer,
    notes,
    setNote,
    completedCount,
    totalCount: items.length,
    isComplete: items.length > 0 && completedCount === items.length,
    payload,
  };
};
