import type { ChecklistNote } from "@/modules/incidentes/types/PreventiveChecklist";
import { formatDateTime } from "@/shared/utils/dateUtils";

/** Observaciones ya guardadas de una actividad, con autor y fecha. */
export const ChecklistNotes = ({ notes }: { notes: ChecklistNote[] }) =>
  notes.length === 0 ? null : (
    <ul className="mt-2 space-y-2">
      {notes.map((note, index) => (
        <li key={index} className="text-sm text-slate-700">
          <span className="block text-xs text-slate-500">
            {[note.user, formatDateTime(note.date, "")]
              .filter(Boolean)
              .join(" · ")}
          </span>
          {note.value}
        </li>
      ))}
    </ul>
  );
