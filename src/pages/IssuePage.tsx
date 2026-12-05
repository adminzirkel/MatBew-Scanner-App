/**
 * Ausgabe & Rücknahme auf einer Seite: Der Scan entscheidet. Material im Lager kommt auf die
 * Ausgabeliste (Empfänger je Zeile, Herunterziehen wie in Excel), ausgegebenes Material in die
 * Rücknahme. „Buchen“ bucht zuerst die Rücknahme, dann die Ausgabe – danach die Ausgabeliste drucken.
 * Personen werden nicht verwaltet; frühere Empfänger erscheinen nur als Vorschläge.
 *
 * Leihe (selten): Schalter „Leihe“ – ein Entleiher für alle Zeilen, Rückgabedatum ist Pflicht, eigener
 * Nummernkreis. Gedruckt wird die normale Materialausgabeliste (`?leihe=1` öffnet mit Leihe).
 *
 * Vormerken: Liegt „Ausgabe am“ in der Zukunft, wird nicht gebucht, sondern vorgemerkt. Das Material
 * bleibt bis dahin verfügbar. `?vormerkung=ID` gibt eine Vormerkung aus (Geräte zur Bestätigung
 * scannen, ein anderes Gerät derselben Kategorie ersetzt ein noch nicht gescanntes),
 * `?vormerkung=ID&aendern=1` ändert sie.
 */
import { accessoryCount, accessoryTypesFor, materialIdent } from '../../shared/materialInfo';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { sheetNumberFor } from '../../shared/issueSheet';
import { addDays } from '../../shared/recurrence';
import type { AccessoryType, Issue, IssueKind, Material, MaterialDetail, Reservation, ScanLookup } from '../../shared/types';
import { AccessoryPicker, type AccessoryOption } from '../components/AccessoryPicker';
import { Icon } from '../components/Icons';
import { PageHeader } from '../components/Layout';
import { MaterialSearch } from '../components/MaterialSearch';
import { confirmDialog, Modal } from '../components/Modal';
import { SheetGrid, type GridChange, type GridRow } from '../components/SheetGrid';
import { ReturnPanel, useReturns } from '../components/ReturnPanel';
import { useToast } from '../components/Toast';
import { availability } from '../domain/availability';
import { confirmReserved, reservedText, reservedTitle } from '../domain/reservations';
import { beep, useScanHandler, useScanner } from '../hooks/useScanner';
import { apiGet, apiPost, apiPut, errorText, useApi } from '../lib/api';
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
  /** Beim Ausgeben einer Vormerkung: Zeile stammt aus der Vormerkung … */
  reserved?: boolean;
  /** … und das Gerät wurde gescannt. */
  confirmed?: boolean;
  /** Ersetzt dieses vorgemerkte Gerät (Kennung). */
  replaces?: string;
}

type Mode = 'issue' | 'reserve' | 'edit' | 'handover';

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

/** Zusatzzeile unter der Bezeichnung: Teile mit „·“ verbunden, leer = keine Zeile. */
function subLine(parts: (ReactNode | false | null | undefined | '')[]): ReactNode {
  const shown = parts.filter((p): p is Exclude<ReactNode, false | null | undefined | ''> => Boolean(p));
  if (!shown.length) return undefined;
  return shown.map((p, i) => (
    <span key={i}>
      {i > 0 && ' · '}
      {p}
    </span>
  ));
}

export function IssuePage() {
  const [params] = useSearchParams();
  const reservationId = Number(params.get('vormerkung')) || null;
  const edit = reservationId !== null && params.get('aendern') === '1';
  const loanParam = params.get('leihe') === '1';
  // neu aufbauen, wenn eine andere Vormerkung geöffnet wird
  return (
    <IssueForm
      key={`${reservationId ?? 'neu'}-${edit ? 'aendern' : 'ausgeben'}-${loanParam ? 'leihe' : 'mal'}`}
      initialKind={loanParam ? 'loan' : 'issue'}
      reservationId={reservationId}
      edit={edit}
    />
  );
}

