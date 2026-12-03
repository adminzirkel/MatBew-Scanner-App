/**
 * Auswahl des mitgegebenen Zubehörs einer Zeile, z. B. „2 FSP“. Je Zubehörart eine kleine Auswahl
 * von 0 bis zur Anzahl am Gerät.
 */
import type { LineAccessory } from '../../shared/types';

export interface AccessoryOption {
  typeId: number;
  short: string;
  name: string;
  /** Höchstens wählbar (Anzahl am Gerät). */
  max: number;
  /** Untergrenze, z. B. bereits zurückgegebenes Zubehör. */
  min?: number;
}

export function AccessoryPicker({
  options,
  value,
  onChange,
  label,
  disabled,
}: {
  options: AccessoryOption[];
  value: Record<number, number>;
  onChange: (typeId: number, qty: number) => void;
  /** Für Bildschirmleser, z. B. „Zeile 3“. */
  label: string;
  disabled?: boolean;
}) {
  if (!options.length) return null;
  return (
    <span className="acc-picker">
      {options.map((o) => {
        const current = Math.min(value[o.typeId] ?? 0, Math.max(o.max, value[o.typeId] ?? 0));
        const values: number[] = [];
        for (let n = o.min ?? 0; n <= Math.max(o.max, current); n++) values.push(n);
        return (
          <select
            key={o.typeId}
            className="select-sm"
            value={current}
            disabled={disabled}
            onChange={(e) => onChange(o.typeId, Number(e.target.value))}
            aria-label={`${o.short} ${label}`}
            title={`${o.name}: höchstens ${o.max} (am Gerät)`}
            data-accessory={o.short}
          >
            {values.map((n) => (
              <option key={n} value={n}>
                {n} {o.short}
              </option>
            ))}
          </select>
        );
      })}
    </span>
  );
}

/** Zubehör als Text, z. B. „2 FSP“ (ohne Nullen). */
export function accessoryLabel(list: Pick<LineAccessory, 'qty' | 'short'>[]): string {
  return list
    .filter((a) => a.qty > 0)
    .map((a) => `${a.qty} ${a.short}`)
    .join(', ');
}
