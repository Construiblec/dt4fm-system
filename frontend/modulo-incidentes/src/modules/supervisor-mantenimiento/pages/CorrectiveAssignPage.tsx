import { Info } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import {
  FormCard,
  FormField,
  FullScreenForm,
} from "@/modules/supervisor-mantenimiento/components/FullScreenForm";
import { formInputClass } from "@/modules/supervisor-mantenimiento/constants/formStyles";
import {
  assignMaintenance,
  getApiErrorMessage,
  getMaintenanceDetail,
  listAssignees,
  listCorrectiveAssets,
} from "@/modules/supervisor-mantenimiento/services/maintenanceSupervisionService";
import type {
  AssetOption,
  Assignee,
  SupervisedMaintenance,
} from "@/modules/supervisor-mantenimiento/types/SupervisedMaintenance";
import {
  groupAssignees,
  teamsOf,
} from "@/modules/supervisor-mantenimiento/utils/assigneeGroups";
import { getEmployeeId } from "@/shared/auth/session";
import { PrioritySelector } from "@/shared/components/PrioritySelector";
import { SearchableSelect } from "@/shared/components/SearchableSelect";
import { toPriorityCode, type PriorityCode } from "@/shared/constants/priority";
import { toDateTimeLocal } from "@/shared/utils/dateTimeInput";
import { equipmentLabel } from "@/shared/utils/equipmentLabel";
import { plannedStartProblem } from "@/shared/utils/plannedStart";
import { PlannedStartInputs } from "@/modules/supervisor-mantenimiento/components/PlannedStartInputs";
import { CategoryPicker } from "@/shared/components/CategoryPicker";
import {
  getCategories,
  type MaintCategory,
} from "@/shared/services/categoriesService";
import { correctiveTitle, onlySubcategory } from "@/shared/utils/categoryLabel";

/**
 * «Asignar y programar» en pantalla completa: categoría, prioridad, inicio
 * previsto, equipo de trabajo, responsable y equipo intervenido viajan en un
 * solo avance (CM02).
 */
const MAX_TITLE_LENGTH = 80;

