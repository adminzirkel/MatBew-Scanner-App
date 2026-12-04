import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'server/**/*.test.ts', 'shared/**/*.test.ts'],
    // Die Tests des Datenkerns rechnen echtes scrypt (32 MB je Passwort) und laufen parallel in
    // mehreren Dateien. Auf den Windows-Rechnern von GitHub dauert ein Test mit vielen Anmeldungen
    // dann länger als die Vorgabe von 5 s.
    testTimeout: 30_000,
  },
});
