/** Inventur: laufende und abgeschlossene Bestandsaufnahmen, neue Inventur beginnen. */
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { STOCKTAKE_STATUS_LABELS, type Stocktake, type StocktakeDetail } from '../../shared/types';
import { Empty } from '../components/Badges';
import { Icon } from '../components/Icons';
import { PageHeader } from '../components/Layout';
import { Modal } from '../components/Modal';
import { useToast } from '../components/Toast';
import { apiPost, errorText, useApi } from '../lib/api';
import { formatDateTime } from '../lib/format';
import { useCan, useSession } from '../lib/session';

/** Erfasst / zu erfassen (ohne ausgegebenes Material). */
export function stocktakeProgress(st: Stocktake): { done: number; total: number } {
  const s = st.summary;
  const done = s.found + s['issued-found'] + s.counted + s.difference;
  return { done, total: done + s.open + s.missing + s.uncounted };
}

export const STATUS_TONE: Record<Stocktake['status'], string> = { open: 'badge-partial', closed: 'badge-ok', cancelled: 'badge-muted' };

export function StocktakesPage() {
  const staff = useCan('staff');
  const navigate = useNavigate();
  const [all, setAll] = useState(false);
  // aus dem Kalender: „Inventur beginnen“ mit vorgewähltem Lagerort (?neu=1&lagerort=…)
  const [params, setParams] = useSearchParams();
  const [starting, setStarting] = useState(() => staff && params.get('neu') === '1');
  const closeStart = () => {
    setStarting(false);
    // sonst öffnet sich der Dialog beim Neuladen wieder
    if (params.has('neu')) setParams({}, { replace: true });
  };
  const { data, error, loading } = useApi<Stocktake[]>(`/stocktakes${all ? '?all=1' : ''}`);
  const list = data ?? [];
  const running = list.filter((s) => s.status === 'open');
  const past = list.filter((s) => s.status !== 'open');

  return (
    <div className="page">
      <PageHeader
        title="Inventur"
        subtitle="Bestandsaufnahme per Scanner: Lagerort wählen, alles scannen, Mengen zählen, abschließen."
        actions={
          staff && (
            <button type="button" className="btn btn-primary" onClick={() => setStarting(true)}>
              <Icon name="plus" /> Inventur beginnen
            </button>
          )
        }
      />
      {error && <p className="error-box">{error}</p>}

      {running.length > 0 && (
        <div className="stocktake-running">
          {running.map((st) => {
            const p = stocktakeProgress(st);
            return (
              <button key={st.id} type="button" className="card stocktake-card" onClick={() => navigate(`/inventur/${st.id}`)}>
                <div className="row">
                  <span className="badge badge-partial">Läuft</span>
                  <span className="mono muted">{st.number}</span>
                </div>
                <h2>{st.locationName || 'Alle Lagerorte'}</h2>
                <div className="progress" aria-label={`${p.done} von ${p.total} erfasst`}>
                  <div style={{ width: `${p.total ? Math.round((p.done / p.total) * 100) : 100}%` }} />
                </div>
                <div className="muted small">
                  {p.done} von {p.total} erfasst · begonnen {formatDateTime(st.startedAt)} von {st.startedBy}
                </div>
              </button>
            );
          })}
        </div>
      )}

      <section className="card flush">
        <div className="card-head">
          <h2>Abgeschlossene Inventuren</h2>
          <label className="check">
            <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />
            <span>Auch abgebrochene</span>
          </label>
        </div>
        {!loading && past.length === 0 ? (
          <Empty title="Noch keine Inventur abgeschlossen" text="Eine Inventur zeigt, was im Lager fehlt, was falsch einsortiert ist und ob die Mengen stimmen." />
        ) : (
          <table className="table hover">
            <thead>
              <tr>
                <th>Nummer</th>
                <th>Lagerort</th>
                <th>Beendet</th>
                <th>Ergebnis</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {past.map((st) => {
                const s = st.summary;
                return (
                  <tr key={st.id} onClick={() => navigate(`/inventur/${st.id}`)}>
                    <td className="mono">{st.number}</td>
                    <td>{st.locationName || 'Alle Lagerorte'}</td>
                    <td className="nowrap">
                      {formatDateTime(st.closedAt)}
                      <div className="cell-sub">{st.closedBy}</div>
                    </td>
                    <td>
                      {stocktakeProgress(st).done} erfasst
                      {s.missing > 0 && <span className="text-danger"> · {s.missing} {s.missing === 1 ? 'fehlt' : 'fehlen'}</span>}
                      {s.difference > 0 && ` · ${s.difference} ${s.difference === 1 ? 'Mengenabweichung' : 'Mengenabweichungen'}`}
                      {s['wrong-location'] > 0 && ` · ${s['wrong-location']} falscher Lagerort`}
                    </td>
                    <td>
                      <span className={`badge ${STATUS_TONE[st.status]}`}>{STOCKTAKE_STATUS_LABELS[st.status]}</span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>

      {starting && (
        <StartDialog
          initialLocation={params.get('neu') === '1' ? (params.get('lagerort') ?? '') : undefined}
          onClose={closeStart}
          onStarted={(id) => navigate(`/inventur/${id}`)}
        />
      )}
    </div>
  );
}

function StartDialog({ initialLocation, onClose, onStarted }: { initialLocation?: string; onClose: () => void; onStarted: (id: number) => void }) {
  const { meta } = useSession();
  const toast = useToast();
  const [location, setLocation] = useState<string>(initialLocation ?? (meta.locations[0] ? String(meta.locations[0].id) : ''));
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const start = async () => {
    setBusy(true);
    try {
      const r = await apiPost<StocktakeDetail>('/stocktakes', { locationId: location ? Number(location) : null, note });
      toast(`Inventur ${r.stocktake.number} begonnen.`);
      onStarted(r.stocktake.id);
    } catch (err) {
      toast(errorText(err), 'error');
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Inventur beginnen"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Abbrechen
          </button>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void start()}>
            <Icon name="clipboard" /> Beginnen
          </button>
        </>
      }
    >
      <div className="form-stack">
        <label className="field">
          <span>Lagerort</span>
          <select value={location} onChange={(e) => setLocation(e.target.value)}>
            {meta.locations.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
            <option value="">Alle Lagerorte</option>
          </select>
        </label>
        <label className="field">
          <span>Bemerkung (optional)</span>
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="z. B. Jahresinventur 2026" />
        </label>
        <p className="muted small">
          MatBew merkt sich, welches Material zu diesem Lagerort gehört. Danach alles im Lager scannen und Mengenartikel zählen. Ausgegebenes Material
          wird nicht im Lager erwartet.
        </p>
      </div>
    </Modal>
  );
}
