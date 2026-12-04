/** Gliederung des Bestandsnachweises nach Kategorie, Fahrzeug oder Lagerort. */
import { materialIdent } from '../../shared/materialInfo';
import type { Material, Meta } from '../../shared/types';

export type StockGrouping = 'category' | 'vehicle' | 'location';

export const STOCK_GROUPINGS: { value: StockGrouping; label: string; empty: string }[] = [
  { value: 'category', label: 'Kategorie', empty: 'Ohne Kategorie' },
  { value: 'vehicle', label: 'Fahrzeug', empty: 'Ohne Fahrzeug' },
  { value: 'location', label: 'Lagerort', empty: 'Ohne Lagerort' },
];

export interface StockGroup {
  name: string;
  materials: Material[];
}

/** Material in Gruppen (alphabetisch, „Ohne …“ zuletzt), innerhalb nach Bezeichnung und Kennung. */
export function groupStock(materials: Material[], grouping: StockGrouping, meta: Pick<Meta, 'categories' | 'vehicles' | 'locations'>): StockGroup[] {
  const names = new Map<number, string>(
    (grouping === 'category' ? meta.categories : grouping === 'vehicle' ? meta.vehicles : meta.locations).map((x) => [x.id, x.name]),
  );
  const key = (m: Material) => (grouping === 'category' ? m.categoryId : grouping === 'vehicle' ? m.vehicleId : m.locationId);
  const empty = STOCK_GROUPINGS.find((g) => g.value === grouping)!.empty;
  const groups = new Map<string, Material[]>();
  for (const m of materials) {
    const id = key(m);
    const name = (id && names.get(id)) || empty;
    groups.set(name, [...(groups.get(name) ?? []), m]);
  }
  return [...groups.entries()]
    .map(([name, list]) => ({
      name,
      materials: list.sort((a, b) => a.name.localeCompare(b.name, 'de') || materialIdent(a).localeCompare(materialIdent(b), 'de', { numeric: true })),
    }))
    .sort((a, b) => (a.name === empty ? 1 : b.name === empty ? -1 : a.name.localeCompare(b.name, 'de')));
}

