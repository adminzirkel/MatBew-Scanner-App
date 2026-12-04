/**
 * Etiketten-Editor: Elemente (Text mit Platzhaltern, QR-Code, Logo, Foto, Bild, Rahmen)
 * millimetergenau platzieren – per Maus (ziehen, Größe ändern) oder über die Eigenschaften.
 */
import { materialIdent } from '../../shared/materialInfo';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type PointerEvent as ReactPointerEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import {
  LABEL_PRESETS,
  MAX_LABEL_MM,
  MIN_QR_MM,
  boxElement,
  clampElement,
  imageElement,
  newElementId,
  placeholdersFor,
  qrElement,
  round,
  textElement,
} from '../../shared/labelLayout';
import type { BoxElement, ImageElement, LabelElement, LabelLayout, LabelLayoutInput, ScanLookup, TextElement } from '../../shared/types';
import { Icon, type IconName } from '../components/Icons';
import { LabelView, type LabelData } from '../components/LabelView';
import { useToast } from '../components/Toast';
import { labelDataFor, sampleMaterial } from '../domain/labelSample';
import { apiGet, apiPost, apiPut, errorText } from '../lib/api';
import { readImage } from '../lib/files';
import { useCan, useSession } from '../lib/session';

type Doc = LabelLayoutInput;
type DragMode = 'move' | 'e' | 's' | 'se';

const PX_PER_MM = 96 / 25.4;
const TYPE_LABELS: Record<LabelElement['type'], string> = { text: 'Text', qr: 'QR-Code', image: 'Bild', box: 'Rahmen / Fläche' };

// ---------------------------------------------------------------------------
// Verlauf (Rückgängig / Wiederholen)
// ---------------------------------------------------------------------------

interface HistoryState<T> {
  past: T[];
  present: T;
  future: T[];
  key: string;
  at: number;
}

function useHistory<T>(initial: T) {
  const [state, setState] = useState<HistoryState<T>>({ past: [], present: initial, future: [], key: '', at: 0 });
  /** Änderung übernehmen. Gleicher `key` kurz hintereinander = ein Schritt (Tippen, Ziehen). */
  const set = useCallback((next: T | ((p: T) => T), key = '') => {
    setState((s) => {
      const value = typeof next === 'function' ? (next as (p: T) => T)(s.present) : next;
      if (value === s.present) return s;
      const now = Date.now();
      const coalesce = key !== '' && key === s.key && now - s.at < 1500;
      return { past: coalesce ? s.past : [...s.past.slice(-99), s.present], present: value, future: [], key, at: now };
    });
  }, []);
  const undo = useCallback(
    () =>
      setState((s) => (s.past.length ? { past: s.past.slice(0, -1), present: s.past[s.past.length - 1]!, future: [s.present, ...s.future], key: '', at: 0 } : s)),
    [],
  );
  const redo = useCallback(
    () => setState((s) => (s.future.length ? { past: [...s.past, s.present], present: s.future[0]!, future: s.future.slice(1), key: '', at: 0 } : s)),
    [],
  );
  const reset = useCallback((value: T) => setState({ past: [], present: value, future: [], key: '', at: 0 }), []);
  return { doc: state.present, set, undo, redo, reset, canUndo: state.past.length > 0, canRedo: state.future.length > 0 };
}

// ---------------------------------------------------------------------------
// Zahlenfeld: übernimmt erst beim Verlassen / Enter (kein Springen beim Tippen)
// ---------------------------------------------------------------------------

function NumberField({
  label,
  value,
  onChange,
  min,
  max,
  step = 0.1,
  unit,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
}) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const commit = () => {
    const n = Number(text.replace(',', '.'));
    if (!Number.isFinite(n)) return setText(String(value));
    const v = Math.min(max ?? Infinity, Math.max(min ?? -Infinity, n));
    if (v !== value) onChange(v);
    else setText(String(value));
  };
  return (
    <label className="field compact">
      <span>{label}</span>
      <span className="input-unit">
        <input
          type="number"
          step={step}
          min={min}
          max={max}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => e.key === 'Enter' && commit()}
        />
        {unit && <small>{unit}</small>}
      </span>
    </label>
  );
}

