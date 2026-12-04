/**
 * Zugriff auf die Programm-Brücke (window.matbew aus desktop/preload.cjs).
 * Im Browser (nur Entwicklung) ist getDesktop() null.
 */
import type { ApiResponse } from './api';

export interface DesktopState {
  version: string;
  /** Lokaler Datenordner (alle Daten liegen ausschließlich auf diesem Rechner). */
  dataDir: string;
  /** Fehler beim Öffnen der Datenbank. */
  error: string | null;
}

export interface SerialPortChoice {
  portId: string;
  portName: string;
  displayName: string;
  vendorId?: string;
  productId?: string;
}

export interface PrintOptions {
  widthMm?: number;
  heightMm?: number;
  /** Seitenrand in mm (0 = randlos, z. B. Etiketten). */
  marginMm?: number;
  landscape?: boolean;
  silent?: boolean;
  deviceName?: string;
  copies?: number;
}

export interface MatBewDesktop {
  platform: string;
  state(): Promise<DesktopState>;
  api(method: string, path: string, body: unknown, token: string | null): Promise<ApiResponse>;
  chooseFolder(title: string, defaultPath?: string): Promise<string | null>;
  saveFile(opts: { defaultName: string; content: string | Uint8Array }): Promise<string | null>;
  /** Sicherungsdatei wählen – liefert nur eine Kennung, der Datenkern liest die Datei selbst. */
  openBackupFile(): Promise<{ name: string; size: number; picked: string } | null>;
  /** Beleg im Standardprogramm öffnen (PDF-Viewer, Fotos). */
  openDocument(opts: { name: string; content: Uint8Array }): Promise<boolean>;
  printers(): Promise<{ name: string; displayName: string; isDefault: boolean }[]>;
  print(opts: PrintOptions): Promise<{ ok: boolean; error?: string }>;
  printToPdf(opts: { defaultName: string; widthMm?: number; heightMm?: number; marginMm?: number; landscape?: boolean }): Promise<string | null>;
  openDataFolder(): Promise<boolean>;
  getAutostart(): Promise<boolean>;
  setAutostart(on: boolean): Promise<boolean>;
  onSerialPorts(callback: (ports: SerialPortChoice[]) => void): () => void;
  selectSerialPort(portId: string): Promise<boolean>;
  serialConfig(): Promise<{ portName: string; displayName: string } | null>;
  forgetSerialPort(): Promise<boolean>;
}

declare global {
  interface Window {
    matbew?: MatBewDesktop;
  }
}

export function getDesktop(): MatBewDesktop | null {
  return typeof window !== 'undefined' && window.matbew ? window.matbew : null;
}
