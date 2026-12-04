import { describe, expect, it } from 'vitest';
import type { Material } from '../../shared/types';
import { groupStock } from './stockGroups';

const material = (id: number, name: string, patch: Partial<Material> = {}): Material =>
  ({ id, name, number: `M-${id}`, serialNumber: '', supplyNumber: '', categoryId: null, vehicleId: null, locationId: null, ...patch }) as Material;

describe('Bestandsnachweis', () => {
  const meta = {
    categories: [{ id: 1, name: 'Funkgerät', color: '#000' }],
    vehicles: [
      { id: 7, name: 'Y-200', note: '' },
      { id: 8, name: 'Y-100', note: '' },
    ],
    locations: [],
  };
  const list = [
    material(1, 'Handfunkgerät', { categoryId: 1, vehicleId: 7, serialNumber: 'FNR-10' }),
    material(2, 'Handfunkgerät', { categoryId: 1, vehicleId: 8, serialNumber: 'FNR-9' }),
    material(3, 'Antenne', { categoryId: 1 }),
    material(4, 'Stirnlampe', { vehicleId: 8 }),
  ];

  it('gliedert alphabetisch, „Ohne …“ zuletzt, innerhalb nach Bezeichnung und Kennung', () => {
    expect(groupStock(list, 'category', meta).map((g) => [g.name, g.materials.map((m) => m.id)])).toEqual([
      ['Funkgerät', [3, 2, 1]],
      ['Ohne Kategorie', [4]],
    ]);
    expect(groupStock(list, 'vehicle', meta).map((g) => [g.name, g.materials.map((m) => m.id)])).toEqual([
      ['Y-100', [2, 4]],
      ['Y-200', [1]],
      ['Ohne Fahrzeug', [3]],
    ]);
    expect(groupStock(list, 'location', meta).map((g) => g.name)).toEqual(['Ohne Lagerort']);
  });
});
