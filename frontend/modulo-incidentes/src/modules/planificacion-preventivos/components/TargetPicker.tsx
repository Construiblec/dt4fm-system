import { Plus } from "lucide-react";
import { Button, Card, Skeleton } from "@/modules/coordinador/components/ui";
import type { useCandidates } from "../hooks/useCandidates";
import type { TargetType } from "../types";
import { NOUNS } from "../utils/labels";

export const TargetPicker = ({
  title,
  kind,
  groupId,
  picker,
  selected,
  onChange,
}: {
  title: string;
  kind: TargetType;
  groupId: number | null;
  picker: ReturnType<typeof useCandidates>;
  selected: Set<number>;
  onChange: (ids: number[]) => void;
}) => {
  const { candidates, systems, loading } = picker;
  const toggle = (id: number) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    onChange([...next]);
  };

  return (
    <Card
      title={title}
      subtitle={`${selected.size} de ${candidates.length} elegidos`}
      actions={
        candidates.length > 0 ? (
          <>
            <Button
              size="sm"
              onClick={() => onChange(candidates.map((c) => c.id))}
            >
              Marcar todos
            </Button>
            <Button size="sm" onClick={() => onChange([])}>
              Quitar todos
            </Button>
          </>
        ) : null
      }
    >
      {kind === "asset" && !groupId ? (
        <p className="text-sm text-slate-500">
          Elige primero el grupo de equipos.
        </p>
      ) : loading ? (
        <Skeleton rows={3} />
      ) : candidates.length === 0 ? (
        <p className="text-sm text-slate-500">
          No hay {NOUNS[kind].many} para elegir en este edificio.
        </p>
      ) : (
        <div className="space-y-3">
          {systems.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm text-slate-600">
                Agregar los de un sistema:
              </span>
              {systems.map((system) => (
                <Button
                  key={system.id}
                  size="sm"
                  variant="subtle"
                  icon={Plus}
                  onClick={() =>
                    onChange([...new Set([...selected, ...system.ids])])
                  }
                >
                  {system.name} ({system.ids.length})
                </Button>
              ))}
            </div>
          ) : null}
          <ul className="grid gap-1 sm:grid-cols-2 2xl:grid-cols-3">
            {candidates.map((c) => (
              <li key={c.id}>
                <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-2 hover:bg-slate-50">
                  <input
                    type="checkbox"
                    checked={selected.has(c.id)}
                    onChange={() => toggle(c.id)}
                    className="h-5 w-5 accent-brand"
                  />
                  <span className="min-w-0 text-sm">
                    <span className="font-semibold">{c.name}</span>
                    {c.sub ? (
                      <span className="block text-xs text-slate-500">
                        {c.sub}
                      </span>
                    ) : null}
                  </span>
                </label>
              </li>
            ))}
          </ul>
          {kind === "asset" ? (
            <p className="text-xs text-slate-500">
              Se listan los equipos del mismo tipo que los del grupo: todos
              comparten el checklist.
            </p>
          ) : null}
        </div>
      )}
    </Card>
  );
};
