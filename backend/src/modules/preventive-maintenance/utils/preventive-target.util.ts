/** Campos del preventivo que dicen sobre qué se ejecuta. */
export type PreventiveTargetFields = {
  Asset?: number | null;
  _Asset_description?: string | null;
  Unit?: number | null;
  _Unit_description?: string | null;
  CommonArea?: number | null;
  _CommonArea_description?: string | null;
  CISubset?: number | null;
  _CISubset_description?: string | null;
  CI?: number | null;
  _CI_description?: string | null;
};

export type PreventiveTargetType = 'asset' | 'unit' | 'common_area';

export type PreventiveEquipment = {
  /** Atributo de openMAINT que enlaza el equipo; sirve para filtrar. */
  attr: 'Asset' | 'Unit' | 'CommonArea' | 'CISubset' | 'CI';
  id: number;
  name: string | null;
  /** `null` cuando el preventivo cubre un grupo entero, no un activo o espacio. */
  type: PreventiveTargetType | null;
};

/** Activo o espacio del preventivo; `null` en los planes sobre un grupo entero. */
export const preventiveTarget = (
  card: PreventiveTargetFields,
): PreventiveEquipment | null => {
  if (card.Asset != null) {
    return {
      attr: 'Asset',
      type: 'asset',
      id: card.Asset,
      name: card._Asset_description ?? null,
    };
  }
  if (card.Unit != null) {
    return {
      attr: 'Unit',
      type: 'unit',
      id: card.Unit,
      name: card._Unit_description ?? null,
    };
  }
  if (card.CommonArea != null) {
    return {
      attr: 'CommonArea',
      type: 'common_area',
      id: card.CommonArea,
      name: card._CommonArea_description ?? null,
    };
  }
  return null;
};

/** Lo que se muestra como equipo: el activo o espacio, si no el grupo y por último el CI. */
export const preventiveEquipment = (
  card: PreventiveTargetFields,
): PreventiveEquipment | null => {
  const target = preventiveTarget(card);
  if (target) {
    return target;
  }
  if (card.CISubset != null) {
    return {
      attr: 'CISubset',
      type: null,
      id: card.CISubset,
      name: card._CISubset_description ?? null,
    };
  }
  if (card.CI != null) {
    return {
      attr: 'CI',
      type: null,
      id: card.CI,
      name: card._CI_description ?? null,
    };
  }
  return null;
};

export const preventiveEquipmentName = (
  card: PreventiveTargetFields,
): string | null => preventiveEquipment(card)?.name ?? null;
