/**
 * Material ausgeben: Material scannen oder suchen, Empfänger je Zeile eintragen (Herunterziehen wie in
 * Excel), buchen – danach die Ausgabeliste drucken. Personen werden nicht verwaltet; frühere Empfänger
 * erscheinen nur als Vorschläge.
 *
 * Material verleihen (kind="loan"): ein Entleiher für den ganzen Leihschein, Rückgabedatum ist Pflicht,
 * danach wird der Leihschein statt der Ausgabeliste gedruckt.
 */
import { accessoryCount, accessoryTypesFor, materialIdent } from '../../shared/materialInfo';
import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { sheetNumberFor } from '../../shared/issueSheet';
import type { AccessoryType, Issue, IssueKind, Material, MaterialDetail, ScanLookup } from '../../shared/types';
import { AccessoryPicker, type AccessoryOption } from '../components/AccessoryPicker';
import { Empty } from '../components/Badges';
import { Icon } from '../components/Icons';
import { PageHeader } from '../components/Layout';
import { MaterialSearch } from '../components/MaterialSearch';
import { SheetGrid, type GridChange, type GridRow } from '../components/SheetGrid';
import { useToast } from '../components/Toast';
import { availability } from '../domain/availability';
import { beep, useScanHandler, useScanner } from '../hooks/useScanner';
import { apiGet, apiPost, errorText, useApi } from '../lib/api';
import { formatDate, formatQuantity, todayIso } from '../lib/format';
import { useCan, useSession } from '../lib/session';

interface CartLine {
  key: number;
  material: Material;
  quantity: number;
  recipient: string;
  sheetName: string;
  sheetNumber: string;
  sheetDate: string;
  /** Mitgegebenes Zubehör je Zubehörart (z. B. FSP), Vorgabe 0. */
  accessories: Record<number, number>;
}

let nextKey = 1;

/** Wählbares Zubehör eines Materials: Anzahl am Gerät je Stück (Verbrauchsmaterial ohne Zubehör). */
export function accessoryOptions(types: AccessoryType[], m: Material, quantity = 1): AccessoryOption[] {
  if (m.consumable) return [];
  return accessoryTypesFor(types, m.categoryId).map((t) => ({
    typeId: t.id,
    short: t.short,
    name: t.name,
    max: accessoryCount(m, t) * Math.max(1, Math.ceil(quantity)),
  }));
}

/** Gemeinsame Zubehörauswahl für markierte Zeilen, z. B. „FSP für markierte: 2“. */
export function BulkAccessorySelect({ options, onPick }: { options: AccessoryOption[]; onPick: (typeId: number, qty: number) => void }) {
  return (
    <>
      {options.map((o) => (
        <select
          key={o.typeId}
          className="select-sm"
          value=""
          onChange={(e) => e.target.value !== '' && onPick(o.typeId, Number(e.target.value))}
          aria-label={`${o.short} für markierte setzen`}
        >
          <option value="">{o.short} für markierte …</option>
          {Array.from({ length: o.max + 1 }, (_, n) => (
            <option key={n} value={n}>
              {n} {o.short}
            </option>
          ))}
        </select>
      ))}
    </>
  );
}

/** Zubehörarten der markierten Zeilen (je Art einmal, mit der größten Anzahl). */
export function mergeOptions(lists: AccessoryOption[][]): AccessoryOption[] {
  const out = new Map<number, AccessoryOption>();
  for (const o of lists.flat()) {
    const prev = out.get(o.typeId);
    if (!prev || o.max > prev.max) out.set(o.typeId, { ...o, min: undefined });
  }
  return [...out.values()];
}

/** Menge aus der Eingabe (deutsches Komma erlaubt). */
export function parseQuantity(value: string): number | null {
  const n = Number(value.trim().replace(',', '.'));
  return value.trim() !== '' && Number.isFinite(n) && n > 0 ? Math.round(n * 1000) / 1000 : null;
}

