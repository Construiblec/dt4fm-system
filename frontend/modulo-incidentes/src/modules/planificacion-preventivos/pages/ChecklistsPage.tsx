import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Pencil, Plus, Trash2 } from "lucide-react";
import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  Field,
  InlineAlert,
  PageHeader,
  Skeleton,
  TD,
  TH,
} from "@/modules/coordinador/components/ui";
import { cx, inputClass } from "@/modules/coordinador/components/uiUtils";
import { getApiErrorMessage } from "@/modules/supervisor-mantenimiento/services/maintenanceSupervisionService";
import {
  PLANNING_KEY,
  useChecklist,
  useChecklists,
} from "../hooks/usePlanning";
import { createChecklist, updateChecklist } from "../services/planningService";
import type { ActivityKind, ChecklistDetail } from "../types";
import { ACTIVITY_KINDS, kindLabel } from "../utils/labels";

/** `fixed`: el tipo actual, que la app no crea; con `kind` vacío se conserva. */
type Row = {
  key: number;
  id?: number;
  name: string;
  kind: ActivityKind | "";
  fixed?: string;
};

const isCreatable = (kind: string | null): kind is ActivityKind =>
  kind !== null && kind in ACTIVITY_KINDS;

let nextKey = 0;
const row = (over: Partial<Row> = {}): Row => ({
  key: ++nextKey,
  name: "",
  kind: "posneg",
  ...over,
});

