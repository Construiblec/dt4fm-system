import { Check, Lock } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { formInputClass } from "@/modules/supervisor-mantenimiento/constants/formStyles";
import {
  getApiErrorMessage,
  listAssignees,
  updateAssignee,
} from "@/modules/supervisor-mantenimiento/services/maintenanceSupervisionService";
import type {
  Assignee,
  SupervisedMaintenance,
} from "@/modules/supervisor-mantenimiento/types/SupervisedMaintenance";
import { groupAssignees } from "@/modules/supervisor-mantenimiento/utils/assigneeGroups";
import { getEmployeeId } from "@/shared/auth/session";
import { BottomSheet } from "@/shared/components/BottomSheet";

type Props = {
  maintenance: SupervisedMaintenance;
  onClose: () => void;
  onSuccess: (updated: SupervisedMaintenance) => void;
};

const labelClass = "mb-1.5 block text-sm font-bold text-slate-900";

/** Hoja para cambiar de responsable un correctivo ya despachado. */
export const CorrectiveReassignSheet = ({
  maintenance,
  onClose,
  onSuccess,
}: Props) => {
  const code = maintenance.statusCode ?? "";
  const canAddNote = ["Assigned", "Execution"].includes(code);

  const [employees, setEmployees] = useState<Assignee[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [assigneeId, setAssigneeId] = useState<number | null>(null);
  const [notes, setNotes] = useState("");

  const [supplierIds, setSupplierIds] = useState<number[]>([]);
  const categoryId = maintenance.category?.id;

  useEffect(() => {
    listAssignees(categoryId)
      .then((response) => {
        setEmployees(response.data);
        setSupplierIds(response.meta.supplierIds);
      })
      .catch((err) =>
        setError(
          getApiErrorMessage(err, "No se pudieron cargar los empleados"),
        ),
      )
      .finally(() => setLoading(false));
  }, [categoryId]);

  const selfId = getEmployeeId();
  // Un proveedor pertenece a un solo equipo: su trabajo no se traspasa
  const blockedBySupplier =
    maintenance.assignee != null &&
    supplierIds.includes(maintenance.assignee.id);

  const groups = useMemo(
    () => groupAssignees(employees, [selfId, maintenance.assignee?.id]),
    [employees, selfId, maintenance.assignee?.id],
  );

  const canSubmit =
    !saving && !loading && !blockedBySupplier && assigneeId !== null;

  const handleSubmit = async () => {
    if (!canSubmit || assigneeId === null) return;

    try {
      setSaving(true);
      setError(null);
      const response = await updateAssignee(
        "corrective",
        maintenance.id,
        assigneeId,
        canAddNote && notes.trim() ? notes.trim() : undefined,
      );
      onSuccess(response.data);
    } catch (err) {
      setError(getApiErrorMessage(err, "No se pudo guardar el cambio"));
      setSaving(false);
    }
  };

  return (
    <BottomSheet
      open
      title="Reasignar responsable"
      onClose={saving ? () => undefined : onClose}
    >
      <div className="space-y-5 px-5">
        <p className="-mt-1 text-sm text-slate-600">
          {[maintenance.number, maintenance.subject]
            .filter(Boolean)
            .join(" · ")}
        </p>

        {blockedBySupplier ? (
          <p className="flex items-start gap-2 rounded-xl bg-slate-100 p-3.5 text-sm text-slate-700">
            <Lock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <span>
              <strong>{maintenance.assignee?.name}</strong> es un proveedor
              externo y pertenece a un solo equipo, así que este correctivo no
              se puede reasignar.
            </span>
          </p>
        ) : (
          <div>
            <label htmlFor="reassignAssignee" className={labelClass}>
              Nuevo responsable{" "}
              <span className="font-normal text-slate-600">(obligatorio)</span>
            </label>
            <select
              id="reassignAssignee"
              value={assigneeId ?? ""}
              disabled={loading}
              onChange={(event) =>
                setAssigneeId(
                  event.target.value ? Number(event.target.value) : null,
                )
              }
              className={formInputClass}
            >
              <option value="">
                {loading ? "Cargando empleados..." : "Selecciona una persona…"}
              </option>
              {groups.map((group) => (
                <optgroup key={group.key} label={group.label}>
                  {group.employees.map((employee) => (
                    <option key={employee.id} value={employee.id}>
                      {employee.name}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
            <p className="mt-1.5 text-xs text-slate-600">
              Solo aparece el equipo que atiende esta categoría.
            </p>
          </div>
        )}

        {canAddNote && !blockedBySupplier ? (
          <div>
            <label htmlFor="reassignNotes" className={labelClass}>
              Motivo del cambio{" "}
              <span className="font-normal text-slate-600">(opcional)</span>
            </label>
            <textarea
              id="reassignNotes"
              rows={3}
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              placeholder="Por qué cambia de persona e indicaciones para quien lo recibe…"
              className="w-full resize-none rounded-xl border border-slate-400 bg-white px-3.5 py-3 text-sm text-slate-900 outline-none placeholder:text-slate-500 focus:border-brand focus:ring-4 focus:ring-brand/20"
            />
          </div>
        ) : null}

        {error ? (
          <p
            role="alert"
            className="rounded-xl bg-red-50 p-3 text-sm text-red-700"
          >
            {error}
          </p>
        ) : null}

        <div className="grid grid-cols-2 gap-3 pt-1">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="min-h-12 rounded-2xl border border-slate-300 px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
          >
            {blockedBySupplier ? "Entendido" : "Cancelar"}
          </button>
          <button
            type="button"
            onClick={() => void handleSubmit()}
            disabled={!canSubmit}
            className="flex min-h-12 items-center justify-center gap-2 rounded-2xl bg-brand px-4 text-sm font-semibold text-white transition hover:bg-brand-hover disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-600"
          >
            <Check className="h-4 w-4" aria-hidden />
            {saving ? "Guardando..." : "Reasignar"}
          </button>
        </div>
      </div>
    </BottomSheet>
  );
};
