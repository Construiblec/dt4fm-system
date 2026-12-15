import {
  preventiveEquipment,
  preventiveEquipmentName,
  preventiveTarget,
} from './preventive-target.util';

const group = { CISubset: 595444, _CISubset_description: 'Republica - Ducha' };

describe('preventive-target.util', () => {
  it('prefiere el activo al grupo del plan', () => {
    const card = {
      ...group,
      Asset: 594349,
      _Asset_description: 'Colector solar : H5-2',
    };

    expect(preventiveTarget(card)).toEqual({
      attr: 'Asset',
      type: 'asset',
      id: 594349,
      name: 'Colector solar : H5-2',
    });
    expect(preventiveEquipmentName(card)).toBe('Colector solar : H5-2');
  });

  it('reconoce la unidad y el área común', () => {
    expect(
      preventiveTarget({
        ...group,
        Unit: 654953,
        _Unit_description: 'R305 - Estudio 05',
      }),
    ).toMatchObject({ attr: 'Unit', type: 'unit', id: 654953 });
    expect(
      preventiveTarget({
        ...group,
        CommonArea: 77,
        _CommonArea_description: 'Lobby',
      }),
    ).toMatchObject({ attr: 'CommonArea', type: 'common_area', id: 77 });
  });

  it('en un plan sobre todo el grupo devuelve el grupo, y si no hay, el CI', () => {
    expect(preventiveTarget(group)).toBeNull();
    expect(preventiveEquipment(group)).toEqual({
      attr: 'CISubset',
      type: null,
      id: 595444,
      name: 'Republica - Ducha',
    });
    expect(
      preventiveEquipment({ CI: 10, _CI_description: 'Bomba' }),
    ).toMatchObject({ attr: 'CI', id: 10, name: 'Bomba' });
  });

  it('sin equipo devuelve null', () => {
    expect(preventiveEquipment({})).toBeNull();
    expect(preventiveEquipmentName({ Asset: null, CISubset: null })).toBeNull();
  });
});
