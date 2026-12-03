import QRCode from 'qrcode';
import { useMemo } from 'react';

/** QR-Code als SVG-Pfad – gestochen scharf in jeder Größe und beim Druck. */
export function QrSvg({ value, className }: { value: string; className?: string }) {
  const { path, size } = useMemo(() => {
    const qr = QRCode.create(value, { errorCorrectionLevel: 'M' });
    const n = qr.modules.size;
    const data = qr.modules.data;
    let d = '';
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        if (data[y * n + x]) d += `M${x} ${y}h1v1h-1z`;
      }
    }
    return { path: d, size: n };
  }, [value]);
  // 1 Modul Ruhezone ringsum (das Etikett selbst bietet weiteren Rand)
  return (
    <svg className={className} viewBox={`-1 -1 ${size + 2} ${size + 2}`} shapeRendering="crispEdges" preserveAspectRatio="xMidYMid meet">
      <rect x={-1} y={-1} width={size + 2} height={size + 2} fill="#fff" />
      <path d={path} fill="#000" />
    </svg>
  );
}
