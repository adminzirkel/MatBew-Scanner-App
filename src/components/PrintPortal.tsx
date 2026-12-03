import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { clearPageSize } from '../lib/print';

/**
 * Druckinhalt außerhalb der Oberfläche: am Bildschirm unsichtbar, beim Druck das Einzige,
 * was zu sehen ist (siehe .print-root in styles.css).
 */
export function PrintPortal({ children }: { children: ReactNode }) {
  const [host] = useState(() => {
    const el = document.createElement('div');
    el.className = 'print-root';
    return el;
  });
  useEffect(() => {
    document.body.appendChild(host);
    document.body.classList.add('has-print');
    return () => {
      host.remove();
      if (!document.querySelector('.print-root')) document.body.classList.remove('has-print');
      clearPageSize();
    };
  }, [host]);
  return createPortal(children, host);
}
