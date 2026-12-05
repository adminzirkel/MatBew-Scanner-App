import { labelValues } from '../../shared/labelLayout';
import type { Material, Meta } from '../../shared/types';
import type { LabelData } from '../components/LabelView';

/** Beispielmaterial für Vorschauen, solange kein echtes Material gewählt ist. */
export function sampleMaterial(meta: Meta): Material {
  const now = new Date().toISOString();
  return {
    id: 0,
    number: `${meta.settings.numberPrefix}${'42'.padStart(meta.settings.numberDigits, '0')}`,
    code: 'K7Q2M9TXA4',
    name: 'Funkgerät HRT 7000',
    kind: 'single',
    quantity: 1,
    unit: 'EA',
    consumable: false,
    minQuantity: null,
    categoryId: (meta.categories.find((c) => c.name === 'Funkgerät') ?? meta.categories[0])?.id ?? null,
    locationId: meta.locations[0]?.id ?? null,
    vehicleId: meta.vehicles[0]?.id ?? null,
    manufacturer: 'Muster GmbH',
    model: 'HRT 7000',
    serialNumber: 'SN-2025-0815',
    supplyNumber: '5820-12-345-6789',
    inspectionDue: '2027-03-01',
    accessories: {},
    description: 'Handfunkgerät mit Akku und Ladeschale',
    notes: '',
    status: 'active',
    custom: Object.fromEntries(meta.fields.map((f) => [f.key, f.type === 'select' ? f.options[0] ?? '' : f.type === 'checkbox' ? '1' : f.label])),
    hasPhoto: false,
    issuedQty: 0,
    loanedQty: 0,
    reservation: null,
    reservedQty: 0,
    identShared: false,
    labelPrintedAt: null,
    lastSeenAt: null,
    createdAt: now,
    updatedAt: now,
  };
}

export function labelDataFor(material: Material, meta: Meta, photo?: string | null): LabelData {
  return {
    values: labelValues(material, {
      categories: meta.categories,
      locations: meta.locations,
      vehicles: meta.vehicles,
      accessoryTypes: meta.accessoryTypes,
      fields: meta.fields,
      settings: meta.settings,
    }),
    code: material.code,
    photo: photo ?? null,
  };
}
