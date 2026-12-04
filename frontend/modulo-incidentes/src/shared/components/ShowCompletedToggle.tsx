type Props = {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
};

/** Chip que alterna la visibilidad de lo ya completado (apagado por defecto). */
export const ShowCompletedToggle = ({ checked, onChange, disabled = false }: Props) => (
  <button
    type="button"
    aria-pressed={checked}
    disabled={disabled}
    aria-disabled={disabled}
    onClick={() => onChange(!checked)}
    className={`h-10 shrink-0 rounded-lg px-3 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-50 ${
      checked
        ? "bg-brand/10 text-brand"
        : "bg-slate-100 text-slate-600 hover:bg-slate-200 disabled:hover:bg-slate-100"
    }`}
  >
    Mostrar completadas
  </button>
);
