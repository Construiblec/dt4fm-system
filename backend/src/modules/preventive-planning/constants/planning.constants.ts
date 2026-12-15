import {
  CHECKLIST_FIELD_TYPES,
  type ChecklistFieldKind,
} from '../../preventive-maintenance/constants/checklist.constants';
import type { PreventiveTargetType } from '../../preventive-maintenance/utils/preventive-target.util';

/** Tipos de actividad que se pueden elegir al armar un checklist. */
export const ACTIVITY_TYPES: {
  kind: ChecklistFieldKind;
  typeId: number;
  label: string;
}[] = [
  {
    kind: 'posneg',
    typeId: CHECKLIST_FIELD_TYPES.POS_NEG,
    label: 'Correcto / Incorrecto',
  },
  {
    kind: 'flag',
    typeId: CHECKLIST_FIELD_TYPES.FLAG,
    label: 'Hecho / Pendiente',
  },
  { kind: 'text', typeId: CHECKLIST_FIELD_TYPES.TEXT, label: 'Texto' },
  { kind: 'number', typeId: CHECKLIST_FIELD_TYPES.NUMBER, label: 'Número' },
];

/** Tipo de activo o espacio tal como va en la URL. */
export const TARGET_TYPE_BY_PATH: Record<string, PreventiveTargetType> = {
  asset: 'asset',
  unit: 'unit',
  'common-area': 'common_area',
};

/** Sin fecha de fin, los tramos se muestran hasta un año después de hoy. */
export const OPEN_PLAN_HORIZON_MONTHS = 12;

/** Planes cuyo avance se calcula a la vez en el listado. */
export const PLAN_READ_CONCURRENCY = 4;

/**
 * `Forewarn` y `Duration` son obligatorios en `PrevMaintConfig`: openMAINT los
 * usa para calcular `FirstExpExecDate` y `FirstOpeningDate`, que la app no lee.
 * shortcut: valores fijos sin contrastar con los planes del clon; ajustarlos si
 * el VPS muestra otras unidades o valores.
 */
export const PLAN_FOREWARN = 0;
export const PLAN_DURATION = 1;