export function IssuePage({ kind = 'issue' }: { kind?: IssueKind }) {
  const loan = kind === 'loan';
  const { meta } = useSession();
  const staff = useCan('staff');
  const toast = useToast();
  const { settings } = useScanner();
  const [params] = useSearchParams();
  const { data: recipients } = useApi<string[]>('/recipients');
  const [cart, setCart] = useState<CartLine[]>([]);
  const [unitName, setUnitName] = useState(meta.settings.issueSheet.unitName);
  const [borrower, setBorrower] = useState('');
  // MAL: nach der Frist (Vorgabe 6 Wochen) neu unterschreiben; Leihe: Standard-Leihdauer
  const dueDays = loan ? (meta.settings.defaultLoanDays ?? 14) : (meta.settings.issueDueWeeks ?? 6) * 7;
  const [dueAt, setDueAt] = useState(todayIso(dueDays));
  const [purpose, setPurpose] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<Issue | null>(null);
  // erzwingt nach einer ungültigen Eingabe das Zurücksetzen der Zellen
  const [gridVersion, setGridVersion] = useState(0);
  const [lastError, setLastError] = useState<string | null>(null);
  // aktueller Stand auch zwischen zwei schnellen Scans (vor dem nächsten Rendern)
  const cartRef = useRef(cart);
  cartRef.current = cart;

  const update = (next: CartLine[]) => {
    cartRef.current = next;
    setCart(next);
  };

  const newLine = (m: Material, quantity = 1, recipient = ''): CartLine => ({
    key: nextKey++,
    material: m,
    quantity,
    recipient,
    sheetName: m.name,
    sheetNumber: sheetNumberFor(m),
    sheetDate: todayIso(),
    accessories: {},
  });

  const addMaterial = (m: Material, silent = false) => {
    const a = availability(m);
    const current = cartRef.current;
    const planned = current.filter((l) => l.material.id === m.id).reduce((sum, l) => sum + l.quantity, 0);
    const last = [...current].reverse().find((l) => l.material.id === m.id);
    const consumableLoan = loan && m.consumable;
    if (consumableLoan || a.available <= 0 || (m.kind === 'single' && last) || planned + 1 > a.available) {
      const msg =
        m.kind === 'single' && last
          ? `${materialIdent(m)} ist bereits in der Liste.`
          : consumableLoan
            ? `${materialIdent(m)} „${m.name}“ ist Verbrauchsmaterial und kann nicht verliehen werden.`
            : `${materialIdent(m)} „${m.name}“: ${a.label} – kann nicht ${loan ? 'verliehen' : 'ausgegeben'} werden.`;
      setLastError(msg);
      if (settings.beep && !silent) beep('error');
      toast(msg, 'error');
      return;
    }
    setLastError(null);
    if (settings.beep && !silent) beep('ok');
    // Mengenartikel erneut gescannt: Menge der letzten Zeile erhöhen
    update(last ? current.map((l) => (l.key === last.key ? { ...l, quantity: l.quantity + 1 } : l)) : [...current, newLine(m)]);
  };

  // Material aus der Adresse (z. B. „Ausgeben“ auf der Materialseite)
  useEffect(() => {
    const id = params.get('material');
    if (!id) return;
    apiGet<MaterialDetail>(`/materials/${id}`)
      .then((d) => addMaterial(d.material, true))
      .catch(() => undefined);
  }, []); // eslint-disable-line

  useScanHandler(async (scan) => {
    if (done) setDone(null);
    try {
      const r = await apiGet<ScanLookup>(`/scan?code=${encodeURIComponent(scan.raw)}`);
      if (r.kind === 'material') {
        if (r.via === 'old-code') toast(`Achtung: alter QR-Code von ${materialIdent(r.material)} – bitte neues Etikett drucken.`, 'warn');
        addMaterial(r.material);
      } else {
        if (settings.beep) beep('error');
        setLastError(`Unbekannter Code: ${scan.raw}`);
      }
    } catch (err) {
      toast(errorText(err), 'error');
    }
  });

  const optionsFor = (l: Pick<CartLine, 'material' | 'quantity'>) => accessoryOptions(meta.accessoryTypes, l.material, l.quantity);

  /** Zubehör höchstens so viel wie am Gerät (nach einer Mengenänderung). */
  const clampAccessories = (l: CartLine): CartLine => {
    const acc: Record<number, number> = {};
    for (const o of optionsFor(l)) if (l.accessories[o.typeId]) acc[o.typeId] = Math.min(l.accessories[o.typeId]!, o.max);
    return { ...l, accessories: acc };
  };

  const setAccessory = (keys: number[], typeId: number, qty: number) => {
    update(
      cartRef.current.map((l) => {
        if (!keys.includes(l.key)) return l;
        const o = optionsFor(l).find((x) => x.typeId === typeId);
        return o ? { ...l, accessories: { ...l.accessories, [typeId]: Math.min(qty, o.max) } } : l;
      }),
    );
  };

  const applyChanges = (changes: GridChange[]) => {
    let next = cartRef.current;
    for (const c of changes) {
      let patch: Partial<CartLine>;
      if (c.field === 'quantity') {
        const q = parseQuantity(c.value);
        if (q === null) {
          toast('Bitte eine Menge größer als 0 eintragen.', 'error');
          setGridVersion((v) => v + 1);
          continue;
        }
        patch = { quantity: q };
      } else patch = { [c.field]: c.value };
      next = next.map((l) => (l.key === c.key ? clampAccessories({ ...l, ...patch }) : l));
    }
    update(next);
  };

  const submit = async () => {
    setBusy(true);
    try {
      const issue = await apiPost<Issue>('/issues', {
        kind,
        unitName,
        dueAt: dueAt || null,
        purpose,
        note,
        lines: cart.map((l) => ({
          materialId: l.material.id,
          quantity: l.quantity,
          recipient: loan ? borrower.trim() : l.recipient.trim(),
          sheetName: l.sheetName,
          sheetNumber: l.sheetNumber,
          sheetDate: l.sheetDate,
          accessories: Object.entries(l.accessories)
            .filter(([, qty]) => qty > 0)
            .map(([typeId, qty]) => ({ typeId: Number(typeId), qty })),
        })),
      });
      setDone(issue);
      update([]);
      setPurpose('');
      setNote('');
      setBorrower('');
      toast(`${loan ? 'Leihe' : 'Ausgabe'} ${issue.number} gebucht.`);
    } catch (err) {
      toast(errorText(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  if (!staff) return <div className="page"><p className="error-box">Für {loan ? 'das Verleihen' : 'die Ausgabe'} fehlt die Berechtigung.</p></div>;

  if (done) {
    return (
      <div className="page narrow">
        <div className="card success-card">
          <div className="success-icon">
            <Icon name="check" size={34} />
          </div>
          <h1>
            {loan ? 'Leihe' : 'Ausgabe'} {done.number} gebucht
          </h1>
          <p>
            {done.lines.length} {done.lines.length === 1 ? 'Zeile' : 'Zeilen'}
            {done.recipients && (
              <>
                {' '}
                an <strong>{done.recipients}</strong>
              </>
            )}
            {done.dueAt && <> · {loan ? 'Rückgabe' : 'neu unterschreiben'} bis {formatDate(done.dueAt)}</>}
          </p>
          <div className="row center">
            <Link to={`/ausgaben/${done.id}?drucken=1`} className="btn btn-primary btn-lg">
              <Icon name="printer" /> {loan ? 'Leihschein drucken' : 'Ausgabeliste drucken'}
            </Link>
            <button type="button" className="btn btn-lg" onClick={() => setDone(null)}>
              <Icon name="plus" /> {loan ? 'Nächste Leihe' : 'Nächste Ausgabe'}
            </button>
          </div>
          <p className="muted small">
            {loan
              ? 'Der Leihschein wird ausgedruckt und vom Entleiher unterschrieben. Korrekturen sind auf der Seite der Leihe jederzeit möglich.'
              : 'Die Ausgabeliste wird ausgedruckt und von den Empfängern unterschrieben. Korrekturen sind auf der Seite der Ausgabe jederzeit möglich.'}
          </p>
        </div>
      </div>
    );
  }

  const rows: GridRow[] = cart.map((l, index) => {
    const a = availability(l.material);
    const options = optionsFor(l);
    return {
      key: l.key,
      quantity: l.quantity,
      unit: l.material.unit,
      quantityEditable: l.material.kind === 'bulk',
      sheetName: l.sheetName,
      sheetNumber: l.sheetNumber,
      recipient: l.recipient,
      sheetDate: l.sheetDate,
      accessories: options.length ? (
        <AccessoryPicker options={options} value={l.accessories} label={`Zeile ${index + 1}`} onChange={(typeId, qty) => setAccessory([l.key], typeId, qty)} />
      ) : undefined,
      sub: (
        <>
          {materialIdent(l.material)}
          {l.material.kind === 'bulk' && <span>· verfügbar {formatQuantity(a.available)} {l.material.unit}</span>}
          {l.material.consumable && <span>· Verbrauch</span>}
        </>
      ),
      actions: (
        <span className="row-actions">
          {l.material.kind === 'bulk' && !loan && (
            <button
              type="button"
              className="icon-btn"
              title="Weitere Zeile mit diesem Material (für einen anderen Empfänger)"
              aria-label="Weitere Zeile"
              onClick={() => {
                const i = cartRef.current.findIndex((x) => x.key === l.key);
                const next = cartRef.current.slice();
                next.splice(i + 1, 0, { ...newLine(l.material), sheetName: l.sheetName, sheetNumber: l.sheetNumber, sheetDate: l.sheetDate });
                update(next);
              }}
            >
              <Icon name="plus" />
            </button>
          )}
          <button type="button" className="icon-btn" onClick={() => update(cartRef.current.filter((x) => x.key !== l.key))} aria-label="Zeile entfernen" title="Zeile entfernen">
            <Icon name="x" />
          </button>
        </span>
      ),
    };
  });
  const withoutRecipient = cart.filter((l) => !l.recipient.trim()).length;
  const missing = loan ? [!borrower.trim() && 'Entleiher', !dueAt && 'Rückgabedatum'].filter(Boolean).join(' und ') : '';

  return (
    <div className="page">
      <PageHeader
        title={loan ? 'Material verleihen' : 'Material ausgeben'}
        subtitle={
          loan
            ? 'Entleiher und Rückgabedatum eintragen, Material scannen, Leihe buchen – danach Leihschein drucken.'
            : 'Material scannen, Empfänger eintragen, Ausgabe buchen – danach Ausgabeliste drucken.'
        }
      />
      <section className="card issue-head">
        <div className="form-grid">
          {loan && (
            <label className="field">
              <span>Entleiher *</span>
              <input
                value={borrower}
                onChange={(e) => setBorrower(e.target.value)}
                list="borrower-suggestions"
                placeholder="Dienstgrad, Name oder Einheit"
                autoComplete="off"
              />
              <datalist id="borrower-suggestions">
                {(recipients ?? []).map((r) => (
                  <option key={r} value={r} />
                ))}
              </datalist>
            </label>
          )}
          <label className="field">
            <span>{loan ? 'Verleihende Einheit' : 'Einheit/Teileinheit'}</span>
            <input value={unitName} onChange={(e) => setUnitName(e.target.value)} placeholder={loan ? 'steht auf dem Leihschein' : 'steht oben auf der Ausgabeliste'} />
          </label>
          <label className="field">
            <span>Zweck / Einsatz</span>
            <input value={purpose} onChange={(e) => setPurpose(e.target.value)} placeholder="z. B. Übung Nord" />
          </label>
          <label className="field">
            <span>{loan ? 'Rückgabe bis *' : 'Frist (neu unterschreiben bis)'}</span>
            <input type="date" value={dueAt} min={todayIso()} onChange={(e) => setDueAt(e.target.value)} required={loan} />
          </label>
          <label className="field">
            <span>Bemerkung</span>
            <input value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
        </div>
      </section>

      <section className="card issue-sheet-card">
        <div className="step-head">
          <h2>{loan ? 'Leihschein' : 'Ausgabeliste'}</h2>
          <span className="scan-hint">
            <Icon name="scan" size={16} /> QR-Code scannen
          </span>
        </div>
        <MaterialSearch placeholder="… oder Material über Nummer / Bezeichnung suchen" onPick={(m) => addMaterial(m, true)} />
        {lastError && <p className="error-box small">{lastError}</p>}
        {cart.length === 0 ? (
          <Empty
            title="Noch kein Material"
            text={`QR-Code eines Materials scannen oder oben suchen. Menge, Bezeichnung, Versorgungsnummer und Datum werden automatisch eingetragen.${loan ? ' Verbrauchsmaterial kann nicht verliehen werden.' : ''}`}
          />
        ) : (
          <>
            <SheetGrid key={gridVersion} rows={rows} editable loan={loan} onChange={applyChanges} suggestions={recipients ?? []} selectionActions={(keys, clear) => (
              <>
                <BulkAccessorySelect
                  options={mergeOptions(cartRef.current.filter((l) => keys.includes(l.key)).map(optionsFor))}
                  onPick={(typeId, qty) => setAccessory(keys, typeId, qty)}
                />
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  onClick={() => {
                    update(cartRef.current.filter((l) => !keys.includes(l.key)));
                    clear();
                  }}
                >
                  <Icon name="trash" /> Entfernen
                </button>
              </>
            )} />
            <p className="muted small grid-hint">
              {loan
                ? 'Bezeichnung, Versorgungsnummer und Datum lassen sich direkt in der Tabelle ändern. Alle Angaben bleiben auch nach dem Buchen änderbar.'
                : 'Tipp: Empfänger in die erste Zeile schreiben und am Kästchen unten rechts nach unten ziehen – oder Zeilen markieren und Empfänger oder Zubehör für alle übernehmen. Alle Angaben bleiben auch nach dem Buchen änderbar.'}
            </p>
          </>
        )}
        <div className="issue-submit">
          <div className="muted small">
            {cart.length} {cart.length === 1 ? 'Zeile' : 'Zeilen'}
            {!loan && cart.length > 0 && withoutRecipient > 0 && ` · ${withoutRecipient} ohne Empfänger (bleibt für Handeintrag leer)`}
            {loan && missing && ` · Bitte ${missing} angeben.`}
          </div>
          <button type="button" className="btn btn-primary btn-lg" disabled={busy || cart.length === 0 || Boolean(missing)} onClick={() => void submit()}>
            <Icon name="check" /> {loan ? 'Leihe buchen' : 'Ausgabe buchen'}
          </button>
        </div>
      </section>
    </div>
  );
}
