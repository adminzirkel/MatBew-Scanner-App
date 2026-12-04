import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Issue, LoginResult, Material, MaterialDetail, WorkshopDocument, WorkshopItem, WorkshopOrder } from '../shared/types';
import { Core } from './core';

let dir: string;
let core: Core;

async function call<T = unknown>(method: string, p: string, body?: unknown, token?: string): Promise<T> {
  const res = await core.handle({ method, path: p, body, token, client: 'test' });
  if (res.status !== 200) throw Object.assign(new Error((res.body as { error: string }).error), { status: res.status });
  return res.body as T;
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'matbew-workshop-'));
  core = Core.open({ dataDir: dir, appVersion: 'test', scheduler: false });
});

afterEach(async () => {
  await core.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

// kleinstes gültiges PDF bzw. JPEG (nur Kopf)
const PDF = `data:application/pdf;base64,${Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF').toString('base64')}`;
const JPEG = `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 0xff, 0xd9]).toString('base64')}`;

async function setup() {
  const t = (
    await call<LoginResult>('POST', '/setup', {
      orgName: 'Testorganisation',
      admin: { username: 'admin', displayName: 'Admin Test', password: 'Test-Passwort-123' },
    })
  ).token;
  const create = async (sn: string) => (await call<Material[]>('POST', '/materials', { name: 'Handfunkgerät', serialNumber: sn }, t))[0]!;
  return { t, a: await create('FNR-1'), b: await create('FNR-2'), c: await create('FNR-3') };
}

describe('Werkstatt', () => {
  it('gibt Geräte mit Übergabebeleg ab und holt sie per Scan zurück', async () => {
    const { t, a, b, c } = await setup();
    await call<Issue>('POST', '/issues', { lines: [{ materialId: c.id, recipient: 'OFw Krüger' }] }, t);
    await expect(call('POST', '/workshop/orders', { items: [] }, t)).rejects.toThrow(/mindestens ein Gerät/);
    await expect(call('POST', '/workshop/orders', { items: [{ materialId: c.id }] }, t)).rejects.toThrow(/ausgegeben/);
    await expect(call('POST', '/workshop/orders', { items: [{ materialId: a.id }], documents: [{ fileName: 'x.pdf', data: JPEG.replace('image/jpeg', 'application/pdf') }] }, t)).rejects.toThrow(
      /beschädigt/,
    );
    await expect(call('POST', '/workshop/orders', { items: [{ materialId: a.id }], documents: [{ fileName: 'x.exe', data: 'data:application/x-msdownload;base64,TVo=' }] }, t)).rejects.toThrow(
      /nur PDF/,
    );
    expect(await call<WorkshopOrder[]>('GET', '/workshop/orders', undefined, t)).toEqual([]); // nichts halb angelegt

    const order = await call<WorkshopOrder>(
      'POST',
      '/workshop/orders',
      {
        workshop: 'Instandsetzung Nord',
        orderNumber: 'WA-4711',
        items: [
          { materialId: a.id, defect: 'Display dunkel' },
          { materialId: b.id, defect: 'Akku defekt' },
        ],
        documents: [{ fileName: 'C:\\Scans\\Übergabe 03.12..pdf', data: PDF }],
      },
      t,
    );
    expect(order).toMatchObject({ number: expect.stringMatching(/^W-\d{4}-0001$/), workshop: 'Instandsetzung Nord', orderNumber: 'WA-4711', closedAt: null, sentBy: 'Admin Test' });
    expect(order.items.map((i) => [i.materialIdent, i.defect, i.returnedAt])).toEqual([
      ['FNR-1', 'Display dunkel', null],
      ['FNR-2', 'Akku defekt', null],
    ]);
    expect(order.documents).toEqual([expect.objectContaining({ kind: 'handover', fileName: 'Übergabe 03.12.pdf', mime: 'application/pdf' })]);
    const doc = await call<WorkshopDocument & { data: string }>('GET', `/workshop/documents/${order.documents[0]!.id}`, undefined, t);
    expect(doc.data).toBe(PDF);
    let detail = await call<MaterialDetail>('GET', `/materials/${a.id}`, undefined, t);
    expect(detail.material.status).toBe('repair');
    expect(detail.movements[0]).toMatchObject({ type: 'workshop', note: expect.stringMatching(/an Werkstatt Instandsetzung Nord.*Display dunkel/) });
    // nicht zweimal in die Werkstatt; nicht ausgebbar
    await expect(call('POST', '/workshop/orders', { items: [{ materialId: a.id }] }, t)).rejects.toThrow(/bereits in der Werkstatt/);
    await expect(call('POST', '/issues', { lines: [{ materialId: a.id, recipient: 'X' }] }, t)).rejects.toThrow();
    expect(await call<string[]>('GET', '/workshop/workshops', undefined, t)).toEqual(['Instandsetzung Nord']);

    // Rückkehr per Scan: Eintrag zum Gerät finden
    const item = await call<WorkshopItem>('GET', `/workshop/open-item?materialId=${a.id}`, undefined, t);
    expect(item).toMatchObject({ orderNumber: order.number, materialIdent: 'FNR-1' });
    await expect(call('GET', `/workshop/open-item?materialId=${c.id}`, undefined, t)).rejects.toThrow(/nicht in der Werkstatt/);
    let [after] = await call<WorkshopOrder[]>('POST', '/workshop/returns', { items: [{ itemId: item.id, outcome: 'repaired', note: 'Display getauscht' }] }, t);
    expect(after!.closedAt).toBeNull();
    expect(after!.items[0]).toMatchObject({ outcome: 'repaired', returnNote: 'Display getauscht', returnedBy: 'Admin Test' });
    expect((await call<MaterialDetail>('GET', `/materials/${a.id}`, undefined, t)).material.status).toBe('active');
    await expect(call('POST', '/workshop/returns', { items: [{ itemId: item.id }] }, t)).rejects.toThrow(/bereits aus der Werkstatt zurück/);

    // nicht instandsetzbar → ausgemustert, Auftrag abgeschlossen; Rückgabebeleg nachträglich
    [after] = await call<WorkshopOrder[]>('POST', '/workshop/returns', { items: [{ itemId: after!.items[1]!.id, outcome: 'retired' }] }, t);
    expect(after!.closedAt).not.toBeNull();
    expect((await call<MaterialDetail>('GET', `/materials/${b.id}`, undefined, t)).material.status).toBe('retired');
    const back = await call<WorkshopDocument>('POST', `/workshop/orders/${order.id}/documents`, { fileName: 'Bericht', data: JPEG, kind: 'return' }, t);
    expect(back).toMatchObject({ kind: 'return', fileName: 'Bericht.jpg' });
    expect((await call<WorkshopOrder[]>('GET', `/workshop/orders?materialId=${b.id}`, undefined, t)).map((o) => o.documents.length)).toEqual([2]);
    await call('DELETE', `/workshop/documents/${back.id}`, undefined, t);
    expect((await call<WorkshopOrder>('GET', `/workshop/orders/${order.id}`, undefined, t)).documents).toHaveLength(1);
    expect(await call<WorkshopOrder[]>('GET', '/workshop/orders?status=open', undefined, t)).toEqual([]);
    expect((await call<WorkshopOrder[]>('GET', '/workshop/orders?search=WA-4711', undefined, t)).map((o) => o.number)).toEqual([order.number]);
  });

  it('schließt den Werkstatt-Eintrag, wenn der Zustand von Hand geändert wird', async () => {
    const { t, a } = await setup();
    const order = await call<WorkshopOrder>('POST', '/workshop/orders', { items: [{ materialId: a.id }] }, t);
    await call('POST', `/materials/${a.id}/status`, { status: 'active' }, t);
    const after = await call<WorkshopOrder>('GET', `/workshop/orders/${order.id}`, undefined, t);
    expect(after.items[0]).toMatchObject({ outcome: 'other', returnNote: 'Zustand geändert: Verfügbar' });
    expect(after.closedAt).not.toBeNull();
    // danach wieder abgebbar, auch in einen bestehenden Auftrag
    const more = await call<WorkshopOrder>('POST', `/workshop/orders/${order.id}/items`, { items: [{ materialId: a.id, defect: 'erneut' }] }, t);
    expect([more.closedAt, more.items.length]).toEqual([null, 2]);
    const edited = await call<WorkshopOrder>('PUT', `/workshop/orders/${order.id}`, { orderNumber: 'WA-1' }, t);
    expect(edited.orderNumber).toBe('WA-1');
  });
});
