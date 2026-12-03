import { describe, expect, it } from 'vitest';
import { decodeCsvBytes, parseCsv, toCsv } from './csv';
import { MATERIAL_IMPORT_FIELDS, suggestMapping } from './importSpec';

describe('CSV lesen', () => {
  it('liest den eigenen Export wieder ein (Semikolon, BOM, Anführungszeichen, entschärfte Formeln)', () => {
    const csv = toCsv(
      ['Bezeichnung', 'Notizen'],
      [
        ['Bohrer; 10 mm', 'sagt "hallo"\nzweite Zeile'],
        ['=SUMME(A1)', ''],
      ],
    );
    expect(parseCsv(csv)).toEqual([
      ['Bezeichnung', 'Notizen'],
      ['Bohrer; 10 mm', 'sagt "hallo"\nzweite Zeile'],
      ['=SUMME(A1)', ''],
    ]);
  });

  it('erkennt Komma und Tabulator als Trennzeichen und überspringt Leerzeilen', () => {
    expect(parseCsv('a,b\r\n1,"2,5"\r\n\r\n')).toEqual([
      ['a', 'b'],
      ['1', '2,5'],
    ]);
    expect(parseCsv('a\tb\n1\t2')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });

  it('liest UTF-8 und ANSI (Windows-1252) mit Umlauten', () => {
    expect(decodeCsvBytes(new TextEncoder().encode('Prüfung;Größe'))).toBe('Prüfung;Größe');
    expect(decodeCsvBytes(new Uint8Array([0x50, 0x72, 0xfc, 0x66, 0x75, 0x6e, 0x67]))).toBe('Prüfung');
  });

  it('ordnet übliche Spaltenüberschriften automatisch zu', () => {
    expect(suggestMapping(['Nummer', 'Bezeichnung', 'Menge', 'Lager', 'Seriennr.', 'QR-Code', 'Irgendwas'], MATERIAL_IMPORT_FIELDS)).toEqual([
      '',
      'name',
      'quantity',
      'location',
      'serialNumber',
      '',
      '',
    ]);
    // Versorgungsnummer unter üblichen Überschriften, ein Feld nur einmal
    expect(suggestMapping(['VersNr', 'Fertigungsnummer', 'Versorgungsnummer'], MATERIAL_IMPORT_FIELDS)).toEqual(['supplyNumber', 'serialNumber', '']);
  });
});

describe('Ausgabeliste: Seiten', () => {
  it('verteilt Zeilen auf 19 + 21 je Seite und füllt mit Leerzeilen auf', async () => {
    const { paginateSheet } = await import('./issueSheet');
    expect(paginateSheet([]).map((p) => p.length)).toEqual([19]);
    const pages = paginateSheet(Array.from({ length: 25 }, (_, i) => i));
    expect(pages.map((p) => p.length)).toEqual([19, 21]);
    expect(pages[1]!.filter((r) => r !== null)).toEqual([19, 20, 21, 22, 23, 24]);
    expect(paginateSheet(Array.from({ length: 40 }, (_, i) => i)).map((p) => p.length)).toEqual([19, 21]);
  });
});