export const CorrectiveAssignPage = () => {
  const navigate = useNavigate();
  const { id = "" } = useParams();
  const detailPath = `/supervisor-mantenimiento/corrective/${id}`;

  const [maintenance, setMaintenance] = useState<SupervisedMaintenance | null>(
    null,
  );
  const [employees, setEmployees] = useState<Assignee[]>([]);
  const [assets, setAssets] = useState<AssetOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [assetsLoading, setAssetsLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [priority, setPriority] = useState<PriorityCode | null>(null);
  const [fecha, setFecha] = useState("");
  const [hora, setHora] = useState("");
  const [teamId, setTeamId] = useState<number | null>(null);
  const [teamTouched, setTeamTouched] = useState(false);
  const [assigneeId, setAssigneeId] = useState<number | null>(null);
  const [assetId, setAssetId] = useState("");
  const [notes, setNotes] = useState("");
  const [categories, setCategories] = useState<MaintCategory[]>([]);
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const [subcategoryId, setSubcategoryId] = useState("");
  const [otherText, setOtherText] = useState("");

  useEffect(() => {
    Promise.all([
      getMaintenanceDetail("corrective", Number(id)),
      listAssignees(),
      getCategories(),
    ])
      .then(([detail, people, categoryList]) => {
        const data = detail.data;
        setMaintenance(data);
        setEmployees(people.data);
        const assignable = groupAssignees(people.data, [getEmployeeId()])
          .flatMap((group) => group.employees)
          .some((employee) => employee.id === data.assignee?.id);
        setCategories(categoryList);
        setCategoryId(data.category?.id ?? null);
        setSubcategoryId(data.subcategory ? String(data.subcategory.id) : "");
        // Con «Otro» el título es lo que escribió quien reportó.
        setOtherText(data.subcategory?.isOther ? (data.subject ?? "") : "");
        setPriority(toPriorityCode(data.priority?.code));
        setFecha(toDateTimeLocal(data.plannedStart).slice(0, 10));
        setHora(toDateTimeLocal(data.plannedStart).slice(11, 16));
        // Un correctivo reabierto vuelve con su responsable: se propone el mismo
        // si sigue siendo asignable (no proveedor ni el propio supervisor).
        setAssigneeId(assignable ? (data.assignee?.id ?? null) : null);
        setAssetId(data.asset ? String(data.asset.id) : "");
      })
      .catch((err) =>
        setError(getApiErrorMessage(err, "No se pudo cargar el correctivo")),
      )
      .finally(() => setLoading(false));

    listCorrectiveAssets(Number(id))
      .then(setAssets)
      .catch(() => setAssets([]))
      .finally(() => setAssetsLoading(false));
  }, [id]);

  // El rol no lee la clase `Team`: los equipos salen de las fichas de empleado
  const teams = useMemo(() => teamsOf(employees), [employees]);

  const selfId = getEmployeeId();
  const groups = useMemo(
    () => groupAssignees(employees, [selfId]),
    [employees, selfId],
  );

  const assetOptions = useMemo(
    () => [
      { value: "", label: "Sin equipo" },
      ...assets.map((asset) => ({
        value: String(asset.id),
        label: equipmentLabel(asset.code, asset.description),
        hint: asset.place ?? undefined,
      })),
    ],
    [assets],
  );

  const category = useMemo(
    () => categories.find((item) => item.id === categoryId) ?? null,
    [categories, categoryId],
  );
  const subcategory =
    category?.subcategories.find((item) => String(item.id) === subcategoryId) ??
    null;
  const subcategoryOptions = useMemo(
    () =>
      (category?.subcategories ?? []).map((item) => ({
        value: String(item.id),
        label: item.name,
        hint: item.isOther ? "Escribirás qué tipo de novedad es" : undefined,
      })),
    [category],
  );
  const title = correctiveTitle(subcategory, otherText);

  const missing = loading
    ? null
    : category === null
      ? "Elige la categoría."
      : subcategory === null
        ? "Elige la subcategoría."
        : subcategory.isOther && !otherText.trim()
          ? "Escribe qué tipo de novedad es."
          : priority === null
            ? "Elige la prioridad."
            : plannedStartProblem(fecha, hora)
              ? plannedStartProblem(fecha, hora)
              : assigneeId === null
                ? "Elige a la persona responsable."
                : null;

  const close = () => navigate(detailPath);

  const handleSubmit = async () => {
    if (!maintenance || missing || assigneeId === null) return;

    try {
      setSaving(true);
      setError(null);
      const response = await assignMaintenance("corrective", maintenance.id, {
        assigneeId,
        ...(teamId !== null ? { teamId } : {}),
        priority: priority ?? undefined,
        categoryId: category?.id,
        subcategoryId: subcategory?.id,
        ...(subcategory?.isOther ? { shortDescription: otherText.trim() } : {}),
        plannedStart: new Date(`${fecha}T${hora}`).toISOString(),
        ...(assetId ? { assetId: Number(assetId) } : {}),
        ...(notes.trim() ? { notes: notes.trim() } : {}),
      });
      navigate(detailPath, {
        replace: true,
        state: {
          banner: `Asignado a ${response.data.assignee?.name ?? "el responsable"}.`,
        },
      });
    } catch (err) {
      setError(getApiErrorMessage(err, "No se pudo guardar la asignación"));
      setSaving(false);
    }
  };

  return (
    <FullScreenForm
      title="Asignar y programar"
      subtitle={
        maintenance
          ? [maintenance.number, title || maintenance.subject]
              .filter(Boolean)
              .join(" · ")
          : null
      }
      onClose={close}
      submitLabel="Asignar"
      submitting={saving}
      canSubmit={!loading && missing === null && maintenance !== null}
      onSubmit={() => void handleSubmit()}
      missing={missing}
      error={error}
    >
      {loading ? (
        <p className="rounded-3xl bg-white p-5 text-sm text-slate-600 shadow-sm">
          Cargando...
        </p>
      ) : maintenance ? (
        <>
          <FormCard>
            <div>
              <p
                id="assignCategory-label"
                className="mb-1.5 block text-sm font-bold text-slate-900"
              >
                Categoría{" "}
                <span className="font-normal text-slate-600">
                  (obligatorio)
                </span>
              </p>
              <CategoryPicker
                variant="compact"
                name="assignCategory"
                categories={categories}
                value={categoryId}
                onChange={(next) => {
                  if (next === categoryId) return;
                  setCategoryId(next);
                  const only = onlySubcategory(
                    categories.find((item) => item.id === next) ?? null,
                  );
                  setSubcategoryId(only ? String(only.id) : "");
                }}
                labelledBy="assignCategory-label"
              />
            </div>

            {onlySubcategory(category) ? null : (
              <FormField
                label="Subcategoría"
                htmlFor="assignSubcategory"
                help={
                  subcategory?.isOther
                    ? undefined
                    : "Viene del reporte. Si la cambias, el título del correctivo también cambia."
                }
              >
                <SearchableSelect
                  id="assignSubcategory"
                  value={subcategoryId}
                  onChange={setSubcategoryId}
                  options={subcategoryOptions}
                  disabled={category === null}
                  placeholder={
                    category
                      ? "Selecciona una subcategoría"
                      : "Elige primero la categoría"
                  }
                  searchPlaceholder="Buscar subcategoría..."
                  emptyMessage="Sin subcategorías"
                />
              </FormField>
            )}

            {subcategory?.isOther ? (
              <FormField
                label="¿Qué tipo de novedad es?"
                htmlFor="assignOther"
                help={`Será el título del correctivo (máx. ${MAX_TITLE_LENGTH} caracteres).`}
              >
                <input
                  id="assignOther"
                  type="text"
                  value={otherText}
                  maxLength={MAX_TITLE_LENGTH}
                  onChange={(event) => setOtherText(event.target.value)}
                  placeholder="Ej.: Puerta del clóset descuadrada"
                  autoComplete="off"
                  className={formInputClass}
                />
              </FormField>
            ) : null}
          </FormCard>

          <FormCard>
            <PrioritySelector value={priority} onChange={setPriority} />

            <FormField
              label="Inicio previsto"
              htmlFor="assignPlannedDate"
              help="Después de asignar ya no se puede cambiar."
            >
              <PlannedStartInputs
                id="assignPlannedDate"
                fecha={fecha}
                hora={hora}
                onFecha={setFecha}
                onHora={setHora}
              />
            </FormField>
          </FormCard>

          <FormCard>
            <FormField
              label="Responsable"
              htmlFor="assignAssignee"
              help="Puedes elegir a cualquier persona de la empresa."
            >
              <select
                id="assignAssignee"
                value={assigneeId ?? ""}
                onChange={(event) => {
                  const next = event.target.value
                    ? Number(event.target.value)
                    : null;
                  setAssigneeId(next);
                  // Se propone su equipo solo si la orden no tiene y no se eligió uno
                  const picked = employees.find((e) => e.id === next);
                  if (!teamTouched && !maintenance.team && picked?.team) {
                    setTeamId(picked.team.id);
                  }
                }}
                className={formInputClass}
              >
                <option value="">Selecciona una persona…</option>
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
            </FormField>

            <FormField
              label="Equipo de trabajo"
              htmlFor="assignTeam"
              note="opcional"
            >
              <select
                id="assignTeam"
                value={teamId ?? ""}
                onChange={(event) => {
                  setTeamTouched(true);
                  setTeamId(
                    event.target.value ? Number(event.target.value) : null,
                  );
                }}
                className={formInputClass}
              >
                <option value="">
                  {maintenance.team
                    ? `Mantener equipo actual (${maintenance.team.name})`
                    : "Mantener equipo actual"}
                </option>
                {teams.map((team) => (
                  <option key={team.id} value={team.id}>
                    {team.name}
                  </option>
                ))}
              </select>
            </FormField>

            {maintenance.assignee ? (
              <p className="flex items-start gap-2 rounded-xl bg-slate-50 p-3.5 text-sm text-slate-700">
                <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                <span>
                  Venía asignado a <strong>{maintenance.assignee.name}</strong>;
                  puedes dejárselo o elegir a otra persona.
                </span>
              </p>
            ) : null}
          </FormCard>

          <FormCard>
            <FormField
              label="Equipo intervenido"
              htmlFor="assignAsset"
              note="opcional"
              help="Si lo eliges, verás sus documentos e historial."
            >
              <SearchableSelect
                id="assignAsset"
                value={assetId}
                onChange={setAssetId}
                options={assetOptions}
                placeholder="Busca por nombre o código"
                searchPlaceholder="Nombre o código del equipo"
                emptyMessage="No hay equipos que coincidan"
                loading={assetsLoading}
                loadingMessage="Cargando equipos..."
              />
            </FormField>
          </FormCard>

          <FormCard>
            <FormField
              label="Nota para el responsable"
              htmlFor="assignNotes"
              note="opcional"
            >
              <textarea
                id="assignNotes"
                rows={3}
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
                placeholder="Ej.: coordinar el ingreso con recepción antes de las 17:00."
                className="w-full resize-none rounded-xl border border-slate-400 bg-white px-3.5 py-3 text-sm text-slate-900 outline-none placeholder:text-slate-500 focus:border-brand focus:ring-4 focus:ring-brand/20"
              />
            </FormField>
          </FormCard>
        </>
      ) : null}
    </FullScreenForm>
  );
};