function IssueForm({ initialKind, reservationId, edit }: { initialKind: IssueKind; reservationId: number | null; edit: boolean }) {
  const [kind, setKind] = useState<IssueKind>(initialKind);
  const loan = kind === 'loan';
  const { meta } = useSession();
  const staff = useCan('staff');
  const toast = useToast();
  const navigate = useNavigate();
  const { settings } = useScanner();
  const [params] = useSearchParams();
  const { data: recipients } = useApi<string[]>('/recipients');
  const today = todayIso();
  const loanDays = meta.settings.defaultLoanDays ?? 14;
  const issueDueDays = (meta.settings.issueDueWeeks ?? 6) * 7;
  // MAL: nach der Frist (Vorgabe 6 Wochen) neu unterschreiben; Leihe: Standard-Leihdauer
  const dueDays = loan ? loanDays : issueDueDays;
  const [cart, setCart] = useState<CartLine[]>([]);
  const [unitName, setUnitName] = useState(meta.settings.issueSheet.unitName);
  const [borrower, setBorrower] = useState('');
  // „Vormerken“ auf der Materialseite: Vorschlag morgen
  const [plannedDate, setPlannedDate] = useState(() => (params.get('vormerken') && !reservationId ? todayIso(1) : today));
  // Frist (MAL), Rückgabe (Leihe) bzw. beim Vormerken „voraussichtlich zurück“
  const [dueAt, setDueAt] = useState(() => (params.get('vormerken') && !reservationId ? (loan ? todayIso(1 + loanDays) : '') : todayIso(dueDays)));
  const [purpose, setPurpose] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<Issue | null>(null);
  const [doneReservation, setDoneReservation] = useState<Reservation | null>(null);
  // zusammen mit der Ausgabe zurückgenommen (für die Erfolgsmeldung)
  const [returnedCount, setReturnedCount] = useState(0);
  // Mengenartikel teils im Lager, teils ausgegeben: ausgeben oder zurücknehmen?
  const [direction, setDirection] = useState<Material | null>(null);
  const returns = useReturns();
  const [reservation, setReservation] = useState<Reservation | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  // erzwingt nach einer ungültigen Eingabe das Zurücksetzen der Zellen
  const [gridVersion, setGridVersion] = useState(0);
  const [lastError, setLastError] = useState<string | null>(null);
  // aktueller Stand auch zwischen zwei schnellen Scans (vor dem nächsten Rendern)
  const cartRef = useRef(cart);
  cartRef.current = cart;

  const handover = reservationId !== null && !edit;
  const mode: Mode = edit ? 'edit' : handover ? 'handover' : plannedDate > today ? 'reserve' : 'issue';
  const reserving = mode === 'reserve' || mode === 'edit';
  // eine nicht abgeholte Vormerkung darf ihren alten Ausgabetag behalten
  const minPlanned = edit && reservation && reservation.plannedDate < today ? reservation.plannedDate : today;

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
    sheetDate: reserving ? plannedDate : todayIso(),
    accessories: {},
  });

  const reject = (msg: string, silent: boolean) => {
    setLastError(msg);
    if (settings.beep && !silent) beep('error');
    toast(msg, 'error');
  };

  const accept = (next: CartLine[], silent: boolean) => {
    setLastError(null);
    if (settings.beep && !silent) beep('ok');
    update(next);
  };

  const addMaterial = (m: Material, silent = false) => {
    const a = availability(m);
    // was gerade zurückgenommen wird, steht danach wieder zur Verfügung
    const available = a.available + returns.returningQty(m.id);
    const current = cartRef.current;
    const planned = current.filter((l) => l.material.id === m.id).reduce((sum, l) => sum + l.quantity, 0);
    const last = [...current].reverse().find((l) => l.material.id === m.id);
    const consumableLoan = loan && m.consumable;

    if (mode === 'handover') {
      // Vorgemerktes Gerät gescannt: bestätigen
      const own = current.find((l) => l.material.id === m.id && l.reserved && !l.confirmed);
      if (own) return accept(current.map((l) => (l.key === own.key ? { ...l, material: m, confirmed: true } : l)), silent);
      // Anderes Gerät derselben Kategorie: ersetzt ein noch nicht gescanntes (Empfänger und Zubehör bleiben)
      const target =
        m.kind === 'single' && !last && available > 0 && m.categoryId !== null
          ? current.find((l) => l.reserved && !l.confirmed && l.material.kind === 'single' && l.material.categoryId === m.categoryId)
          : undefined;
      if (target) {
        const replaced: CartLine = { ...target, material: m, sheetName: m.name, sheetNumber: sheetNumberFor(m), confirmed: true, replaces: materialIdent(target.material) };
        toast(`${materialIdent(m)} statt ${materialIdent(target.material)} eingetragen.`, 'info');
        return accept(
          current.map((l) => (l.key === target.key ? clampAccessories(replaced) : l)),
          silent,
        );
      }
    }

    if (reserving) {
      // Vormerken: Das Material bleibt bis zum Ausgabetag in der Kammer – nur Ausgemustertes geht nicht
      if (consumableLoan) return reject(`${materialIdent(m)} „${m.name}“ ist Verbrauchsmaterial und kann nicht verliehen werden.`, silent);
      if (m.status === 'retired') return reject(`${materialIdent(m)} „${m.name}“ ist ausgemustert.`, silent);
      if (m.kind === 'single' && last) return reject(`${materialIdent(m)} ist bereits in der Liste.`, silent);
      if (m.kind === 'bulk' && planned + 1 > m.quantity) return reject(`${materialIdent(m)} „${m.name}“: Bestand ${formatQuantity(m.quantity)} ${m.unit}.`, silent);
      return accept(last ? current.map((l) => (l.key === last.key ? { ...l, quantity: l.quantity + 1 } : l)) : [...current, newLine(m)], silent);
    }

    if (consumableLoan || available <= 0 || (m.kind === 'single' && last) || planned + 1 > available) {
      const msg =
        m.kind === 'single' && last
          ? `${materialIdent(m)} ist bereits in der Liste.`
          : consumableLoan
            ? `${materialIdent(m)} „${m.name}“ ist Verbrauchsmaterial und kann nicht verliehen werden.`
            : `${materialIdent(m)} „${m.name}“: ${a.label} – kann nicht ${loan ? 'verliehen' : 'ausgegeben'} werden.`;
      return reject(msg, silent);
    }
    if (m.reservation && !(handover && m.reservation.id === reservationId)) {
      toast(`${materialIdent(m)} ist vorgemerkt: ${reservedTitle(m.reservation)}`, 'warn');
    }
    // Mengenartikel erneut gescannt: Menge der letzten Zeile erhöhen
    accept(last ? current.map((l) => (l.key === last.key ? { ...l, quantity: l.quantity + 1 } : l)) : [...current, newLine(m)], silent);
  };

  /** Bereits in der Rücknahme: Hinweis statt einer zweiten Zeile. */
  const alreadyReturning = (m: Material, silent: boolean) => {
    returns.setLastError(`${materialIdent(m)} ist bereits in der Rücknahme${m.kind === 'bulk' ? ' – die Menge lässt sich dort ändern' : ''}.`);
    if (settings.beep && !silent) beep('error');
  };

  /**
   * Der Scan entscheidet: Material im Lager → Ausgabeliste, ausgegebenes Material → Rücknahme.
   * Beim Vormerken kommt alles in die Vormerkung (das Material muss erst am Ausgabetag da sein).
   */
  const routeMaterial = async (m: Material, silent = false) => {
    if (reserving) return addMaterial(m, silent);
    const out = m.issuedQty > 0 && !m.consumable;
    if (!out) return addMaterial(m, silent);
    if (m.kind === 'single') {
      // vorgemerktes Gerät ist noch draußen: zurücknehmen und gleich wieder ausgeben
      if (mode === 'handover' && cartRef.current.some((l) => l.material.id === m.id && l.reserved && !l.confirmed)) {
        if (!returns.has(m.id)) await returns.addMaterial(m.id, true);
        return addMaterial(m, silent);
      }
      if (returns.has(m.id)) return alreadyReturning(m, silent);
      return returns.addMaterial(m.id, silent);
    }
    // Mengenartikel: weiter scannen erhöht die Menge dort, wo er schon steht
    if (cartRef.current.some((l) => l.material.id === m.id)) return addMaterial(m, silent);
    if (returns.has(m.id)) return alreadyReturning(m, silent);
    if (availability(m).available <= 0) return returns.addMaterial(m.id, silent);
    setDirection(m);
  };

  // Material aus der Adresse („Ausgeben“ bzw. „Rücknahme“ auf der Materialseite)
  useEffect(() => {
    const id = params.get('material');
    if (!id) return;
    apiGet<MaterialDetail>(`/materials/${id}`)
      .then((d) => routeMaterial(d.material, true))
      .catch(() => undefined);
  }, []); // eslint-disable-line

  // Vormerkung laden: zum Ausgeben bzw. Ändern
  useEffect(() => {
    if (!reservationId) return;
    let cancelled = false;
    void (async () => {
      try {
        const r = await apiGet<Reservation>(`/reservations/${reservationId}`);
        if (cancelled) return;
        const isLoan = r.kind === 'loan';
        setKind(r.kind);
        if (r.status !== 'open') {
          setLoadError(`Die Vormerkung ${r.number} ist ${r.status === 'issued' ? `schon ausgegeben (${r.issueNumber || 'Ausgabe'})` : 'storniert'}.`);
          return;
        }
        const ids = r.lines.map((l) => l.materialId).filter((x): x is number => x !== null);
        const materials = ids.length ? await apiGet<Material[]>(`/materials?ids=${ids.join(',')}`) : [];
        if (cancelled) return;
        const byId = new Map(materials.map((m) => [m.id, m]));
        const lines: CartLine[] = r.lines.flatMap((l) => {
          const m = l.materialId ? byId.get(l.materialId) : undefined;
          if (!m) return [];
          return [
            {
              key: nextKey++,
              material: m,
              quantity: l.quantity,
              recipient: l.recipient,
              sheetName: l.sheetName || m.name,
              sheetNumber: l.sheetNumber || sheetNumberFor(m),
              sheetDate: edit ? r.plannedDate : todayIso(),
              accessories: Object.fromEntries(l.accessories.map((a) => [a.typeId, a.qty])),
              reserved: !edit,
              confirmed: false,
            },
          ];
        });
        const lost = r.lines.length - lines.length;
        if (lost > 0) toast(`${lost} ${lost === 1 ? 'Material der Vormerkung gibt' : 'Materialien der Vormerkung gibt'} es nicht mehr.`, 'warn');
        setReservation(r);
        setUnitName(r.unitName);
        setPurpose(r.purpose);
        setNote(r.note);
        if (isLoan) setBorrower(r.lines[0]?.recipient || r.recipients);
        if (edit) {
          setPlannedDate(r.plannedDate);
          setDueAt(r.returnDate ?? '');
        } else {
          setDueAt(isLoan ? (r.returnDate && r.returnDate >= todayIso() ? r.returnDate : todayIso(loanDays)) : todayIso(issueDueDays));
        }
        update(lines);
      } catch (err) {
        if (!cancelled) setLoadError(errorText(err));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []); // eslint-disable-line

  useScanHandler(async (scan) => {
    if (done || doneReservation) {
      // nach dem Ausgeben einer Vormerkung geht es mit einer neuen Seite weiter
      if (reservationId) return;
      setDone(null);
      setDoneReservation(null);
    }
    try {
      const r = await apiGet<ScanLookup>(`/scan?code=${encodeURIComponent(scan.raw)}`);
      if (r.kind === 'material') {
        if (r.via === 'old-code') toast(`Achtung: alter QR-Code von ${materialIdent(r.material)} – bitte neues Etikett drucken.`, 'warn');
        await routeMaterial(r.material);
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
  function clampAccessories(l: CartLine): CartLine {
    const acc: Record<number, number> = {};
    for (const o of optionsFor(l)) if (l.accessories[o.typeId]) acc[o.typeId] = Math.min(l.accessories[o.typeId]!, o.max);
    return { ...l, accessories: acc };
  }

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

  /** Ausgabetag ändern: späterer Tag = vormerken. Frist bzw. Rückgabe passen sich an. */
  const changePlanned = (value: string) => {
    const date = value && value >= minPlanned ? value : minPlanned;
    if (loan) {
      if (!dueAt || dueAt < date || dueAt === addDays(plannedDate, loanDays)) setDueAt(addDays(date, loanDays));
    } else if (!edit && date > today !== plannedDate > today) {
      setDueAt(date > today ? '' : todayIso(dueDays));
    }
    setPlannedDate(date);
    update(cartRef.current.map((l) => ({ ...l, sheetDate: date > today || edit ? date : todayIso() })));
  };

  /** Schalter „Leihe“: Entleiher und Rückgabedatum statt Frist zum neu Unterschreiben. */
  const toggleLoan = (on: boolean) => {
    if (on) {
      const consumables = cartRef.current.filter((l) => l.material.consumable);
      if (consumables.length) {
        toast(`Verbrauchsmaterial kann nicht verliehen werden: ${consumables.map((l) => materialIdent(l.material)).join(', ')}. Bitte zuerst aus der Liste entfernen.`, 'error');
        return;
      }
    }
    setKind(on ? 'loan' : 'issue');
    setDueAt(on ? addDays(reserving ? plannedDate : today, loanDays) : reserving ? '' : todayIso(issueDueDays));
  };

  const linesPayload = () =>
    cartRef.current.map((l) => ({
      materialId: l.material.id,
      quantity: l.quantity,
      recipient: loan ? borrower.trim() : l.recipient.trim(),
      sheetName: l.sheetName,
      sheetNumber: l.sheetNumber,
      sheetDate: l.sheetDate,
      accessories: Object.entries(l.accessories)
        .filter(([, qty]) => qty > 0)
        .map(([typeId, qty]) => ({ typeId: Number(typeId), qty })),
    }));

  const resetForm = () => {
    update([]);
    setPurpose('');
    setNote('');
    setBorrower('');
  };

  const submit = async () => {
    const issuing = cartRef.current.length > 0;
    const returning = returns.ref.current.length > 0;
    if (!issuing && !returning) return;
    setBusy(true);
    try {
      // erst alle Rückfragen, dann buchen: Rücknahme zuerst, damit Zurückgenommenes wieder raus kann
      if (issuing && !reserving) {
        if (mode === 'handover') {
          const open = cartRef.current.filter((l) => l.reserved && !l.confirmed);
          if (
            open.length &&
            !confirmDialog(
              `${open.length === 1 ? 'Ein vorgemerktes Gerät wurde' : `${open.length} vorgemerkte Geräte wurden`} nicht gescannt: ${open
                .slice(0, 10)
                .map((l) => materialIdent(l.material))
                .join(', ')}.\n\nTrotzdem so ausgeben?`,
            )
          )
            return;
        }
        const items = cartRef.current.map((l) => ({ materialId: l.material.id, quantity: l.quantity }));
        if (!(await confirmReserved(items, dueAt || null, reservation?.id ?? null))) return;
      }
      if (returning) {
        const back = await returns.book();
        if (!back) return;
        setReturnedCount(back.returned);
      } else setReturnedCount(0);
      if (!issuing) return;
      if (reserving) {
        const body = { kind, plannedDate, returnDate: dueAt || null, unitName, purpose, note, lines: linesPayload() };
        if (edit && reservation) {
          const r = await apiPut<Reservation>(`/reservations/${reservation.id}`, body);
          toast(`Vormerkung ${r.number} gespeichert.`);
          navigate(`/vormerkungen/${r.id}`);
        } else {
          const r = await apiPost<Reservation>('/reservations', body);
          toast(`Vormerkung ${r.number} für ${formatDate(r.plannedDate)} angelegt.`);
          setDoneReservation(r);
          resetForm();
        }
        return;
      }
      const issue = await apiPost<Issue>('/issues', {
        kind,
        unitName,
        dueAt: dueAt || null,
        purpose,
        note,
        lines: linesPayload(),
        reservationId: reservation?.id ?? null,
        ignoreReservations: true,
      });
      setDone(issue);
      resetForm();
      toast(`${loan ? 'Leihe' : 'Ausgabe'} ${issue.number} gebucht.`);
      // Leihen sind selten: danach wieder normale Ausgabe
      if (loan && !reservation) {
        setKind('issue');
        setDueAt(todayIso(issueDueDays));
      }
    } catch (err) {
      toast(errorText(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  if (!staff) return <div className="page"><p className="error-box">Für Ausgabe und Rücknahme fehlt die Berechtigung.</p></div>;

  if (loadError) {
    return (
      <div className="page narrow">
        <p className="error-box">{loadError}</p>
        <div className="row">
          <Link to={reservationId ? `/vormerkungen/${reservationId}` : '/vormerkungen'} className="btn">
            Zur Vormerkung
          </Link>
          <Link to="/ausgabe" className="btn">
            Ausgabe & Rücknahme
          </Link>
        </div>
      </div>
    );
  }

  if (done) {
    const doneLoan = done.kind === 'loan';
    return (
      <div className="page narrow">
        <div className="card success-card">
          <div className="success-icon">
            <Icon name="check" size={34} />
          </div>
          <h1>
            {doneLoan ? 'Leihe' : 'Ausgabe'} {done.number} gebucht
          </h1>
          <p>
            {done.lines.length} {done.lines.length === 1 ? 'Zeile' : 'Zeilen'}
            {done.recipients && (
              <>
                {' '}
                an <strong>{done.recipients}</strong>
              </>
            )}
            {done.dueAt && <> · {doneLoan ? 'Rückgabe' : 'neu unterschreiben'} bis {formatDate(done.dueAt)}</>}
            {reservation && <> · aus Vormerkung {reservation.number}</>}
          </p>
          {returnedCount > 0 && (
            <p className="small">
              <Icon name="return" size={14} /> Außerdem {returnedCount} {returnedCount === 1 ? 'Position' : 'Positionen'} zurückgenommen.
            </p>
          )}
          <div className="row center">
            <Link to={`/ausgaben/${done.id}?drucken=1`} className="btn btn-primary btn-lg">
              <Icon name="printer" /> Ausgabeliste drucken
            </Link>
            <button
              type="button"
              className="btn btn-lg"
              onClick={() => {
                if (reservationId) navigate('/ausgabe');
                else {
                  setDone(null);
                  setReturnedCount(0);
                }
              }}
            >
              <Icon name="plus" /> Weiter scannen
            </button>
          </div>
          <p className="muted small">
            Die Ausgabeliste wird ausgedruckt und von {doneLoan ? 'dem Entleiher' : 'den Empfängern'} unterschrieben. Korrekturen sind auf der Seite der{' '}
            {doneLoan ? 'Leihe' : 'Ausgabe'} jederzeit möglich.
          </p>
        </div>
      </div>
    );
  }

  if (doneReservation) {
    const r = doneReservation;
    return (
      <div className="page narrow">
        <div className="card success-card">
          <div className="success-icon reserved">
            <Icon name="bookmark" size={34} />
          </div>
          <h1>Vormerkung {r.number} angelegt</h1>
          <p>
            {r.lines.length} {r.lines.length === 1 ? 'Zeile' : 'Zeilen'}
            {r.recipients && (
              <>
                {' '}
                für <strong>{r.recipients}</strong>
              </>
            )}{' '}
            · {r.kind === 'loan' ? 'Leihe ab' : 'Ausgabe am'} <strong>{formatDate(r.plannedDate)}</strong>
            {r.returnDate && <> · zurück bis {formatDate(r.returnDate)}</>}
          </p>
          <div className="row center">
            <Link to={`/vormerkungen/${r.id}`} className="btn btn-primary btn-lg">
              <Icon name="bookmark" /> Vormerkung ansehen
            </Link>
            <button
              type="button"
              className="btn btn-lg"
              onClick={() => {
                setDoneReservation(null);
                setReturnedCount(0);
              }}
            >
              <Icon name="plus" /> Weitere Vormerkung
            </button>
          </div>
          {returnedCount > 0 && (
            <p className="small">
              <Icon name="return" size={14} /> Außerdem {returnedCount} {returnedCount === 1 ? 'Position' : 'Positionen'} zurückgenommen.
            </p>
          )}
          <p className="muted small">
            Das Material bleibt bis dahin verfügbar und ist als vorgemerkt gekennzeichnet. Die Vormerkung steht im Kalender. Am Ausgabetag über „Jetzt ausgeben“ die{' '}
            {r.kind === 'loan' ? 'Leihe' : 'Ausgabe'} buchen.
          </p>
        </div>
      </div>
    );
  }

  if (reservationId && !reservation) return <div className="page"><p className="muted">Vormerkung wird geladen …</p></div>;

  const reservedLines = cart.filter((l) => l.reserved);
  const confirmedCount = reservedLines.filter((l) => l.confirmed).length;

  const rows: GridRow[] = cart.map((l, index) => {
    const a = availability(l.material);
    const options = optionsFor(l);
    const r = l.material.reservation;
    const otherReservation = r && !(reservation && r.id === reservation.id) ? r : null;
    return {
      key: l.key,
      quantity: l.quantity,
      unit: l.material.unit,
      quantityEditable: l.material.kind === 'bulk',
      dateEditable: !reserving,
      sheetName: l.sheetName,
      sheetNumber: l.sheetNumber,
      recipient: l.recipient,
      sheetDate: l.sheetDate,
      accessories: options.length ? (
        <AccessoryPicker options={options} value={l.accessories} label={`Zeile ${index + 1}`} onChange={(typeId, qty) => setAccessory([l.key], typeId, qty)} />
      ) : undefined,
      status:
        mode === 'handover' ? (
          l.confirmed ? (
            <span className="badge badge-ok">
              <Icon name="check" size={12} /> gescannt
            </span>
          ) : l.reserved ? (
            <span className="badge badge-muted">nicht gescannt</span>
          ) : (
            <span className="badge badge-partial">zusätzlich</span>
          )
        ) : undefined,
      sub: subLine([
        // Kennung nur, wenn sie nicht schon in der Spalte „Versorgungsnummer“ steht
        materialIdent(l.material) !== l.sheetNumber && materialIdent(l.material),
        // Versorgungsnummer mehrfach vergeben: Materialnummer zur Unterscheidung
        l.material.identShared && l.material.number,
        l.replaces && `statt ${l.replaces}`,
        l.material.kind === 'bulk' && !reserving && `verfügbar ${formatQuantity(a.available)} ${l.material.unit}`,
        (reserving || mode === 'handover') && a.available <= 0 && <span className="warn-text">derzeit: {a.label}</span>,
        l.material.consumable && 'Verbrauch',
        otherReservation && (
          <span className="reserved-text" title={reservedTitle(otherReservation)}>
            {reservedText(otherReservation)} ({otherReservation.number})
          </span>
        ),
      ]),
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
  const issuing = cart.length > 0;
  const returningCount = returns.entries.length;
  const missing = loan && issuing ? [!borrower.trim() && 'Entleiher', !dueAt && 'Rückgabedatum'].filter(Boolean).join(' und ') : '';
  const what = loan ? 'Leihe' : 'Ausgabe';
  const title =
    mode === 'reserve'
      ? `${what} vormerken`
      : mode === 'edit'
        ? `Vormerkung ${reservation?.number ?? ''} ändern`
        : mode === 'handover'
          ? `Vormerkung ${reservation?.number ?? ''} ausgeben`
          : 'Ausgabe & Rücknahme';
  const subtitle =
    mode === 'reserve' || mode === 'edit'
      ? `Das Material wird für den ${formatDate(plannedDate)} vorgemerkt und bleibt bis dahin verfügbar. Gebucht wird erst bei der Ausgabe.`
      : mode === 'handover'
        ? `Geräte zur Bestätigung scannen und ${loan ? 'die Leihe' : 'die Ausgabe'} buchen – danach die Ausgabeliste drucken.`
        : 'Einfach scannen: Material im Lager kommt auf die Ausgabeliste, ausgegebenes Material in die Rücknahme. „Buchen“ bucht beides. Für einen späteren Tag „Ausgabe am“ ändern, dann wird vorgemerkt.';
  const submitLabel =
    mode === 'edit'
      ? 'Vormerkung speichern'
      : reserving
        ? returningCount && issuing
          ? 'Rücknahme buchen und vormerken'
          : issuing
            ? 'Vormerken'
            : 'Rücknahme buchen'
        : returningCount && issuing
          ? `Rücknahme und ${what} buchen`
          : issuing
            ? `${what} buchen`
            : returningCount
              ? 'Rücknahme buchen'
              : 'Buchen';
  const summary = [
    issuing && `${cart.length} ${cart.length === 1 ? 'Zeile' : 'Zeilen'} ${reserving ? 'vormerken' : loan ? 'verleihen' : 'ausgeben'}`,
    returningCount > 0 && `${returningCount} zurück`,
    mode === 'handover' && reservedLines.length > 0 && `${confirmedCount} von ${reservedLines.length} vorgemerkten gescannt`,
    !loan && issuing && withoutRecipient > 0 && `${withoutRecipient} ohne Empfänger (bleibt für Handeintrag leer)`,
    missing && `Bitte ${missing} angeben.`,
  ].filter(Boolean);

  return (
    <div className="page counter-page">
      <PageHeader
        title={title}
        subtitle={subtitle}
        actions={
          reservation ? (
            <Link to={`/vormerkungen/${reservation.id}`} className="btn">
              <Icon name="bookmark" /> Zur Vormerkung
            </Link>
          ) : undefined
        }
      />
      {mode === 'handover' && reservation && (
        <div className="info-box handover-box">
          <Icon name="bookmark" size={18} />
          <div>
            <strong>
              Vorgemerkt für {formatDate(reservation.plannedDate)}
              {reservation.plannedDate < today && ' (nicht abgeholt)'}
            </strong>
            <span>
              {' '}
              · angelegt von {reservation.createdBy}. Jedes Gerät zur Bestätigung scannen. Ein anderes Gerät derselben Kategorie ersetzt ein noch nicht gescanntes – Empfänger
              und Zubehör bleiben.
            </span>
          </div>
          <span className={`badge ${confirmedCount === reservedLines.length ? 'badge-ok' : 'badge-partial'}`}>
            {confirmedCount} von {reservedLines.length} gescannt
          </span>
        </div>
      )}

      <section className="card issue-sheet-card" aria-label="Ausgabe">
        <div className="step-head">
          <h2>
            <Icon name="issue" size={18} /> {reserving ? 'Vormerkung' : 'Ausgabe'}
            {loan && <span className="badge badge-loan">Leihe</span>}
          </h2>
          <label className={`check small loan-switch${mode === 'edit' || mode === 'handover' ? ' disabled' : ''}`} title="Für Material, das an eine andere Einheit verliehen wird">
            <input type="checkbox" checked={loan} disabled={mode === 'edit' || mode === 'handover'} onChange={(e) => toggleLoan(e.target.checked)} />
            <span>Leihe (Entleiher und Rückgabedatum)</span>
          </label>
        </div>
        <div className="form-grid issue-fields">
          {mode !== 'handover' && (
            <label className="field">
              <span>{loan ? 'Leihe ab' : 'Ausgabe am'}</span>
              <input type="date" value={plannedDate} min={minPlanned} onChange={(e) => changePlanned(e.target.value)} />
              <small className="hint">{reserving ? 'Späterer Tag: wird vorgemerkt.' : 'Heute = sofort buchen, später = vormerken.'}</small>
            </label>
          )}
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
            <span>Einheit/Teileinheit</span>
            <input value={unitName} onChange={(e) => setUnitName(e.target.value)} placeholder="steht oben auf der Ausgabeliste" />
          </label>
          <label className="field">
            <span>Zweck / Einsatz</span>
            <input value={purpose} onChange={(e) => setPurpose(e.target.value)} placeholder="z. B. Übung Nord" />
          </label>
          <label className="field">
            <span>{loan ? 'Rückgabe bis *' : reserving ? 'Voraussichtlich zurück' : 'Frist (neu unterschreiben bis)'}</span>
            <input type="date" value={dueAt} min={reserving ? plannedDate : todayIso()} onChange={(e) => setDueAt(e.target.value)} required={loan} />
          </label>
          <label className="field">
            <span>Bemerkung</span>
            <input value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
        </div>

        <div className="sheet-search">
          <MaterialSearch onPick={(m) => addMaterial(m, true)} />
          <span className="scan-hint">
            <Icon name="scan" size={16} /> QR-Code scannen
          </span>
        </div>
        {lastError && <p className="error-box small">{lastError}</p>}
        {cart.length === 0 ? (
          <p className="muted small empty-hint">
            Noch kein Material auf der Liste. QR-Code eines Materials im Lager scannen oder oben suchen – Menge, Bezeichnung und Versorgungsnummer werden automatisch
            eingetragen.{loan ? ' Verbrauchsmaterial kann nicht verliehen werden.' : ''}
          </p>
        ) : (
          <>
            <SheetGrid
              key={gridVersion}
              rows={rows}
              editable
              loan={loan}
              hideDate
              showStatus={mode === 'handover'}
              onChange={applyChanges}
              suggestions={recipients ?? []}
              selectionActions={(keys, clear) => (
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
              )}
            />
            <p className="muted small grid-hint">
              {loan
                ? 'Bezeichnung, Versorgungsnummer und Datum lassen sich direkt in der Tabelle ändern. Alle Angaben bleiben auch nach dem Buchen änderbar.'
                : 'Tipp: Empfänger in die erste Zeile schreiben und am Kästchen unten rechts nach unten ziehen – oder Zeilen markieren und Empfänger oder Zubehör für alle übernehmen. Alle Angaben bleiben auch nach dem Buchen änderbar.'}
            </p>
          </>
        )}
      </section>

      {mode !== 'edit' && (!reserving || returningCount > 0) && <ReturnPanel returns={returns} initialSearch={params.get('suche') ?? ''} />}

      <div className="card submit-bar">
        <div className="muted small">{summary.length ? summary.join(' · ') : 'Noch nichts gescannt.'}</div>
        <button
          type="button"
          className="btn btn-primary btn-lg"
          disabled={busy || returns.busy || (!issuing && !returningCount) || Boolean(missing) || !returns.valid}
          onClick={() => void submit()}
        >
          <Icon name={reserving && issuing ? 'bookmark' : 'check'} /> {submitLabel}
        </button>
      </div>

      {direction && (
        <Modal title={`${materialIdent(direction)} „${direction.name}“`} onClose={() => setDirection(null)}>
          <p>
            Davon sind {formatQuantity(availability(direction).available)} {direction.unit} im Lager und {formatQuantity(direction.issuedQty)} {direction.unit} ausgegeben. Soll
            ausgegeben oder zurückgenommen werden?
          </p>
          <div className="choice-list">
            <button
              type="button"
              className="choice"
              onClick={() => {
                const m = direction;
                setDirection(null);
                addMaterial(m, true);
              }}
            >
              <Icon name="issue" />
              <span>
                <strong>Ausgeben</strong>
                <small>auf die Ausgabeliste setzen</small>
              </span>
            </button>
            <button
              type="button"
              className="choice"
              onClick={() => {
                const m = direction;
                setDirection(null);
                void returns.addMaterial(m.id, true);
              }}
            >
              <Icon name="return" />
              <span>
                <strong>Zurücknehmen</strong>
                <small>in die Rücknahme übernehmen</small>
              </span>
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