const ChecklistEditor = ({
  initial,
  onSaved,
  onCancel,
}: {
  initial?: ChecklistDetail;
  onSaved: (id: number) => void;
  onCancel: () => void;
}) => {
  const queryClient = useQueryClient();
  const [name, setName] = useState(initial?.name ?? "");
  const [rows, setRows] = useState<Row[]>(() =>
    initial
      ? initial.activities.map((a) =>
          isCreatable(a.kind)
            ? row({ id: a.id, name: a.name, kind: a.kind })
            : row({
                id: a.id,
                name: a.name,
                kind: "",
                fixed: kindLabel(a.kind),
              }),
        )
      : [row()],
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tried, setTried] = useState(false);

  const invalid =
    !name.trim() ||
    rows.length === 0 ||
    rows.some((r) => !r.name.trim() || (!r.kind && !r.fixed));

  const update = (key: number, patch: Partial<Row>) =>
    setRows((list) =>
      list.map((r) => (r.key === key ? { ...r, ...patch } : r)),
    );

  const move = (index: number, by: number) =>
    setRows((list) => {
      const next = [...list];
      [next[index], next[index + by]] = [next[index + by], next[index]];
      return next;
    });

  const save = async () => {
    setTried(true);
    if (invalid) return;
    setSaving(true);
    setError(null);
    const data = {
      name: name.trim(),
      activities: rows.map((r) => ({
        ...(r.id ? { id: r.id } : {}),
        name: r.name.trim(),
        ...(r.kind ? { kind: r.kind } : {}),
      })),
    };
    try {
      const saved = initial
        ? await updateChecklist(initial.id, data)
        : await createChecklist(data);
      await queryClient.invalidateQueries({ queryKey: PLANNING_KEY });
      onSaved(saved.id);
    } catch (err) {
      setError(getApiErrorMessage(err, "No se pudo guardar el checklist."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <Field
        label="Nombre"
        htmlFor="checklist-name"
        required
        error={tried && !name.trim() ? "Escribe un nombre." : null}
      >
        <input
          id="checklist-name"
          value={name}
          maxLength={100}
          onChange={(e) => setName(e.target.value)}
          placeholder="Ej. Generador · revisión mensual"
          className={inputClass(tried && !name.trim())}
        />
      </Field>

      <div className="space-y-2">
        <p className="text-sm font-semibold text-slate-700">
          Actividades, en el orden en que se hacen
        </p>
        <ol className="space-y-2">
          {rows.map((r, index) => (
            <li key={r.key} className="flex flex-wrap items-center gap-2">
              <span className="w-6 text-right text-sm font-semibold tabular-nums text-slate-500">
                {index + 1}
              </span>
              <input
                aria-label={`Actividad ${index + 1}`}
                value={r.name}
                maxLength={250}
                onChange={(e) => update(r.key, { name: e.target.value })}
                placeholder="Qué hay que hacer"
                className={cx(
                  inputClass(tried && !r.name.trim()),
                  "min-w-0 flex-1 basis-48",
                )}
              />
              <select
                aria-label={`Tipo de respuesta de la actividad ${index + 1}`}
                value={r.kind}
                onChange={(e) =>
                  update(r.key, { kind: e.target.value as ActivityKind })
                }
                className={cx(inputClass(tried && !r.kind && !r.fixed), "w-60")}
              >
                {r.fixed ? (
                  <option value="">{r.fixed} (se conserva)</option>
                ) : r.kind === "" ? (
                  <option value="">Elige un tipo</option>
                ) : null}
                {Object.entries(ACTIVITY_KINDS).map(([kind, label]) => (
                  <option key={kind} value={kind}>
                    {label}
                  </option>
                ))}
              </select>
              <span className="flex gap-1">
                <Button
                  size="sm"
                  variant="ghost"
                  icon={ArrowUp}
                  aria-label={`Subir la actividad ${index + 1}`}
                  disabled={index === 0}
                  onClick={() => move(index, -1)}
                />
                <Button
                  size="sm"
                  variant="ghost"
                  icon={ArrowDown}
                  aria-label={`Bajar la actividad ${index + 1}`}
                  disabled={index === rows.length - 1}
                  onClick={() => move(index, 1)}
                />
                <Button
                  size="sm"
                  variant="ghost"
                  icon={Trash2}
                  aria-label={`Quitar la actividad ${index + 1}`}
                  disabled={rows.length === 1}
                  onClick={() =>
                    setRows((list) => list.filter((x) => x.key !== r.key))
                  }
                />
              </span>
            </li>
          ))}
        </ol>
        <Button
          size="sm"
          icon={Plus}
          onClick={() => setRows((list) => [...list, row()])}
        >
          Agregar actividad
        </Button>
      </div>

      {initial ? (
        <InlineAlert tone="neutral">
          Los cambios valen para los preventivos que aún no se han asignado. Los
          ya asignados conservan sus actividades.
        </InlineAlert>
      ) : null}
      {tried && invalid ? (
        <InlineAlert tone="warning">
          Cada actividad necesita su texto y su tipo de respuesta.
        </InlineAlert>
      ) : null}
      {error ? <InlineAlert tone="error">{error}</InlineAlert> : null}

      <div className="flex flex-wrap justify-end gap-2">
        <Button onClick={onCancel} disabled={saving}>
          Cancelar
        </Button>
        <Button variant="primary" loading={saving} onClick={() => void save()}>
          Guardar checklist
        </Button>
      </div>
    </div>
  );
};

export const ChecklistsPage = () => {
  const [params, setParams] = useSearchParams();
  const checklists = useChecklists();
  const [selected, setSelected] = useState<number | null>(null);
  const [mode, setMode] = useState<"view" | "edit" | "new">(() =>
    params.get("nuevo") ? "new" : "view",
  );
  const detail = useChecklist(selected);

  const openNew = () => {
    setSelected(null);
    setMode("new");
  };
  const close = () => {
    setMode("view");
    if (params.get("nuevo")) setParams({});
  };

  return (
    <>
      <PageHeader
        title="Checklists"
        subtitle="Las actividades que el técnico marca en cada preventivo. Un mismo checklist sirve para varios planes."
        actions={
          <Button variant="primary" icon={Plus} onClick={openNew}>
            Nuevo checklist
          </Button>
        }
      />

      <div
        className={cx(
          "grid items-start gap-6",
          mode === "view"
            ? "xl:grid-cols-[minmax(0,1fr)_32rem]"
            : "xl:grid-cols-[minmax(0,1fr)_44rem]",
        )}
      >
        <Card bodyClass="">
          {checklists.isError ? (
            <ErrorState onRetry={() => void checklists.refetch()} />
          ) : !checklists.data ? (
            <Skeleton />
          ) : checklists.data.length === 0 ? (
            <EmptyState title="Aún no hay checklists" />
          ) : (
            <table className="w-full text-sm">
              <thead className="border-b border-slate-100 bg-slate-50">
                <tr>
                  <th scope="col" className={TH}>
                    Checklist
                  </th>
                  <th scope="col" className={TH}>
                    Actividades
                  </th>
                  <th scope="col" className={TH}>
                    <span className="sr-only">Acciones</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {checklists.data.map((c) => (
                  <tr
                    key={c.id}
                    className={c.id === selected ? "bg-brand/5" : undefined}
                  >
                    <th scope="row" className={`${TD} text-left font-semibold`}>
                      {c.name}
                    </th>
                    <td className={`${TD} tabular-nums`}>{c.activityCount}</td>
                    <td className={`${TD} text-right`}>
                      <Button
                        size="sm"
                        onClick={() => {
                          setSelected(c.id);
                          setMode("view");
                        }}
                      >
                        Ver
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>

        <Card
          title={
            mode === "new"
              ? "Nuevo checklist"
              : mode === "edit"
                ? "Editar checklist"
                : (detail.data?.name ?? "Checklist")
          }
          actions={
            mode === "view" && detail.data ? (
              <Button size="sm" icon={Pencil} onClick={() => setMode("edit")}>
                Editar
              </Button>
            ) : null
          }
        >
          {mode === "new" ? (
            <ChecklistEditor
              key="new"
              onSaved={(id) => {
                setSelected(id);
                close();
              }}
              onCancel={close}
            />
          ) : selected === null ? (
            <p className="text-sm text-slate-500">
              Elige un checklist para ver sus actividades.
            </p>
          ) : detail.isError ? (
            <ErrorState onRetry={() => void detail.refetch()} />
          ) : !detail.data ? (
            <Skeleton rows={3} />
          ) : mode === "edit" ? (
            <ChecklistEditor
              key={`edit-${detail.data.id}`}
              initial={detail.data}
              onSaved={() => setMode("view")}
              onCancel={() => setMode("view")}
            />
          ) : (
            <ol className="space-y-2">
              {detail.data.activities.map((a, index) => (
                <li key={a.id} className="flex gap-3 text-sm">
                  <span className="w-6 text-right font-semibold tabular-nums text-slate-500">
                    {index + 1}
                  </span>
                  <span className="flex-1">{a.name}</span>
                  <span className="text-slate-500">{kindLabel(a.kind)}</span>
                </li>
              ))}
            </ol>
          )}
        </Card>
      </div>
    </>
  );
};
