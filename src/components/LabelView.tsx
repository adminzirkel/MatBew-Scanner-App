/**
 * Ein Etikett, maßstabsgetreu in Millimetern (CSS mm/pt) – für Vorschau, Editor und Druck.
 */
import { useLayoutEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import { fillTemplate } from '../../shared/labelLayout';
import { qrPayload } from '../../shared/qrCode';
import type { LabelElement, LabelLayout, TextElement } from '../../shared/types';
import { QrSvg } from './QrSvg';

export interface LabelData {
  values: Record<string, string>;
  code: string;
  photo?: string | null;
}

export function LabelView({
  layout,
  data,
  logo,
  className,
  renderOverlay,
}: {
  layout: Pick<LabelLayout, 'widthMm' | 'heightMm' | 'elements'>;
  data: LabelData;
  logo: string | null;
  className?: string;
  /** Editor: Rahmen/Anfasser über einem Element. */
  renderOverlay?: (el: LabelElement) => ReactNode;
}) {
  return (
    <div className={`label ${className ?? ''}`} style={{ width: `${layout.widthMm}mm`, height: `${layout.heightMm}mm` }}>
      {layout.elements.map((el) => (
        <div key={el.id} className={`label-el label-${el.type}`} style={box(el)}>
          <ElementContent el={el} data={data} logo={logo} />
          {renderOverlay?.(el)}
        </div>
      ))}
    </div>
  );
}

function box(el: LabelElement): CSSProperties {
  return { left: `${el.x}mm`, top: `${el.y}mm`, width: `${el.w}mm`, height: `${el.h}mm` };
}

function ElementContent({ el, data, logo }: { el: LabelElement; data: LabelData; logo: string | null }) {
  switch (el.type) {
    case 'text':
      return <LabelText el={el} text={fillTemplate(el.text, data.values)} />;
    case 'qr':
      return <QrSvg value={qrPayload(data.code)} className="label-qr-svg" />;
    case 'image': {
      const src = el.source === 'logo' ? logo : el.source === 'photo' ? data.photo : el.src;
      return src ? <img src={src} alt="" className="label-img" draggable={false} /> : <div className="label-img-empty">{el.source === 'logo' ? 'Logo' : el.source === 'photo' ? 'Foto' : 'Bild'}</div>;
    }
    case 'box':
      return (
        <div
          className="label-box"
          style={{
            borderWidth: `${el.borderWidth}mm`,
            borderColor: el.borderColor,
            borderStyle: el.borderWidth > 0 ? 'solid' : 'none',
            background: el.fill,
            borderRadius: `${el.radius}mm`,
          }}
        />
      );
  }
}

/** Text: verkleinert sich bei Bedarf, bis er in seinen Rahmen passt (min. 3 pt). */
function LabelText({ el, text }: { el: TextElement; text: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    let size = el.fontSize;
    node.style.fontSize = `${size}pt`;
    if (!el.shrink) return;
    let guard = 0;
    while ((node.scrollHeight > node.clientHeight + 0.5 || node.scrollWidth > node.clientWidth + 0.5) && size > 3 && guard < 60) {
      size = Math.max(3, size - 0.25);
      node.style.fontSize = `${size}pt`;
      guard += 1;
    }
  }, [el.fontSize, el.shrink, el.w, el.h, text, el.bold, el.mono]);
  return (
    <div
      ref={ref}
      className="label-text"
      style={{
        fontWeight: el.bold ? 700 : 400,
        fontStyle: el.italic ? 'italic' : 'normal',
        textAlign: el.align,
        color: el.color,
        fontFamily: el.mono ? 'Consolas, "Courier New", monospace' : undefined,
        justifyContent: el.align === 'center' ? 'center' : el.align === 'right' ? 'flex-end' : 'flex-start',
      }}
    >
      {text}
    </div>
  );
}

/** Etikett vergrößert/verkleinert anzeigen; der Rahmen nimmt die skalierte Größe ein. */
export function ScaledLabel({ scale, layout, ...rest }: { scale: number } & Parameters<typeof LabelView>[0]) {
  return (
    <div className="label-scaled" style={{ width: `${layout.widthMm * scale}mm`, height: `${layout.heightMm * scale}mm` }}>
      <div className="label-scale" style={{ transform: `scale(${scale})` }}>
        <LabelView layout={layout} {...rest} />
      </div>
    </div>
  );
}
