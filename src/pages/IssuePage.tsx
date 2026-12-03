import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import type { Issue, Material, MaterialDetail, Person, ScanLookup } from '../../shared/types';
import { AvailabilityBadge, Empty } from '../components/Badges';
import { Icon } from '../components/Icons';
import { PageHeader } from '../components/Layout';
import { PersonPicker, personLabel } from '../components/PersonPicker';
import { useToast } from '../components/Toast';
import { availability } from '../domain/availability';
import { apiGet, apiPost, errorText } from '../lib/api';
import { formatQuantity, todayIso } from '../lib/format';
import { useCan, useSession } from '../lib/session';
import { beep, useScanHandler, useScanner } from '../hooks/useScanner';

interface CartLine {
  material: Material;
  quantity: number;
}

export function IssuePage() {
  const { meta } = useSession();
  const staff = useCan('staff');
  const toast = useToast();
  const { settings } = useScanner();
  const [params] = useSearchParams();
  const [person, setPerson] = useState<Person | null>(null);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [dueAt, setDueAt] = useState(meta.settings.defaultLoanDays ? todayIso(meta.settings.defaultLoanDays) : '');
  const [purpose, setPurpose] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<Issue | null>(null);
  const [materialSearch, setMaterialSearch] = useState('');
  const [suggestions, setSuggestions] = useState<Material[]>([]);
  const [lastError, setLastError] = useState<string | null>(null);
  // aktueller Stand auch zwischen zwei schnellen Scans (vor dem nächsten Rendern)
  const cartRef = useRef(cart);
  cartRef.current = cart;

  const addMaterial = (m: Material, silent = false) => {
    const a = availability(m);
    const current = cartRef.current;
    const existing = current.find((l) => l.material.id === m.id);
    const nextQty = (existing?.quantity ?? 0) + 1;
    if (a.available <= 0 || (m.kind === 'single' && existing) || nextQty > a.available) {
      const msg = m.kind === 'single' && existing ? `${m.number} ist bereits in der Liste.` : `${m.number} „${m.name}“: ${a.label} – kann nicht ausgegeben werden.`;
      setLastError(msg);
      if (settings.beep && !silent) beep('error');
      toast(msg, 'error');
      return;
    }
    setLastError(null);
    if (settings.beep && !silent) beep('ok');
    const next = existing ? current.map((l) => (l.material.id === m.id ? { ...l, quantity: nextQty } : l)) : [...current, { material: m, quantity: 1 }];
    cartRef.current = next;
    setCart(next);
  };

  // Material aus der Adresse (z. B. „Ausgeben“ auf der Materialseite)
  useEffect(() => {
    const id = params.get('material');
    if (!id) return;
    apiGet<MaterialDetail>(`/materials/${id}`)
      .then((d) => addMaterial(d.material, true))
      .catch(() => undefined);
  }, []);

  useScanHandler(async (scan) => {
    if (done) setDone(null);
    try {
      const r = await apiGet<ScanLookup>(`/scan?code=${encodeURIComponent(scan.raw)}`);
      if (r.kind === 'material') {
        if (r.via === 'old-code') toast(`Achtung: alter QR-Code von ${r.material.number} – bitte neues Etikett drucken.`, 'warn');
        addMaterial(r.material);
      } else if (r.kind === 'person') {
        if (settings.beep) beep('ok');
        setPerson(r.person);
      } else {
        if (settings.beep) beep('error');
        setLastError(`Unbekannter Code: ${scan.raw}`);
      }
    } catch (err) {
      toast(errorText(err), 'error');
    }
  });

  useEffect(() => {
    const q = materialSearch.trim();
    if (!q) return setSuggestions([]);
    let cancelled = false;
    const t = setTimeout(() => {
      apiGet<Material[]>(`/materials?search=${encodeURIComponent(q)}`)
        .then((r) => !cancelled && setSuggestions(r.slice(0, 8)))
        .catch(() => undefined);
    }, 150);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [materialSearch]);

  const submit = async () => {
    if (!person) return toast('Bitte zuerst den Empfänger wählen.', 'error');
    setBusy(true);
    try {
      const issue = await apiPost<Issue>('/issues', {
        personId: person.id,
        dueAt: dueAt || null,
        purpose,
        note,
        lines: cart.map((l) => ({ materialId: l.material.id, quantity: l.quantity })),
      });
      setDone(issue);
      setCart([]);
      setPerson(null);
      setPurpose('');
      setNote('');
      toast(`Ausgabe ${issue.number} gebucht.`);
    } catch (err) {
      toast(errorText(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  if (!staff) return <div className="page"><p className="error-box">Für die Ausgabe fehlt die Berechtigung.</p></div>;

  if (done) {
    return (
      <div className="page narrow">
        <div className="card success-card">
          <div className="success-icon">
            <Icon name="check" size={34} />
          </div>
          <h1>Ausgabe {done.number} gebucht</h1>
          <p>
            {done.lines.length} Position{done.lines.length === 1 ? '' : 'en'} an <strong>{done.personName}</strong>
          </p>
          <div className="row center">
            <Link to={`/ausgaben/${done.id}?drucken=1`} className="btn btn-primary btn-lg">
              <Icon name="printer" /> Ausgabeliste drucken
            </Link>
            <button type="button" className="btn btn-lg" onClick={() => setDone(null)}>
              <Icon name="plus" /> Nächste Ausgabe
            </button>
          </div>
          <p className="muted small">Die Ausgabeliste wird ausgedruckt und vom Empfänger unterschrieben.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="page">
      <PageHeader title="Material ausgeben" subtitle="Empfänger wählen, Material scannen, Ausgabe buchen – danach Ausgabeliste drucken." />
      <div className="issue-grid">
        <section className="card">
          <div className="step-head">
            <span className="step-no">1</span>
            <h2>Empfänger</h2>
          </div>
          {person ? (
            <div className="picked-person">
              <div className="avatar">{(person.lastName[0] ?? '?').toUpperCase()}</div>
              <div>
                <strong>{personLabel(person)}</strong>
                <div className="muted small">{[person.unit, person.personnelNo, person.phone].filter(Boolean).join(' · ')}</div>
                {person.openItems > 0 && <div className="badge badge-warn">{person.openItems} Teil(e) noch nicht zurückgegeben</div>}
              </div>
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => setPerson(null)}>
                Ändern
              </button>
            </div>
          ) : (
            <PersonPicker onPick={setPerson} canCreate={staff} />
          )}

          <div className="step-head mt">
            <span className="step-no">3</span>
            <h2>Angaben</h2>
          </div>
          <div className="form-grid one">
            <label className="field">
              <span>Rückgabe bis</span>
              <input type="date" value={dueAt} min={todayIso()} onChange={(e) => setDueAt(e.target.value)} />
            </label>
            <label className="field">
              <span>Zweck / Einsatz</span>
              <input value={purpose} onChange={(e) => setPurpose(e.target.value)} placeholder="z. B. Übung Nord" />
            </label>
            <label className="field">
              <span>Bemerkung</span>
              <input value={note} onChange={(e) => setNote(e.target.value)} />
            </label>
          </div>
        </section>

        <section className="card">
          <div className="step-head">
            <span className="step-no">2</span>
            <h2>Material</h2>
            <span className="scan-hint">
              <Icon name="scan" size={16} /> QR-Code scannen
            </span>
          </div>
          <div className="material-add">
            <div className="search-box">
              <Icon name="search" />
              <input
                type="search"
                placeholder="… oder Nummer / Bezeichnung suchen"
                value={materialSearch}
                onChange={(e) => setMaterialSearch(e.target.value)}
                aria-label="Material suchen"
              />
            </div>
            {suggestions.length > 0 && (
              <div className="suggestions">
                {suggestions.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    className="suggestion"
                    onClick={() => {
                      addMaterial(m, true);
                      setMaterialSearch('');
                    }}
                  >
                    <span className="mono">{m.number}</span>
                    <span className="grow">{m.name}</span>
                    <AvailabilityBadge material={m} />
                  </button>
                ))}
              </div>
            )}
          </div>
          {lastError && <p className="error-box small">{lastError}</p>}
          {cart.length === 0 ? (
            <Empty title="Noch kein Material" text="QR-Code eines Materials scannen oder oben suchen." />
          ) : (
            <table className="table cart">
              <thead>
                <tr>
                  <th>Material</th>
                  <th className="num">Menge</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {cart.map((l) => {
                  const a = availability(l.material);
                  return (
                    <tr key={l.material.id}>
                      <td>
                        <div className="cell-main">{l.material.name}</div>
                        <div className="cell-sub">
                          {l.material.number}
                          {l.material.serialNumber ? ` · SN ${l.material.serialNumber}` : ''}
                          {l.material.consumable ? ' · Verbrauch' : ''}
                        </div>
                      </td>
                      <td className="num">
                        {l.material.kind === 'bulk' ? (
                          <span className="qty">
                            <input
                              type="number"
                              min={0.001}
                              step="any"
                              max={a.available}
                              value={l.quantity}
                              onChange={(e) => {
                                const q = Math.min(a.available, Math.max(0, Number(e.target.value)));
                                setCart((c) => c.map((x) => (x.material.id === l.material.id ? { ...x, quantity: q } : x)));
                              }}
                            />
                            <small>
                              {l.material.unit} (max. {formatQuantity(a.available)})
                            </small>
                          </span>
                        ) : (
                          '1'
                        )}
                      </td>
                      <td className="right">
                        <button type="button" className="icon-btn" onClick={() => setCart((c) => c.filter((x) => x.material.id !== l.material.id))} aria-label="Entfernen">
                          <Icon name="x" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
          <div className="issue-submit">
            <div className="muted small">
              {cart.length} Position{cart.length === 1 ? '' : 'en'}
              {person ? ` · an ${personLabel(person)}` : ' · Empfänger fehlt'}
            </div>
            <button type="button" className="btn btn-primary btn-lg" disabled={busy || !person || cart.length === 0 || cart.some((l) => !(l.quantity > 0))} onClick={() => void submit()}>
              <Icon name="check" /> Ausgabe buchen
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
