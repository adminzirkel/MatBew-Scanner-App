import { useEffect, useMemo, useState } from 'react';
import type { AppSettings, Issue, IssueLine, IssueSheetSettings } from '../../../shared/types';
import { Icon } from '../../components/Icons';
import { ISSUE_SHEET_PAGE, IssueSheet, SheetPreview } from '../../components/IssueSheet';
import { PrintPortal } from '../../components/PrintPortal';
import { useToast } from '../../components/Toast';
import { apiPut, errorText } from '../../lib/api';
import { printPages } from '../../lib/print';
import { useSession } from '../../lib/session';
import { todayIso } from '../../lib/format';

function sampleIssue(settings: AppSettings): Issue {
  const now = new Date().toISOString();
  const today = todayIso();
  const line = (id: number, number: string, name: string, sheetNumber: string, recipient: string, quantity = 1, unit = 'EA'): IssueLine => ({
    id,
    issueId: 1,
    materialId: id,
    materialNumber: number,
    materialName: name,
    serialNumber: '',
    unit,
    quantity,
    returnedQty: 0,
    consumed: false,
    returnedAt: null,
    returnNote: '',
    recipient,
    sheetName: name,
    sheetNumber,
    sheetDate: today,
    bulk: quantity !== 1,
    accessories: name.startsWith('Funkgerät') ? [{ typeId: 1, short: 'FSP', name: 'Frequenzspeicher', qty: 2, returned: 0 }] : [],
    transferredTo: null,
    transferredNumber: '',
  });
  const p = settings.numberPrefix;
  const n = (i: number) => `${p}${String(i).padStart(settings.numberDigits, '0')}`;
  return {
    id: 1,
    kind: 'issue',
    number: `${settings.issuePrefix}${new Date().getFullYear()}-0001`,
    unitName: settings.issueSheet.unitName || '2./Beispielbataillon 1',
    recipients: 'OFw Muster, HptGefr Beispiel',
    issuedAt: now,
    issuedBy: 'Lager',
    dueAt: todayIso(settings.issueDueWeeks * 7),
    purpose: 'Übung',
    note: '',
    signedAt: null,
    closedAt: null,
    renewedFrom: null,
    renewedFromNumber: '',
    renewedFromAll: [],
    lines: [
      line(1, n(12), 'Funkgerät HRT 7000', 'SN-2025-0815', 'OFw Muster'),
      line(2, n(13), 'Akku für Funkgerät', '6140-12-345-6789', 'OFw Muster'),
      line(3, n(27), 'Warnweste Gr. L', '8415-12-111-2222', 'HptGefr Beispiel', 2),
    ],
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
        <h2>Vordruck</h2>
        <p className="muted small">
          Die Ausgabeliste folgt dem Vordruck Bw-2522/V-02.04 (DIN A4 quer, 19 Zeilen auf Seite 1, 21 auf jeder weiteren Seite). Menge, Bezeichnung,
          Versorgungs- bzw. Seriennummer, Empfänger und Ausgabedatum trägt MatBew ein, Unterschrift und Namenszeichen kommen von Hand dazu.
        </p>
        <label className="field">
          <span>Überschrift</span>
          <input value={sheet.title} onChange={(e) => set('title', e.target.value)} maxLength={120} />
        </label>
        <label className="field">
          <span>Einheit/Teileinheit (Vorschlag für neue Ausgaben)</span>
          <input value={sheet.unitName} onChange={(e) => set('unitName', e.target.value)} maxLength={200} placeholder="leer = von Hand eintragen" />
        </label>
        <label className="field">
          <span>Formularnummer in der Fußzeile</span>
          <input value={sheet.formCode} onChange={(e) => set('formCode', e.target.value)} maxLength={60} />
        </label>
        <div className="row end">
          <button type="button" className="btn" onClick={() => void printPages(ISSUE_SHEET_PAGE)}>
            <Icon name="printer" /> Probedruck
          </button>
          <button type="button" className="btn btn-primary" onClick={() => void save()} disabled={busy}>
            <Icon name="check" /> Speichern
          </button>
        </div>
      </section>
      <section className="card">
        <h2>Vorschau</h2>
        <SheetPreview>
              <IssueSheet issue={issue} settings={settings} />
            </SheetPreview>
      </section>
      <PrintPortal>
        <IssueSheet issue={issue} settings={settings} />
      </PrintPortal>
    </div>
  );
}