function ToolButton({ icon, label, onClick, disabled, active }: { icon: IconName; label: string; onClick: () => void; disabled?: boolean; active?: boolean }) {
  return (
    <button type="button" className={`tool ${active ? 'active' : ''}`} onClick={onClick} disabled={disabled} title={label}>
      <Icon name={icon} size={18} />
      <span>{label}</span>
    </button>
  );
}

function blankDoc(widthMm: number, heightMm: number): Doc {
  return { name: `Etikett ${widthMm} × ${heightMm} mm`, widthMm, heightMm, elements: [], isDefault: false };
}

function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return Boolean(el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable));
}

// ---------------------------------------------------------------------------

export function LabelEditorPage() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const toast = useToast();
  const { meta, reloadMeta } = useSession();
  const staff = useCan('staff');
  const isNew = id === 'neu';

  const initial = useMemo<Doc>(() => {
    if (!isNew) return blankDoc(50, 25);
    const preset = LABEL_PRESETS.find((p) => p.id === params.get('vorlage'));
    if (preset) return { ...preset.create(), isDefault: false };
    const w = Math.min(MAX_LABEL_MM, Math.max(10, Number(params.get('breite')) || 50));
    const h = Math.min(MAX_LABEL_MM, Math.max(10, Number(params.get('hoehe')) || 25));
    return { ...blankDoc(w, h), elements: [qrElement(2, 2, Math.max(MIN_QR_MM, Math.min(20, h - 4, w - 4)))] };
  }, []); // eslint-disable-line

  const { doc, set, undo, redo, reset, canUndo, canRedo } = useHistory<Doc>(initial);
  const [loaded, setLoaded] = useState(isNew);
  const [saved, setSaved] = useState<string>(isNew ? '' : JSON.stringify(initial));
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [zoom, setZoom] = useState(4);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ label: string; data: LabelData } | null>(null);
  const [previewInput, setPreviewInput] = useState('');
  const canvasRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const docRef = useRef(doc);
  docRef.current = doc;

  const sample = useMemo(() => labelDataFor(sampleMaterial(meta), meta), [meta]);
  const data = preview?.data ?? sample;
  const selected = doc.elements.find((e) => e.id === selectedId) ?? null;
  const dirty = JSON.stringify(doc) !== saved;
  const placeholders = useMemo(() => placeholdersFor(meta.fields), [meta.fields]);

  // vorhandenes Layout laden
  useEffect(() => {
    if (isNew) return;
    apiGet<LabelLayout[]>('/label-layouts')
      .then((list) => {
        const l = list.find((x) => String(x.id) === id);
        if (!l) return setError('Layout nicht gefunden.');
        const d: Doc = { name: l.name, widthMm: l.widthMm, heightMm: l.heightMm, elements: l.elements, isDefault: l.isDefault };
        reset(d);
        setSaved(JSON.stringify(d));
        setLoaded(true);
      })
      .catch((err) => setError(errorText(err)));
  }, [id]); // eslint-disable-line

  // Zoom an den verfügbaren Platz anpassen
  const fit = useCallback(() => {
    const box = canvasRef.current;
    if (!box) return;
    const z = Math.min((box.clientWidth - 80) / (docRef.current.widthMm * PX_PER_MM), (box.clientHeight - 80) / (docRef.current.heightMm * PX_PER_MM), 10);
    setZoom(Math.max(0.5, Math.round(z * 4) / 4));
  }, []);
  useEffect(() => {
    if (loaded) fit();
  }, [loaded, doc.widthMm, doc.heightMm, fit]);

  // Warnung beim Schließen mit ungespeicherten Änderungen
  useEffect(() => {
    if (!dirty) return;
    const onBefore = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', onBefore);
    return () => window.removeEventListener('beforeunload', onBefore);
  }, [dirty]);

  const updateElement = useCallback(
    (elId: string, patch: Partial<LabelElement>, key = '') =>
      set(
        (d) => ({
          ...d,
          elements: d.elements.map((e) => (e.id === elId ? clampElement({ ...e, ...patch } as LabelElement, d.widthMm, d.heightMm) : e)),
        }),
        key,
      ),
    [set],
  );

  const addElement = (el: LabelElement) => {
    const placed = clampElement(el, doc.widthMm, doc.heightMm);
    set((d) => ({ ...d, elements: [...d.elements, placed] }));
    setSelectedId(placed.id);
  };

  const removeSelected = useCallback(() => {
    if (!selectedId) return;
    set((d) => ({ ...d, elements: d.elements.filter((e) => e.id !== selectedId) }));
    setSelectedId(null);
  }, [selectedId, set]);

  const duplicateSelected = useCallback(() => {
    const el = docRef.current.elements.find((e) => e.id === selectedId);
    if (!el) return;
    const copy = clampElement({ ...el, id: newElementId(), x: el.x + 2, y: el.y + 2 }, docRef.current.widthMm, docRef.current.heightMm);
    set((d) => ({ ...d, elements: [...d.elements, copy] }));
    setSelectedId(copy.id);
  }, [selectedId, set]);

  const reorder = (dir: 1 | -1) => {
    set((d) => {
      const i = d.elements.findIndex((e) => e.id === selectedId);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= d.elements.length) return d;
      const list = [...d.elements];
      [list[i], list[j]] = [list[j]!, list[i]!];
      return { ...d, elements: list };
    });
  };

  const align = (how: 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom') => {
    if (!selected) return;
    const patch: Partial<LabelElement> =
      how === 'left'
        ? { x: 0 }
        : how === 'center'
          ? { x: round((doc.widthMm - selected.w) / 2) }
          : how === 'right'
            ? { x: doc.widthMm - selected.w }
            : how === 'top'
              ? { y: 0 }
              : how === 'middle'
                ? { y: round((doc.heightMm - selected.h) / 2) }
                : { y: doc.heightMm - selected.h };
    updateElement(selected.id, patch);
  };

  const setSize = (widthMm: number, heightMm: number) =>
    set((d) => ({ ...d, widthMm, heightMm, elements: d.elements.map((e) => clampElement(e, widthMm, heightMm)) }));

  // --------------------------------------------------------------- Maus
  const dragCounter = useRef(0);
  const startDrag = (e: ReactPointerEvent, el: LabelElement, mode: DragMode) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    setSelectedId(el.id);
    dragCounter.current += 1;
    const key = `drag:${dragCounter.current}`;
    const startX = e.clientX;
    const startY = e.clientY;
    const orig = el;
    let moved = false;
    const onMove = (ev: PointerEvent) => {
      const scale = PX_PER_MM * zoomRef.current;
      const dx = (ev.clientX - startX) / scale;
      const dy = (ev.clientY - startY) / scale;
      if (!moved && Math.abs(ev.clientX - startX) < 3 && Math.abs(ev.clientY - startY) < 3) return;
      moved = true;
      const step = ev.altKey ? 0.1 : 0.5;
      const snap = (v: number) => Math.round(v / step) * step;
      let next: LabelElement = { ...orig };
      if (mode === 'move') {
        next = { ...next, x: snap(orig.x + dx), y: snap(orig.y + dy) };
      } else {
        let w = mode === 's' ? orig.w : snap(orig.w + dx);
        let h = mode === 'e' ? orig.h : snap(orig.h + dy);
        if (orig.type === 'qr') {
          const s = mode === 'e' ? w : mode === 's' ? h : Math.max(w, h);
          w = s;
          h = s;
        }
        next = { ...next, w, h };
      }
      const d = docRef.current;
      const clamped = clampElement(next, d.widthMm, d.heightMm);
      set((cur) => ({ ...cur, elements: cur.elements.map((x) => (x.id === orig.id ? clamped : x)) }), key);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  // --------------------------------------------------------------- Tastatur
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void save();
        return;
      }
      if (isTyping(e.target)) return;
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        redo();
      } else if (mod && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        duplicateSelected();
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedId) {
          e.preventDefault();
          removeSelected();
        }
      } else if (e.key === 'Escape') {
        setSelectedId(null);
      } else if (e.key.startsWith('Arrow') && selectedId) {
        e.preventDefault();
        const el = docRef.current.elements.find((x) => x.id === selectedId);
        if (!el) return;
        const step = e.shiftKey ? 0.1 : 0.5;
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        updateElement(el.id, { x: round(el.x + dx), y: round(el.y + dy) }, `nudge:${el.id}`);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // --------------------------------------------------------------- Speichern
  const save = async () => {
    if (!staff || busy) return;
    setBusy(true);
    setError(null);
    try {
      const current = docRef.current;
      if (isNew) {
        const created = await apiPost<LabelLayout>('/label-layouts', current);
        setSaved(JSON.stringify(current));
        toast('Layout gespeichert.');
        void reloadMeta();
        navigate(`/etiketten/layout/${created.id}`, { replace: true });
      } else {
        const updated = await apiPut<LabelLayout>(`/label-layouts/${id}`, current);
        const d: Doc = { name: updated.name, widthMm: updated.widthMm, heightMm: updated.heightMm, elements: updated.elements, isDefault: updated.isDefault };
        setSaved(JSON.stringify(d));
        if (JSON.stringify(d) !== JSON.stringify(current)) set(d);
        toast('Layout gespeichert.');
        void reloadMeta();
      }
    } catch (err) {
      setError(errorText(err));
      toast(errorText(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const loadPreview = async () => {
    const q = previewInput.trim();
    if (!q) return setPreview(null);
    try {
      const r = await apiGet<ScanLookup>(`/scan?code=${encodeURIComponent(q)}`);
      if (r.kind !== 'material') return toast('Kein Material mit dieser Nummer gefunden.', 'error');
      const photo = r.material.hasPhoto ? (await apiGet<{ data: string | null }>(`/materials/${r.material.id}/photo`)).data : null;
      setPreview({ label: `${materialIdent(r.material)} ${r.material.name}`, data: labelDataFor(r.material, meta, photo) });
    } catch (err) {
      toast(errorText(err), 'error');
    }
  };

  const insertPlaceholder = (key: string) => {
    if (!selected || selected.type !== 'text') return;
    const ta = textRef.current;
    const token = `{${key}}`;
    const start = ta?.selectionStart ?? selected.text.length;
    const end = ta?.selectionEnd ?? selected.text.length;
    const text = selected.text.slice(0, start) + token + selected.text.slice(end);
    updateElement(selected.id, { text } as Partial<TextElement>);
    requestAnimationFrame(() => {
      ta?.focus();
      ta?.setSelectionRange(start + token.length, start + token.length);
    });
  };

  const onImageFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const src = await readImage(file, 800, true);
      if (selected?.type === 'image') updateElement(selected.id, { source: 'custom', src } as Partial<ImageElement>);
      else addElement(imageElement({ x: 2, y: 2, w: Math.min(20, doc.widthMm - 4), h: Math.min(12, doc.heightMm - 4), source: 'custom', src }));
    } catch (err) {
      toast(errorText(err), 'error');
    }
  };

  if (!staff) return <div className="page"><p className="error-box">Für die Gestaltung von Etiketten fehlt die Berechtigung.</p></div>;
  if (!loaded) return <div className="page">{error ? <p className="error-box">{error}</p> : <p className="muted">Lädt …</p>}</div>;

  const W = doc.widthMm;
  const H = doc.heightMm;
  const qrSmall = doc.elements.some((e) => e.type === 'qr' && e.w < 15);
  const noQr = !doc.elements.some((e) => e.type === 'qr');

  return (
    <div className="editor">
      <div className="editor-top">
        <Link
          to="/einstellungen/etiketten"
          className="back-link"
          onClick={(e) => {
            if (dirty && !window.confirm('Ungespeicherte Änderungen verwerfen?')) e.preventDefault();
          }}
        >
          <Icon name="chevronLeft" size={16} /> Etiketten
        </Link>
        <input className="editor-name" value={doc.name} onChange={(e) => set((d) => ({ ...d, name: e.target.value }), 'name')} aria-label="Name des Layouts" maxLength={100} />
        <span className="muted small">
          {W} × {H} mm
        </span>
        {dirty && <span className="badge badge-warn">Nicht gespeichert</span>}
        <div className="spacer" />
        <div className="editor-zoom">
          <button type="button" className="icon-btn" onClick={() => setZoom((z) => Math.max(0.5, z - 0.5))} aria-label="Verkleinern">
            −
          </button>
          <span>{Math.round(zoom * 100)} %</span>
          <button type="button" className="icon-btn" onClick={() => setZoom((z) => Math.min(12, z + 0.5))} aria-label="Vergrößern">
            +
          </button>
          <button type="button" className="btn btn-sm btn-ghost" onClick={fit}>
            Einpassen
          </button>
        </div>
        <button type="button" className="icon-btn" onClick={undo} disabled={!canUndo} title="Rückgängig (Strg+Z)">
          <Icon name="undo" />
        </button>
        <button type="button" className="icon-btn" onClick={redo} disabled={!canRedo} title="Wiederholen (Strg+Y)">
          <Icon name="redo" />
        </button>
        <button type="button" className="btn btn-primary" onClick={() => void save()} disabled={busy || (!dirty && !isNew)}>
          <Icon name="check" /> Speichern
        </button>
      </div>

      <div className="editor-body">
        <div className="editor-tools">
          <ToolButton icon="type" label="Text" onClick={() => addElement(textElement({ x: 2, y: 2, w: Math.min(30, W - 4), h: Math.min(6, H - 4), text: '{bezeichnung}', fontSize: 8 }))} />
          <ToolButton icon="qr" label="QR-Code" onClick={() => addElement(qrElement(2, 2, Math.max(MIN_QR_MM, Math.min(20, W - 4, H - 4))))} />
          <ToolButton icon="shield" label="Logo" onClick={() => addElement(imageElement({ x: 2, y: 2, w: Math.min(18, W - 4), h: Math.min(10, H - 4), source: 'logo' }))} />
          <ToolButton icon="camera" label="Foto" onClick={() => addElement(imageElement({ x: 2, y: 2, w: Math.min(20, W - 4), h: Math.min(15, H - 4), source: 'photo' }))} />
          <ToolButton
            icon="image"
            label="Bild"
            onClick={() => {
              setSelectedId(null);
              fileRef.current?.click();
            }}
          />
          <ToolButton icon="square" label="Rahmen" onClick={() => addElement(boxElement({ x: 0.5, y: 0.5, w: W - 1, h: H - 1, radius: 1 }))} />
          <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" hidden onChange={(e) => void onImageFile(e.target.files?.[0]).finally(() => (e.target.value = ''))} />
        </div>

        <div className="editor-canvas" ref={canvasRef} onPointerDown={() => setSelectedId(null)}>
          <div className="editor-stage" style={{ width: W * PX_PER_MM * zoom, height: H * PX_PER_MM * zoom }}>
            <div className="label-scale" style={{ transform: `scale(${zoom})`, ['--z' as string]: zoom }}>
              <LabelView
                layout={doc}
                data={data}
                logo={meta.settings.orgLogo}
                className="editing"
                renderOverlay={(el) => (
                  <div className={`el-overlay ${el.id === selectedId ? 'selected' : ''}`} onPointerDown={(e) => startDrag(e, el, 'move')}>
                    {el.id === selectedId &&
                      (['e', 's', 'se'] as const).map((h) => <span key={h} className={`handle handle-${h}`} onPointerDown={(e) => startDrag(e, el, h)} />)}
                  </div>
                )}
              />
            </div>
          </div>
          <div className="editor-hint muted small" onPointerDown={(e) => e.stopPropagation()}>
            Ziehen zum Verschieben · Ecke ziehen für Größe · Pfeiltasten 0,5 mm (mit Umschalt 0,1 mm) · Alt beim Ziehen: feines Raster · Entf löscht
          </div>
        </div>

        <aside className="editor-props">
          {selected ? (
            <ElementProps
              el={selected}
              W={W}
              H={H}
              onChange={(patch, key) => updateElement(selected.id, patch, key)}
              onRemove={removeSelected}
              onDuplicate={duplicateSelected}
              onReorder={reorder}
              onAlign={align}
              onPickImage={() => fileRef.current?.click()}
              textRef={textRef}
              placeholders={placeholders}
              onPlaceholder={insertPlaceholder}
              hasLogo={Boolean(meta.settings.orgLogo)}
            />
          ) : (
            <>
              <h3>Etikett</h3>
              <div className="form-grid two">
                <NumberField label="Breite" unit="mm" value={W} min={10} max={MAX_LABEL_MM} onChange={(v) => setSize(v, H)} />
                <NumberField label="Höhe" unit="mm" value={H} min={10} max={MAX_LABEL_MM} onChange={(v) => setSize(W, v)} />
              </div>
              <label className="check">
                <input type="checkbox" checked={doc.isDefault} onChange={(e) => set((d) => ({ ...d, isDefault: e.target.checked }))} />
                <span>Standardlayout beim Drucken</span>
              </label>
              <h3>Elemente</h3>
              {doc.elements.length === 0 ? (
                <p className="muted small">Links ein Element hinzufügen.</p>
              ) : (
                <ul className="layer-list">
                  {[...doc.elements].reverse().map((el) => (
                    <li key={el.id}>
                      <button type="button" onClick={() => setSelectedId(el.id)}>
                        <Icon name={el.type === 'text' ? 'type' : el.type === 'qr' ? 'qr' : el.type === 'image' ? 'image' : 'square'} size={16} />
                        <span>{el.type === 'text' ? el.text.split('\n')[0] || 'Text' : el.type === 'image' ? (el.source === 'logo' ? 'Logo' : el.source === 'photo' ? 'Materialfoto' : 'Bild') : TYPE_LABELS[el.type]}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}

          <div className="props-section">
            <h3>Vorschau mit</h3>
            <div className="input-with-btn">
              <input
                value={previewInput}
                onChange={(e) => setPreviewInput(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && void loadPreview()}
                placeholder="Materialnummer"
                aria-label="Material für die Vorschau"
              />
              <button type="button" className="btn btn-sm" onClick={() => void loadPreview()}>
                Laden
              </button>
            </div>
            <p className="muted small">{preview ? preview.label : 'Beispieldaten'}</p>
          </div>
          {(qrSmall || noQr) && (
            <p className="warn-box small">
              <Icon name="alert" size={16} />
              {noQr ? 'Das Etikett hat keinen QR-Code.' : 'QR-Codes unter 15 mm lassen sich mit manchen Scannern schlechter lesen.'}
            </p>
          )}
          {error && <p className="error-box small">{error}</p>}
        </aside>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Eigenschaften eines Elements
// ---------------------------------------------------------------------------

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="props-section">
      <h3>{title}</h3>
      {children}
    </div>
  );
}

function ElementProps({
  el,
  W,
  H,
  onChange,
  onRemove,
  onDuplicate,
  onReorder,
  onAlign,
  onPickImage,
  textRef,
  placeholders,
  onPlaceholder,
  hasLogo,
}: {
  el: LabelElement;
  W: number;
  H: number;
  onChange: (patch: Partial<LabelElement>, key?: string) => void;
  onRemove: () => void;
  onDuplicate: () => void;
  onReorder: (dir: 1 | -1) => void;
  onAlign: (how: 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom') => void;
  onPickImage: () => void;
  textRef: React.RefObject<HTMLTextAreaElement | null>;
  placeholders: { key: string; label: string }[];
  onPlaceholder: (key: string) => void;
  hasLogo: boolean;
}) {
  return (
    <>
      <div className="props-head">
        <h3>{TYPE_LABELS[el.type]}</h3>
        <div className="row">
          <button type="button" className="icon-btn" title="Nach hinten" onClick={() => onReorder(-1)}>
            <Icon name="chevronLeft" size={16} />
          </button>
          <button type="button" className="icon-btn" title="Nach vorne" onClick={() => onReorder(1)}>
            <Icon name="chevronRight" size={16} />
          </button>
          <button type="button" className="icon-btn" title="Duplizieren (Strg+D)" onClick={onDuplicate}>
            <Icon name="copy" size={16} />
          </button>
          <button type="button" className="icon-btn danger" title="Löschen (Entf)" onClick={onRemove}>
            <Icon name="trash" size={16} />
          </button>
        </div>
      </div>

      {el.type === 'text' && (
        <Section title="Inhalt">
          <textarea ref={textRef} rows={3} value={el.text} onChange={(e) => onChange({ text: e.target.value } as Partial<TextElement>, `text:${el.id}`)} className="mono-input" />
          <div className="chips">
            {placeholders.map((p) => (
              <button key={p.key} type="button" className="chip" title={p.label} onClick={() => onPlaceholder(p.key)}>
                {p.label}
              </button>
            ))}
          </div>
          <p className="muted small">Platzhalter wie {'{nummer}'} werden beim Druck ersetzt. Zeilen, deren Platzhalter alle leer sind, entfallen.</p>
        </Section>
      )}

      {el.type === 'text' && (
        <Section title="Schrift">
          <div className="form-grid two">
            <NumberField label="Größe" unit="pt" value={el.fontSize} min={3} max={72} step={0.5} onChange={(v) => onChange({ fontSize: v } as Partial<TextElement>)} />
            <label className="field compact">
              <span>Farbe</span>
              <input type="color" value={el.color} onChange={(e) => onChange({ color: e.target.value } as Partial<TextElement>, `color:${el.id}`)} />
            </label>
          </div>
          <div className="row wrap">
            <div className="segmented small">
              <button type="button" className={el.bold ? 'active' : ''} onClick={() => onChange({ bold: !el.bold } as Partial<TextElement>)}>
                <strong>F</strong>
              </button>
              <button type="button" className={el.italic ? 'active' : ''} onClick={() => onChange({ italic: !el.italic } as Partial<TextElement>)}>
                <em>K</em>
              </button>
              <button type="button" className={el.mono ? 'active' : ''} onClick={() => onChange({ mono: !el.mono } as Partial<TextElement>)} title="Schreibmaschinenschrift">
                <span className="mono">M</span>
              </button>
            </div>
            <div className="segmented small">
              {(['left', 'center', 'right'] as const).map((a) => (
                <button key={a} type="button" className={el.align === a ? 'active' : ''} onClick={() => onChange({ align: a } as Partial<TextElement>)}>
                  {a === 'left' ? 'Links' : a === 'center' ? 'Mitte' : 'Rechts'}
                </button>
              ))}
            </div>
          </div>
          <label className="check small">
            <input type="checkbox" checked={el.shrink} onChange={(e) => onChange({ shrink: e.target.checked } as Partial<TextElement>)} />
            <span>Zu langen Text automatisch verkleinern</span>
          </label>
        </Section>
      )}

      {el.type === 'image' && (
        <Section title="Bildquelle">
          <div className="segmented small">
            <button type="button" className={el.source === 'logo' ? 'active' : ''} onClick={() => onChange({ source: 'logo' } as Partial<ImageElement>)}>
              Logo
            </button>
            <button type="button" className={el.source === 'photo' ? 'active' : ''} onClick={() => onChange({ source: 'photo' } as Partial<ImageElement>)}>
              Materialfoto
            </button>
            <button type="button" className={el.source === 'custom' ? 'active' : ''} onClick={onPickImage}>
              Eigenes Bild
            </button>
          </div>
          {el.source === 'logo' && !hasLogo && <p className="muted small">Noch kein Logo hinterlegt (Einstellungen → Allgemein).</p>}
          {el.source === 'photo' && <p className="muted small">Zeigt das Foto des jeweiligen Materials (falls vorhanden).</p>}
        </Section>
      )}

      {el.type === 'box' && (
        <Section title="Darstellung">
          <div className="form-grid two">
            <NumberField label="Rahmenstärke" unit="mm" value={(el as BoxElement).borderWidth} min={0} max={5} step={0.1} onChange={(v) => onChange({ borderWidth: v } as Partial<BoxElement>)} />
            <NumberField label="Eckenradius" unit="mm" value={(el as BoxElement).radius} min={0} max={20} step={0.5} onChange={(v) => onChange({ radius: v } as Partial<BoxElement>)} />
            <label className="field compact">
              <span>Rahmenfarbe</span>
              <input type="color" value={el.borderColor} onChange={(e) => onChange({ borderColor: e.target.value } as Partial<BoxElement>, `bc:${el.id}`)} />
            </label>
            <label className="field compact">
              <span>Füllung</span>
              <span className="row">
                <input
                  type="color"
                  value={el.fill === 'transparent' ? '#ffffff' : el.fill}
                  disabled={el.fill === 'transparent'}
                  onChange={(e) => onChange({ fill: e.target.value } as Partial<BoxElement>, `fill:${el.id}`)}
                />
                <label className="check small">
                  <input type="checkbox" checked={el.fill === 'transparent'} onChange={(e) => onChange({ fill: e.target.checked ? 'transparent' : '#e2e8f0' } as Partial<BoxElement>)} />
                  <span>keine</span>
                </label>
              </span>
            </label>
          </div>
        </Section>
      )}

      <Section title="Position & Größe">
        <div className="form-grid two">
          <NumberField label="X (links)" unit="mm" value={el.x} min={0} max={W} onChange={(v) => onChange({ x: v })} />
          <NumberField label="Y (oben)" unit="mm" value={el.y} min={0} max={H} onChange={(v) => onChange({ y: v })} />
          {el.type === 'qr' ? (
            <NumberField label="Kantenlänge" unit="mm" value={el.w} min={MIN_QR_MM} max={Math.min(W, H)} onChange={(v) => onChange({ w: v, h: v })} />
          ) : (
            <>
              <NumberField label="Breite" unit="mm" value={el.w} min={1} max={W} onChange={(v) => onChange({ w: v })} />
              <NumberField label="Höhe" unit="mm" value={el.h} min={el.type === 'box' ? 0.2 : 1} max={H} onChange={(v) => onChange({ h: v })} />
            </>
          )}
        </div>
        <div className="align-row">
          {(
            [
              ['left', 'Links'],
              ['center', 'Mitte'],
              ['right', 'Rechts'],
              ['top', 'Oben'],
              ['middle', 'Mittig'],
              ['bottom', 'Unten'],
            ] as const
          ).map(([k, label]) => (
            <button key={k} type="button" className="btn btn-sm btn-ghost" onClick={() => onAlign(k)}>
              {label}
            </button>
          ))}
        </div>
      </Section>
    </>
  );
}
