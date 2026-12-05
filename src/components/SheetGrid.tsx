/**
 * Bearbeitbare Zeilen der Ausgabeliste – bedienbar wie eine Tabellenkalkulation:
 * - Zelle anklicken und tippen, Enter springt in die Zeile darunter, Esc verwirft.
 * - Ausfüllkästchen unten rechts in der aktiven Zelle: ziehen übernimmt den Wert in die
 *   überstrichenen Zeilen, Doppelklick füllt bis zur letzten Zeile.
 * - Strg+D übernimmt den Wert aus der Zeile darüber.
 * - Zeilen markieren (Umschalt für Bereiche) und Empfänger oder Datum für alle markierten setzen.
 */
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { formatDate } from '../lib/format';
import { Icon } from './Icons';

export type GridField = 'quantity' | 'sheetName' | 'sheetNumber' | 'recipient' | 'sheetDate';

export interface GridRow {
  key: number;
  quantity: number;
  unit: string;
  /** Menge änderbar (nur Mengenartikel). */
  quantityEditable: boolean;
  /** Datum änderbar (bei Vormerkungen steht der Ausgabetag fest). */
  dateEditable?: boolean;
  sheetName: string;
  sheetNumber: string;
  recipient: string;
  sheetDate: string;
  /** Zusatzzeile unter der Bezeichnung (Kennung, Verfügbarkeit …). */
  sub?: ReactNode;
  /** Zelle „Zubehör“ (z. B. Auswahl der FSP); undefined = kein Zubehör möglich. */
  accessories?: ReactNode;
  status?: ReactNode;
  actions?: ReactNode;
}

export interface GridChange {
  key: number;
  field: GridField;
  value: string;
}

const FIELDS: GridField[] = ['quantity', 'sheetName', 'sheetNumber', 'recipient', 'sheetDate'];
/** Leihe: ein Entleiher für die ganze Liste, deshalb keine Empfängerspalte. */
const LOAN_FIELDS: GridField[] = ['quantity', 'sheetName', 'sheetNumber', 'sheetDate'];
const SUGGESTIONS_ID = 'recipient-suggestions';

const qtyText = (n: number) => String(n).replace('.', ',');
const cellValue = (row: GridRow, field: GridField) => (field === 'quantity' ? qtyText(row.quantity) : row[field]);
const fieldEditable = (row: GridRow, field: GridField) =>
  field === 'quantity' ? row.quantityEditable : field === 'sheetDate' ? row.dateEditable !== false : true;

interface FillState {
  from: number;
  to: number;
  field: GridField;
  value: string;
}

