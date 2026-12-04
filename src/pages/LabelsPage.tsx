import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { LABEL_PRESETS } from '../../shared/labelLayout';
import type { LabelLayout, Material } from '../../shared/types';
import { Icon } from '../components/Icons';
import { ScaledLabel } from '../components/LabelView';
import { Modal } from '../components/Modal';
import { useToast } from '../components/Toast';
import { labelDataFor, sampleMaterial } from '../domain/labelSample';
import { apiDelete, apiPost, apiPut, errorText, useApi } from '../lib/api';
import { formatDateTime } from '../lib/format';
import { useCan, useSession } from '../lib/session';

/** Vorschau so skalieren, dass sie in eine Kachel passt. */
function previewScale(layout: Pick<LabelLayout, 'widthMm' | 'heightMm'>, boxW = 64, boxH = 34): number {
  return Math.min(boxW / layout.widthMm, boxH / layout.heightMm, 2.2);
}

/** Etiketten-Layouts (Einstellungen → Etiketten). Gedruckt wird über die Materialliste oder die Materialseite. */
export function LabelsPage() {
  const { meta, reloadMeta } = useSession();
  const staff = useCan('staff');
  const admin = useCan('admin');
  const toast = useToast();
  const navigate = useNavigate();
  const { data: layouts, reload } = useApi<LabelLayout[]>('/label-layouts');
  const { data: materials } = useApi<Material[]>('/materials');
  const [creating, setCreating] = useState(false);
  const sample = useMemo(() => labelDataFor(sampleMaterial(meta), meta), [meta]);
  const unprinted = (materials ?? []).filter((m) => !m.labelPrintedAt);

  const act = async (fn: () => Promise<unknown>, message: string) => {
    try {
      await fn();
      toast(message);
      reload();
      void reloadMeta();
    } catch (err) {
      toast(errorText(err), 'error');
    }
  };

  const actions = (
    <>
      {unprinted.length > 0 && (
        <button type="button" className="btn" onClick={() => navigate(`/etiketten/drucken?ids=${unprinted.map((m) => m.id).join(',')}`)}>
          <Icon name="printer" /> Noch nicht gedruckt ({unprinted.length})
        </button>
      )}
      <Link to="/material" className="btn">
        <Icon name="box" /> Material auswählen
      </Link>
      {staff && (
        <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>
          <Icon name="plus" /> Neues Layout
        </button>
      )}
    </>
  );

  return (
    <div className="labels-settings">
      <div className="settings-section-head">
        <div>
          <h2>Etiketten</h2>
          <p className="muted small">Layouts für QR-Etiketten gestalten.</p>
        </div>
        <div className="page-actions">{actions}</div>
      </div>
      <p className="info-box">
        <Icon name="info" />
        <span>
          Zum Drucken in der <Link to="/material">Materialliste</Link> Einträge auswählen und „Etiketten drucken“ wählen – oder auf der Seite eines Materials. Jeder
          QR-Code ist einmalig und wird nie wiederverwendet.
        </span>
      </p>
      <div className="layout-grid">
        {(layouts ?? []).map((l) => {
          const scale = previewScale(l);
          return (
            <div key={l.id} className="card layout-card">
              <div className="layout-preview" onClick={() => staff && navigate(`/etiketten/layout/${l.id}`)}>
                <ScaledLabel scale={scale} layout={l} data={sample} logo={meta.settings.orgLogo} className="shadow" />
              </div>
              <div className="layout-info">
                <div>
                  <strong>{l.name}</strong> {l.isDefault && <span className="badge badge-ok">Standard</span>}
                  <div className="muted small">
                    {l.widthMm} × {l.heightMm} mm · geändert {formatDateTime(l.updatedAt)}
                  </div>
                </div>
                <div className="row">
                  {staff && (
                    <Link to={`/etiketten/layout/${l.id}`} className="btn btn-sm">
                      <Icon name="edit" /> Bearbeiten
                    </Link>
                  )}
                  {staff && !l.isDefault && (
                    <button type="button" className="btn btn-sm btn-ghost" onClick={() => void act(() => apiPut(`/label-layouts/${l.id}`, { ...l, isDefault: true }), `„${l.name}“ ist jetzt Standard.`)}>
                      Als Standard
                    </button>
                  )}
                  {staff && (
                    <button
                      type="button"
                      className="icon-btn"
                      title="Kopie anlegen"
                      onClick={() => void act(() => apiPost('/label-layouts', { name: `${l.name} (Kopie)`, widthMm: l.widthMm, heightMm: l.heightMm, elements: l.elements }), 'Kopie angelegt.')}
                    >
                      <Icon name="copy" />
                    </button>
                  )}
                  {admin && (layouts ?? []).length > 1 && (
                    <button
                      type="button"
                      className="icon-btn danger"
                      title="Löschen"
                      onClick={() => window.confirm(`Layout „${l.name}“ löschen?`) && void act(() => apiDelete(`/label-layouts/${l.id}`), 'Layout gelöscht.')}
                    >
                      <Icon name="trash" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
      {creating && <NewLayoutDialog onClose={() => setCreating(false)} onCreate={(query) => navigate(`/etiketten/layout/neu?${query}`)} />}
    </div>
  );
}

function NewLayoutDialog({ onClose, onCreate }: { onClose: () => void; onCreate: (query: string) => void }) {
  const { meta } = useSession();
  const [choice, setChoice] = useState<string>(LABEL_PRESETS[0]!.id);
  const [w, setW] = useState(50);
  const [h, setH] = useState(25);
  const sample = useMemo(() => labelDataFor(sampleMaterial(meta), meta), [meta]);
  return (
    <Modal
      title="Neues Etikettenlayout"
      onClose={onClose}
      wide
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Abbrechen
          </button>
          <button type="button" className="btn btn-primary" onClick={() => onCreate(choice === 'leer' ? `breite=${w}&hoehe=${h}` : `vorlage=${choice}`)}>
            Weiter zum Editor
          </button>
        </>
      }
    >
      <div className="preset-grid">
        {LABEL_PRESETS.map((p) => {
          const layout = p.create();
          const scale = previewScale(layout, 52, 28);
          return (
            <button key={p.id} type="button" className={`preset ${choice === p.id ? 'active' : ''}`} onClick={() => setChoice(p.id)}>
              <div className="preset-preview">
                <ScaledLabel scale={scale} layout={layout} data={sample} logo={meta.settings.orgLogo} className="shadow" />
              </div>
              <strong>{p.name}</strong>
              <small>{p.description}</small>
            </button>
          );
        })}
        <button type="button" className={`preset ${choice === 'leer' ? 'active' : ''}`} onClick={() => setChoice('leer')}>
          <div className="preset-preview empty-preset">
            <Icon name="plus" size={28} />
          </div>
          <strong>Leeres Etikett</strong>
          <span className="row center" onClick={(e) => e.stopPropagation()}>
            <input type="number" className="mini-input" min={10} max={300} value={w} onChange={(e) => setW(Number(e.target.value))} aria-label="Breite" /> ×
            <input type="number" className="mini-input" min={10} max={300} value={h} onChange={(e) => setH(Number(e.target.value))} aria-label="Höhe" /> mm
          </span>
        </button>
      </div>
    </Modal>
  );
}
