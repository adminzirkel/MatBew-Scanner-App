/**
 * Belege der Werkstatt: als Foto mit der Webcam aufnehmen oder als Datei (PDF/Bild vom
 * Dokumentenscanner) wählen, ansehen, drucken, speichern. Bilder verlassen den Rechner nicht.
 */
import { useEffect, useRef, useState } from 'react';
import type { WorkshopDocument } from '../../shared/types';
import { WORKSHOP_DOCUMENT_LABELS } from '../../shared/types';
import { useScanner } from '../hooks/useScanner';
import { apiDelete, apiGet, errorText } from '../lib/api';
import { formatBytes, isImage, openDocument, readDocumentFile, saveDocument, type PendingDocument } from '../lib/documents';
import { formatDateTime } from '../lib/format';
import { A4_PAGE, printPages } from '../lib/print';
import { cameraErrorText } from './CameraPanel';
import { Icon } from './Icons';
import { Modal, confirmDialog } from './Modal';
import { PrintPortal } from './PrintPortal';
import { useToast } from './Toast';

/** Längste Kante eines Belegfotos (gut lesbar, Datei bleibt klein). */
const PHOTO_MAX_PX = 2400;

/** Belegfoto mit der Webcam: mehrere Aufnahmen möglich (z. B. mehrseitiger Beleg). */
export function DocumentCamera({ onCapture, onClose }: { onCapture: (doc: PendingDocument) => void; onClose: () => void }) {
  const { settings, cameraOpen, setCameraOpen } = useScanner();
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [count, setCount] = useState(0);
  const [flash, setFlash] = useState(false);

  // das Scan-Kamerafenster schließen, sonst ist die Kamera belegt
  useEffect(() => {
    if (cameraOpen) setCameraOpen(false);
  }, []); // eslint-disable-line

  useEffect(() => {
    let stopped = false;
    let stream: MediaStream | null = null;
    void (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: settings.cameraId
            ? { deviceId: { exact: settings.cameraId }, width: { ideal: 1920 }, height: { ideal: 1080 } }
            : { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } },
        });
        if (stopped) return stream.getTracks().forEach((t) => t.stop());
        const el = video.current!;
        el.srcObject = stream;
        await el.play().catch(() => undefined);
        setReady(true);
      } catch (err) {
        if (!stopped) setError(cameraErrorText(err));
      }
    })();
    return () => {
      stopped = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [settings.cameraId]);

  const capture = () => {
    const el = video.current;
    if (!el || !el.videoWidth) return;
    const scale = Math.min(1, PHOTO_MAX_PX / Math.max(el.videoWidth, el.videoHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(el.videoWidth * scale);
    canvas.height = Math.round(el.videoHeight * scale);
    const ctx = canvas.getContext('2d')!;
    if (settings.cameraMirror) {
      ctx.translate(canvas.width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(el, 0, 0, canvas.width, canvas.height);
    const n = count + 1;
    const stamp = new Date().toISOString().slice(0, 16).replace('T', '_').replace(':', '-');
    onCapture({ fileName: `Beleg_${stamp}${n > 1 ? `_${n}` : ''}.jpg`, data: canvas.toDataURL('image/jpeg', 0.85) });
    setCount(n);
    setFlash(true);
    setTimeout(() => setFlash(false), 250);
  };

  return (
    <Modal
      title="Beleg fotografieren"
      onClose={onClose}
      wide
      footer={
        <>
          <span className="muted small">{count ? `${count} ${count === 1 ? 'Foto' : 'Fotos'} aufgenommen` : 'Beleg flach und vollständig ins Bild legen.'}</span>
          <span className="spacer" />
          <button type="button" className="btn" onClick={onClose}>
            {count ? 'Fertig' : 'Abbrechen'}
          </button>
          <button type="button" className="btn btn-primary" disabled={!ready} onClick={capture}>
            <Icon name="camera" /> Aufnehmen
          </button>
        </>
      }
    >
      <div className={`doc-camera ${flash ? 'flash' : ''}`}>
        <video ref={video} muted playsInline className={settings.cameraMirror ? 'mirror' : ''} aria-label="Kamerabild" />
        {!ready && !error && <div className="camera-overlay">Kamera wird gestartet …</div>}
        {error && (
          <div className="camera-overlay error" role="alert">
            {error}
          </div>
        )}
      </div>
    </Modal>
  );
}

/** Neue Belege sammeln (vor dem Speichern): Foto oder Datei, mit Vorschau und Entfernen. */
export function DocumentPicker({ value, onChange, label = 'Übergabebeleg' }: { value: PendingDocument[]; onChange: (docs: PendingDocument[]) => void; label?: string }) {
  const toast = useToast();
  const [camera, setCamera] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const latest = useRef(value);
  latest.current = value;
  const add = (doc: PendingDocument) => onChange([...latest.current, doc]);

  const pick = async (files: FileList | null) => {
    for (const f of Array.from(files ?? [])) {
      try {
        add(await readDocumentFile(f));
      } catch (err) {
        toast(errorText(err), 'error');
      }
    }
    if (file.current) file.current.value = '';
  };

  return (
    <div className="doc-picker">
      <div className="row">
        <button type="button" className="btn" onClick={() => setCamera(true)}>
          <Icon name="camera" /> {label} fotografieren
        </button>
        <button type="button" className="btn" onClick={() => file.current?.click()}>
          <Icon name="file" /> Datei wählen (PDF, Bild)
        </button>
        <input
          ref={file}
          type="file"
          accept="application/pdf,image/jpeg,image/png,image/webp"
          multiple
          hidden
          onChange={(e) => void pick(e.target.files)}
          aria-label={`${label} als Datei`}
          data-testid="document-file"
        />
      </div>
      {value.length > 0 && (
        <ul className="doc-thumbs">
          {value.map((d, i) => (
            <li key={`${d.fileName}-${i}`}>
              {isImage(d.data) ? <img src={d.data} alt="" /> : <span className="doc-icon">PDF</span>}
              <span className="doc-name" title={d.fileName}>
                {d.fileName}
              </span>
              <button type="button" className="icon-btn" onClick={() => onChange(value.filter((_, n) => n !== i))} aria-label={`${d.fileName} entfernen`} title="Entfernen">
                <Icon name="x" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {camera && <DocumentCamera onCapture={add} onClose={() => setCamera(false)} />}
    </div>
  );
}

/** Gespeicherten Beleg ansehen: Bilder direkt, PDF im Standardprogramm; drucken und speichern. */
export function DocumentViewer({ doc, onClose, onDeleted, canDelete }: { doc: WorkshopDocument; onClose: () => void; onDeleted?: () => void; canDelete?: boolean }) {
  const toast = useToast();
  const [data, setData] = useState<string | null>(null);
  const [printing, setPrinting] = useState(false);
  useEffect(() => {
    let cancelled = false;
    apiGet<{ data: string }>(`/workshop/documents/${doc.id}`)
      .then((r) => !cancelled && setData(r.data))
      .catch((err) => !cancelled && toast(errorText(err), 'error'));
    return () => {
      cancelled = true;
    };
  }, [doc.id]); // eslint-disable-line

  useEffect(() => {
    if (!printing) return;
    void printPages(A4_PAGE).then((r) => {
      if (!r.ok && r.error) toast(`Drucken fehlgeschlagen: ${r.error}`, 'error');
      setPrinting(false);
    });
  }, [printing]); // eslint-disable-line

  const image = isImage(doc.mime);
  const run = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
    } catch (err) {
      toast(errorText(err), 'error');
    }
  };
  const remove = async () => {
    if (!confirmDialog(`Beleg „${doc.fileName}“ löschen?`)) return;
    await run(async () => {
      await apiDelete(`/workshop/documents/${doc.id}`);
      toast('Beleg gelöscht.');
      onDeleted?.();
      onClose();
    });
  };

  return (
    <Modal
      title={`${WORKSHOP_DOCUMENT_LABELS[doc.kind]}: ${doc.fileName}`}
      onClose={onClose}
      wide
      footer={
        <>
          {canDelete && (
            <button type="button" className="btn btn-danger" onClick={() => void remove()}>
              <Icon name="trash" /> Löschen
            </button>
          )}
          <span className="spacer" />
          <button type="button" className="btn" disabled={!data} onClick={() => void run(() => saveDocument({ fileName: doc.fileName, data: data! }))}>
            <Icon name="download" /> Speichern unter …
          </button>
          {image ? (
            <button type="button" className="btn btn-primary" disabled={!data || printing} onClick={() => setPrinting(true)}>
              <Icon name="printer" /> Drucken
            </button>
          ) : (
            <button type="button" className="btn btn-primary" disabled={!data} onClick={() => void run(() => openDocument({ fileName: doc.fileName, data: data! }))}>
              <Icon name="file" /> Öffnen (Anzeigen/Drucken)
            </button>
          )}
        </>
      }
    >
      <p className="small muted">
        {formatBytes(doc.size)} · {formatDateTime(doc.createdAt)}
        {doc.createdBy ? ` · ${doc.createdBy}` : ''}
      </p>
      {!data ? (
        <p className="muted">Lädt …</p>
      ) : image ? (
        <div className="doc-view">
          <img src={data} alt={doc.fileName} />
        </div>
      ) : (
        <div className="doc-pdf">
          <span className="doc-icon large">PDF</span>
          <p>PDF-Belege öffnet MatBew im PDF-Programm des Rechners. Dort lassen sie sich ansehen und drucken.</p>
        </div>
      )}
      {printing && data && (
        <PrintPortal>
          <div className="doc-print">
            <img src={data} alt="" />
          </div>
        </PrintPortal>
      )}
    </Modal>
  );
}

/** Liste gespeicherter Belege; Klick öffnet die Ansicht. */
export function DocumentList({ documents, canDelete, onChanged }: { documents: WorkshopDocument[]; canDelete?: boolean; onChanged?: () => void }) {
  const [open, setOpen] = useState<WorkshopDocument | null>(null);
  if (!documents.length) return <p className="muted small">Kein Beleg hinterlegt.</p>;
  return (
    <>
      <ul className="doc-list">
        {documents.map((d) => (
          <li key={d.id}>
            <button type="button" className="doc-item" onClick={() => setOpen(d)} aria-label={`Beleg ${d.fileName} anzeigen`}>
              <span className="doc-icon">{isImage(d.mime) ? <Icon name="image" size={16} /> : 'PDF'}</span>
              <span className="doc-name">
                {d.fileName}
                <span className="cell-sub">
                  {WORKSHOP_DOCUMENT_LABELS[d.kind]} · {formatBytes(d.size)}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      {open && <DocumentViewer doc={open} onClose={() => setOpen(null)} canDelete={canDelete} onDeleted={onChanged} />}
    </>
  );
}