export function SheetGrid({
  rows,
  editable,
  onChange,
  suggestions,
  showStatus,
  selectionActions,
  loan = false,
  hideDate = false,
}: {
  rows: GridRow[];
  editable: boolean;
  onChange: (changes: GridChange[]) => void;
  suggestions: string[];
  showStatus?: boolean;
  /** Leihe: ohne Empfängerspalte (Entleiher steht oben). */
  loan?: boolean;
  /** Ohne Datumsspalte (bei der Ausgabe gilt für alle Zeilen „Ausgabe am“). */
  hideDate?: boolean;
  /** Weitere Aktionen für markierte Zeilen (z. B. entfernen). */
  selectionActions?: (keys: number[], clear: () => void) => ReactNode;
}) {
  const table = useRef<HTMLTableElement>(null);
  const [active, setActive] = useState<{ row: number; field: GridField } | null>(null);
  const [fill, setFill] = useState<FillState | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const lastClicked = useRef<number | null>(null);
  const rowsRef = useRef(rows);
  rowsRef.current = rows;

  // Markierung bereinigen, wenn Zeilen wegfallen
  useEffect(() => {
    setSelected((s) => {
      const keys = new Set(rows.map((r) => r.key));
      const next = new Set([...s].filter((k) => keys.has(k)));
      return next.size === s.size ? s : next;
    });
  }, [rows]);

  const emit = (changes: GridChange[]) => {
    const current = rowsRef.current;
    const real = changes.filter((c) => {
      const row = current.find((r) => r.key === c.key);
      return row && fieldEditable(row, c.field) && cellValue(row, c.field) !== c.value;
    });
    if (real.length) onChange(real);
  };

  const focusCell = (row: number, field: GridField) => {
    const el = table.current?.querySelector<HTMLInputElement>(`input[data-row="${row}"][data-field="${field}"]`);
    if (el) {
      el.focus();
      el.select?.();
    }
  };

  const applyRange = (from: number, to: number, field: GridField, value: string) => {
    const [a, b] = from <= to ? [from, to] : [to, from];
    emit(rowsRef.current.slice(a, b + 1).map((r) => ({ key: r.key, field, value })));
  };

  const startFill = (e: ReactPointerEvent, row: number, field: GridField, value: string) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const state: FillState = { from: row, to: row, field, value };
    setFill(state);
    const move = (ev: PointerEvent) => {
      const tr = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('tr[data-row]');
      if (tr && table.current?.contains(tr)) {
        state.to = Number(tr.getAttribute('data-row'));
        setFill({ ...state });
      }
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setFill(null);
      applyRange(state.from, state.to, state.field, state.value);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const toggle = (index: number, key: number, shift: boolean) => {
    setSelected((s) => {
      const next = new Set(s);
      if (shift && lastClicked.current !== null) {
        const [a, b] = lastClicked.current <= index ? [lastClicked.current, index] : [index, lastClicked.current];
        for (const r of rowsRef.current.slice(a, b + 1)) next.add(r.key);
      } else if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
    lastClicked.current = index;
  };

  const fields = (loan ? LOAN_FIELDS : FIELDS).filter((f) => !(hideDate && f === 'sheetDate'));
  const inFill = (row: number, field: GridField) =>
    fill !== null && fill.field === field && row >= Math.min(fill.from, fill.to) && row <= Math.max(fill.from, fill.to);

  const selectedKeys = rows.filter((r) => selected.has(r.key)).map((r) => r.key);
  const withAccessories = rows.some((r) => r.accessories !== undefined);
  const clearSelection = () => setSelected(new Set());

  return (
    <div className="sheet-grid-wrap">
      {editable && selectedKeys.length > 0 && (
        <SelectionBar
          count={selectedKeys.length}
          suggestionsId={SUGGESTIONS_ID}
          withRecipient={!loan}
          withDate={!hideDate}
          onApply={(field, value) => emit(selectedKeys.map((key) => ({ key, field, value })))}
          onClear={clearSelection}
        >
          {selectionActions?.(selectedKeys, clearSelection)}
        </SelectionBar>
      )}
      {!loan && (
        <datalist id={SUGGESTIONS_ID}>
          {[...new Set([...rows.map((r) => r.recipient).filter(Boolean), ...suggestions])].map((s) => (
            <option key={s} value={s} />
          ))}
        </datalist>
      )}
      <table ref={table} className={`table sheet-grid ${fill ? 'filling' : ''}`}>
        <thead>
          <tr>
            {editable && (
              <th className="check-col">
                <input
                  type="checkbox"
                  aria-label="Alle Zeilen markieren"
                  checked={rows.length > 0 && selectedKeys.length === rows.length}
                  onChange={(e) => setSelected(e.target.checked ? new Set(rows.map((r) => r.key)) : new Set())}
                />
              </th>
            )}
            <th className="num col-qty">Menge</th>
            <th>Artikelbezeichnung</th>
            <th>Versorgungsnummer</th>
            {withAccessories && <th className="col-acc">Zubehör</th>}
            {!loan && <th>Empfänger (Dienstgrad, Name)</th>}
            {!hideDate && <th className="col-date">{loan ? 'Leihdatum' : 'Ausgabe'}</th>}
            {showStatus && <th>Status</th>}
            {editable && <th className="col-actions" />}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={row.key} data-row={i} className={selected.has(row.key) ? 'selected' : ''}>
              {editable && (
                <td className="check-col">
                  <input
                    type="checkbox"
                    aria-label={`Zeile ${i + 1} markieren`}
                    checked={selected.has(row.key)}
                    onChange={() => undefined}
                    onClick={(e) => toggle(i, row.key, e.shiftKey)}
                  />
                </td>
              )}
              {fields.flatMap((field) => [
                <Cell
                  key={field}
                  row={row}
                  index={i}
                  field={field}
                  editable={editable && fieldEditable(row, field)}
                  active={active?.row === i && active.field === field}
                  highlighted={inFill(i, field)}
                  onFocus={() => setActive({ row: i, field })}
                  onBlur={() => setActive((a) => (a?.row === i && a.field === field ? null : a))}
                  onCommit={(value) => emit([{ key: row.key, field, value }])}
                  onNext={() => focusCell(i + 1, field)}
                  onCopyAbove={() => (i > 0 ? cellValue(rows[i - 1]!, field) : null)}
                  onStartFill={(e, value) => startFill(e, i, field, value)}
                  onFillToEnd={(value) => applyRange(i, rows.length - 1, field, value)}
                />,
                // Zubehör steht direkt hinter der Versorgungsnummer
                ...(field === 'sheetNumber' && withAccessories
                  ? [
                      <td key="acc" className="grid-cell grid-acc">
                        {row.accessories ?? null}
                      </td>,
                    ]
                  : []),
              ])}
              {showStatus && <td>{row.status}</td>}
              {editable && <td className="col-actions">{row.actions}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Cell({
  row,
  index,
  field,
  editable,
  active,
  highlighted,
  onFocus,
  onBlur,
  onCommit,
  onNext,
  onCopyAbove,
  onStartFill,
  onFillToEnd,
}: {
  row: GridRow;
  index: number;
  field: GridField;
  editable: boolean;
  active: boolean;
  highlighted: boolean;
  onFocus: () => void;
  onBlur: () => void;
  onCommit: (value: string) => void;
  onNext: () => void;
  onCopyAbove: () => string | null;
  onStartFill: (e: ReactPointerEvent, value: string) => void;
  onFillToEnd: (value: string) => void;
}) {
  const value = cellValue(row, field);
  // Entwurf nur während der Eingabe bzw. bis die Änderung zurückkommt; sonst gilt der Wert der Zeile
  const [draft, setDraft] = useState<string | null>(null);
  const [focused, setFocused] = useState(false);
  const [seen, setSeen] = useState(value);
  // zuletzt gemeldete Änderung (Enter und das folgende Verlassen der Zelle melden sie nur einmal)
  const sent = useRef<string | null>(null);
  if (seen !== value) {
    setSeen(value);
    sent.current = null;
    if (draft !== null && (draft === value || !focused)) setDraft(null);
  }
  const shown = draft ?? value;
  const className = `grid-cell grid-${field}${highlighted ? ' fill-target' : ''}${active ? ' active' : ''}`;

  if (!editable) {
    if (field === 'quantity')
      return (
        <td className={className}>
          <div className="grid-input">
            <span className="grid-text">{value}</span>
            <span className="grid-unit">{row.unit}</span>
          </div>
        </td>
      );
    const text = field === 'sheetDate' ? formatDate(value) : value;
    return (
      <td className={className}>
        <span className="grid-text">{text || ' '}</span>
        {field === 'sheetName' && row.sub && <div className="cell-sub">{row.sub}</div>}
      </td>
    );
  }

  const commit = (text: string | null) => {
    if (text === null || text.trim() === value) return setDraft(null);
    if (sent.current === text) return;
    sent.current = text;
    onCommit(text);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      commit(draft);
      onNext();
    } else if (e.key === 'Escape') {
      setDraft(null);
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') {
      e.preventDefault();
      const above = onCopyAbove();
      if (above !== null) {
        setDraft(above);
        commit(above);
      }
    }
  };

  return (
    <td className={className}>
      <div className="grid-input">
        <input
          data-row={index}
          data-field={field}
          type={field === 'sheetDate' ? 'date' : 'text'}
          inputMode={field === 'quantity' ? 'decimal' : undefined}
          list={field === 'recipient' ? SUGGESTIONS_ID : undefined}
          autoComplete="off"
          value={shown}
          aria-label={`${LABELS[field]} Zeile ${index + 1}`}
          onChange={(e) => setDraft(e.target.value)}
          onFocus={() => {
            setFocused(true);
            onFocus();
          }}
          onBlur={() => {
            setFocused(false);
            commit(draft);
            onBlur();
          }}
          onKeyDown={onKeyDown}
        />
        {field === 'quantity' && <span className="grid-unit">{row.unit}</span>}
        {active && (
          <span
            className="fill-handle"
            title="Ziehen: Wert in weitere Zeilen übernehmen · Doppelklick: bis zur letzten Zeile"
            onPointerDown={(e) => onStartFill(e, shown)}
            // Fokus im Eingabefeld lassen, damit das Kästchen beim Ziehen sichtbar bleibt
            onMouseDown={(e) => e.preventDefault()}
            onDoubleClick={() => onFillToEnd(shown)}
          />
        )}
      </div>
      {field === 'sheetName' && row.sub && <div className="cell-sub">{row.sub}</div>}
    </td>
  );
}

const LABELS: Record<GridField, string> = {
  quantity: 'Menge',
  sheetName: 'Artikelbezeichnung',
  sheetNumber: 'Versorgungsnummer',
  recipient: 'Empfänger',
  sheetDate: 'Datum der Ausgabe',
};

function SelectionBar({
  count,
  suggestionsId,
  withRecipient,
  withDate,
  onApply,
  onClear,
  children,
}: {
  count: number;
  suggestionsId: string;
  withRecipient: boolean;
  withDate: boolean;
  onApply: (field: GridField, value: string) => void;
  onClear: () => void;
  children?: ReactNode;
}) {
  const [recipient, setRecipient] = useState('');
  const [date, setDate] = useState('');
  return (
    <div className="selection-bar grid-selection">
      <strong>
        {count} {count === 1 ? 'Zeile' : 'Zeilen'} markiert
      </strong>
      {withRecipient && (
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            onApply('recipient', recipient.trim());
          }}
        >
          <input value={recipient} onChange={(e) => setRecipient(e.target.value)} list={suggestionsId} placeholder="Empfänger für markierte Zeilen" aria-label="Empfänger für markierte Zeilen" />
          <button type="submit" className="btn btn-sm">
            Übernehmen
          </button>
        </form>
      )}
      {withDate && (
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            onApply('sheetDate', date);
          }}
        >
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-label="Datum für markierte Zeilen" />
          <button type="submit" className="btn btn-sm">
            Datum setzen
          </button>
        </form>
      )}
      {children}
      <button type="button" className="btn btn-sm btn-ghost" onClick={onClear}>
        <Icon name="x" /> Markierung aufheben
      </button>
    </div>
  );
}
