/**
 * Kennung eines Materials (Seriennummer, sonst Versorgungsnummer). Ist sie nicht eindeutig
 * (`identShared`), steht die Materialnummer klein dahinter.
 */
import { materialIdent } from '../../shared/materialInfo';
import type { Material } from '../../shared/types';

export function Ident({ m }: { m: Pick<Material, 'serialNumber' | 'supplyNumber' | 'number' | 'identShared'> }) {
  return (
    <>
      {materialIdent(m)}
      {m.identShared && (
        <span className="ident-extra" title="Versorgungsnummer mehrfach vergeben – zur Unterscheidung die Materialnummer">
          {m.number}
        </span>
      )}
    </>
  );
}
