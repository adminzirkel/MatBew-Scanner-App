import { useEffect, useMemo, useState } from 'react';
import type { AppSettings, Issue, IssueSheetSettings } from '../../../shared/types';
import { Icon } from '../../components/Icons';
import { IssueSheet, SHEET_PLACEHOLDERS } from '../../components/IssueSheet';
import { PrintPortal } from '../../components/PrintPortal';
import { useToast } from '../../components/Toast';
import { apiPut, errorText } from '../../lib/api';
import { printPages } from '../../lib/print';
import { useSession } from '../../lib/session';
import { todayIso } from '../../lib/format';

function sampleIssue(settings: AppSettings): Issue {
  const now = new Date().toISOString();
  const line = (id: number, number: string, name: string, serial: string, quantity = 1, unit = 'Stück') => ({
    id,
    issueId: 1,
    materialId: id,
    materialNumber: number,
    materialName: name,
    serialNumber: serial,
    unit,
    quantity,
    returnedQty: 0,
    consumed: false,
    returnedAt: null,
    returnNote: '',
  });
  const p = settings.numberPrefix;
  const n = (i: number) => `${p}${String(i).padStart(settings.numberDigits, '0')}`;
  return {
    id: 1,
    number: `${settings.issuePrefix}${new Date().getFullYear()}-0001`,
    personId: null,
    personName: 'Max Mustermann',
    personUnit: 'Logistik',
    issuedAt: now,
    issuedBy: 'Lager',
    dueAt: todayIso(14),
    purpose: 'Übung',
    note: '',
    signedAt: null,
    closedAt: null,
    lines: [line(1, n(12), 'Funkgerät HRT 7000', 'SN-2025-0815'), line(2, n(13), 'Akku für Funkgerät', 'AK-4471'), line(3, n(27), 'Warnweste Gr. L', '', 2)],
  };
}

export function IssueSheetSettingsPage() {
  const { meta, reloadMeta } = useSession();
  const toast = useToast();
  const [sheet, setSheet] = useState<IssueSheetSettings>(meta.settings.issueSheet);
  const [busy, setBusy] = useState(false);
  useEffect(() => setSheet(meta.settings.issueSheet), [meta.settings.issueSheet]);
  const settings = useMemo(() => ({ ...meta.settings, issueSheet: sheet }), [meta.settings, sheet]);
  const issue = useMemo(() => sampleIssue(meta.settings), [meta.settings]);
  const set = <K extends keyof IssueSheetSettings>(k: K, v: IssueSheetSettings[K]) => setSheet((s) => ({ ...s, [k]: v }));

  const save = async () => {
    setBusy(true);
    try {
      await apiPut('/settings', { issueSheet: sheet });
      await reloadMeta();
      toast('Ausgabeliste gespeichert.');
    } catch (err) {
      toast(errorText(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="sheet-settings">
      <section className="card form-stack">
        <h2>Texte der Ausgabeliste</h2>
        <label className="field">
          <span>Überschrift</span>
          <input value={sheet.title} onChange={(e) => set('title', e.target.value)} maxLength={120} />
        </label>
        <label className="field">
          <span>Einleitung über der Tabelle</span>
          <textarea rows={2} value={sheet.intro} onChange={(e) => set('intro', e.target.value)} maxLength={1000} />
        </label>
        <label className="field">
          <span>Bedingungen / Erklärung über den Unterschriften</span>
          <textarea rows={5} value={sheet.terms} onChange={(e) => set('terms', e.target.value)} maxLength={4000} />
        </label>
        <div className="form-grid">
          <label className="field">
            <span>Unterschrift links</span>
            <input value={sheet.signatureIssuer} onChange={(e) => set('signatureIssuer', e.target.value)} maxLength={60} />
          </label>
          <label className="field">
            <span>Unterschrift rechts</span>
            <input value={sheet.signatureRecipient} onChange={(e) => set('signatureRecipient', e.target.value)} maxLength={60} />
          </label>
        </div>
        <label className="field">
          <span>Fußzeile</span>
          <input value={sheet.footer} onChange={(e) => set('footer', e.target.value)} maxLength={500} placeholder="z. B. Anschrift, Telefon des Lagers" />
        </label>
        <label className="check">
          <input type="checkbox" checked={sheet.showLogo} onChange={(e) => set('showLogo', e.target.checked)} />
          <span>Logo anzeigen</span>
        </label>
        <label className="check">
          <input type="checkbox" checked={sheet.showSerial} onChange={(e) => set('showSerial', e.target.checked)} />
          <span>Spalte „Seriennummer“ anzeigen</span>
        </label>
        <p className="muted small">
          Platzhalter: {SHEET_PLACEHOLDERS.map((p) => `{${p.key}}`).join(', ')} – werden beim Drucken ersetzt (z. B. „Rückgabe bis spätestens {'{rueckgabe}'}“).
        </p>
        <div className="row end">
          <button type="button" className="btn" onClick={() => void printPages({ widthMm: 210, heightMm: 297, marginMm: 12 })}>
            <Icon name="printer" /> Probedruck
          </button>
          <button type="button" className="btn btn-primary" onClick={() => void save()} disabled={busy}>
            <Icon name="check" /> Speichern
          </button>
        </div>
      </section>
      <section className="card">
        <h2>Vorschau</h2>
        <div className="sheet-preview">
          <div className="sheet-scale">
            <IssueSheet issue={issue} settings={settings} />
          </div>
        </div>
      </section>
      <PrintPortal>
        <IssueSheet issue={issue} settings={settings} />
      </PrintPortal>
    </div>
  );
}
