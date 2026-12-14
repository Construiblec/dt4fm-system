import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { RotateCcw } from "lucide-react";
import {
  Button,
  Card,
  Chip,
  Details,
  ErrorState,
  Field,
  InlineAlert,
  PageHeader,
  Skeleton,
  TD,
  TH,
} from "@/modules/coordinador/components/ui";
import { Modal } from "@/modules/coordinador/components/overlays";
import { inputClass } from "@/modules/coordinador/components/uiUtils";
import { getApiErrorMessage } from "@/modules/supervisor-mantenimiento/services/maintenanceSupervisionService";
import {
  formatDayMonthYear,
  formatDayMonthYearTime,
} from "@/shared/utils/dateUtils";
import {
  PLANNING_KEY,
  useExecution,
  usePlan,
  useTeamMembers,
} from "../hooks/usePlanning";
import { PLANS_PATH, planPath } from "../routes";
import {
  cancelExecutionItem,
  retryExecution,
} from "../services/planningService";
import type { ExecutionItem } from "../types";
import { ITEM_STATUS, NOUNS } from "../utils/labels";

const CANCEL_REASONS = [
  "El equipo está fuera de servicio",
  "No hay acceso al lugar",
  "Se hará en otro tramo",
];

const CancelModal = ({
  executionId,
  item,
  onClose,
}: {
  executionId: number;
  item: ExecutionItem;
  onClose: () => void;
}) => {
  const queryClient = useQueryClient();
  const [reason, setReason] = useState(CANCEL_REASONS[0]);
  const [other, setOther] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const text = reason === "other" ? other.trim() : reason;

  const cancel = async () => {
    if (!text) return;
    setSaving(true);
    setError(null);
    try {
      await cancelExecutionItem(executionId, item.id, text);
      await queryClient.invalidateQueries({ queryKey: PLANNING_KEY });
      onClose();
    } catch (err) {
      setError(getApiErrorMessage(err, "No se pudo cancelar el preventivo."));
      setSaving(false);
    }
  };

  return (
    <Modal
      title={`Cancelar ${item.preventive?.number ?? "preventivo"} · ${item.name}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose} disabled={saving}>
            Volver
          </Button>
          <Button
            variant="danger"
            loading={saving}
            disabled={!text}
            onClick={() => void cancel()}
          >
            Cancelar preventivo
          </Button>
        </>
      }
    >
      <Field label="Motivo" htmlFor="cancel-reason" required>
        <select
          id="cancel-reason"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          className={inputClass()}
        >
          {CANCEL_REASONS.map((r) => (
            <option key={r} value={r}>
              {r}
            </option>
          ))}
          <option value="other">Otro motivo</option>
        </select>
      </Field>
      {reason === "other" ? (
        <Field label="¿Cuál?" htmlFor="cancel-other" required>
          <textarea
            id="cancel-other"
            rows={2}
            maxLength={500}
            value={other}
            onChange={(e) => setOther(e.target.value)}
            className={inputClass()}
          />
        </Field>
      ) : null}
      <p>
        Vuelve a quedar pendiente en este tramo: se puede crear otro preventivo
        o, desde el detalle del plan, marcarlo como no ejecutado.
      </p>
      {error ? <InlineAlert tone="error">{error}</InlineAlert> : null}
    </Modal>
  );
};

export const ExecutionPage = () => {
  const id = Number(useParams().id);
  const queryClient = useQueryClient();
  const execution = useExecution(id);
  const plan = usePlan(execution.data?.plan.id ?? 0, !!execution.data);
  const members = useTeamMembers(plan.data?.team?.id);
  const [canceling, setCanceling] = useState<ExecutionItem | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [retryError, setRetryError] = useState<string | null>(null);

  if (execution.isError) {
    return <ErrorState onRetry={() => void execution.refetch()} />;
  }
  if (!execution.data) return <Skeleton rows={6} />;

  const e = execution.data;
  const { summary } = e;
  const failed = summary.failed + summary.interrupted;
  const assignee =
    members.data?.find((m) => m.id === e.assigneeId)?.name ??
    `Persona ${e.assigneeId}`;
  const noun = NOUNS[e.plan.targetType];

  const retry = async () => {
    setRetrying(true);
    setRetryError(null);
    try {
      await retryExecution(e.id);
      await queryClient.invalidateQueries({ queryKey: PLANNING_KEY });
    } catch (err) {
      setRetryError(getApiErrorMessage(err, "No se pudo reintentar."));
    } finally {
      setRetrying(false);
    }
  };

  return (
    <>
      <nav aria-label="Ruta" className="text-sm text-slate-500">
        <Link to={PLANS_PATH} className="text-brand hover:underline">
          Planes preventivos
        </Link>{" "}
        /{" "}
        <Link to={planPath(e.plan.id)} className="text-brand hover:underline">
          {plan.data?.name ?? "Plan"}
        </Link>{" "}
        / Preventivos creados
      </nav>

      <PageHeader
        title={`Preventivos creados el ${formatDayMonthYear(e.createdAt)}`}
        subtitle={`Fecha límite ${formatDayMonthYear(e.periodEnd)}`}
      />

      <Card>
        <Details
          items={[
            { label: "Responsable", value: assignee },
            {
              label: "Inicio previsto",
              value: formatDayMonthYearTime(e.plannedStart),
            },
            {
              label: "Creados por",
              value: `${e.createdBy} · ${formatDayMonthYearTime(e.createdAt)}`,
            },
            { label: "Notas para el técnico", value: e.notes },
          ]}
        />
      </Card>

      {e.status === "running" ? (
        <InlineAlert tone="progress">
          Creando preventivos: {summary.assigned + summary.duplicate} de{" "}
          {summary.total} listos. Esta página se actualiza sola.
        </InlineAlert>
      ) : e.status === "done" ? (
        <InlineAlert tone="success">
          Listo: {summary.assigned}{" "}
          {summary.assigned === 1 ? "creado" : "creados"}
          {summary.duplicate
            ? ` · ${summary.duplicate} ya tenían preventivo en este tramo`
            : ""}
          .
        </InlineAlert>
      ) : (
        <InlineAlert
          tone="warning"
          title={`${summary.assigned} de ${summary.total} preventivos creados`}
          action={
            failed > 0 ? (
              <Button
                variant="primary"
                icon={RotateCcw}
                loading={retrying}
                onClick={() => void retry()}
              >
                Reintentar los que fallaron ({failed})
              </Button>
            ) : null
          }
        >
          {e.error ??
            `${failed} no se pudieron crear. Reintentarlos no repite los que ya están creados.`}
        </InlineAlert>
      )}
      {retryError ? <InlineAlert tone="error">{retryError}</InlineAlert> : null}

      <Card bodyClass="">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-sm">
            <thead className="border-b border-slate-100 bg-slate-50">
              <tr>
                <th scope="col" className={TH}>
                  {noun.one[0].toUpperCase() + noun.one.slice(1)}
                </th>
                <th scope="col" className={TH}>
                  Estado
                </th>
                <th scope="col" className={TH}>
                  Preventivo
                </th>
                <th scope="col" className={TH}>
                  Detalle
                </th>
                <th scope="col" className={TH}>
                  <span className="sr-only">Acciones</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {e.items.map((item) => (
                <tr key={item.id}>
                  <th scope="row" className={`${TD} text-left font-semibold`}>
                    {item.name}
                  </th>
                  <td className={TD}>
                    <Chip tone={ITEM_STATUS[item.status].tone}>
                      {ITEM_STATUS[item.status].label}
                    </Chip>
                  </td>
                  <td className={`${TD} tabular-nums text-slate-700`}>
                    {item.preventive?.number ?? "—"}
                  </td>
                  <td className={`${TD} text-slate-700`}>
                    {item.error ??
                      (item.status === "assigned"
                        ? `Asignado a ${assignee}`
                        : "")}
                  </td>
                  <td className={`${TD} text-right`}>
                    {item.status === "assigned" && item.preventive ? (
                      <Button size="sm" onClick={() => setCanceling(item)}>
                        Cancelar
                      </Button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      <p className="text-xs text-slate-500">
        Solo se puede cancelar un preventivo mientras el técnico no lo haya
        empezado.
      </p>

      {canceling ? (
        <CancelModal
          executionId={e.id}
          item={canceling}
          onClose={() => setCanceling(null)}
        />
      ) : null}
    </>
  );
};
