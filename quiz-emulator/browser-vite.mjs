import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

if (process.env.GCLOUD_PROJECT !== 'demo-tudojang-quiz' ||
    process.env.FIREBASE_AUTH_EMULATOR_HOST !== '127.0.0.1:19099' ||
    process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:18080' ||
    !['true', 'false'].includes(process.env.VITE_NATIVE_QUIZ_AUTHORING)) {
  throw new Error('Refusing to start Vite outside the dedicated demo harness.');
}
for (const key of Object.keys(process.env)) {
  if (key.startsWith('VITE_') && key !== 'VITE_NATIVE_QUIZ_AUTHORING') delete process.env[key];
}
const firebase = fileURLToPath(new URL('./browser-firebase.ts', import.meta.url));
export default defineConfig({
  envDir: false,
  define: {
    'process.env.VITE_NATIVE_QUIZ_AUTHORING': JSON.stringify(process.env.VITE_NATIVE_QUIZ_AUTHORING),
    'import.meta.env.VITE_NATIVE_QUIZ_AUTHORING': JSON.stringify(process.env.VITE_NATIVE_QUIZ_AUTHORING),
    'process.env': '{}',
  },
  resolve: { alias: { '@': fileURLToPath(new URL('../', import.meta.url)) } },
  plugins: [{
    name: 'quiz-demo-firebase-only',
    enforce: 'pre',
    transform(code, id) {
      // Existing Cypress specs deliberately use in-memory academic repositories.
      // For this localhost-only browser proof, run those same repositories in Firebase mode.
      if (/\/servicios\/academico\/(programa|jornada|inscripcion)Repository\.ts$/.test(id)) {
        return code.replace('(window as any).Cypress', 'false');
      }
    },
    resolveId(id) {
      if (/firebase\/config(?:\.ts)?$/.test(id)) return firebase;
    },
  }],
  server: {
    host: '127.0.0.1', port: 15173, strictPort: true, hmr: false,
    headers: {
      'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' http://127.0.0.1:19099 http://127.0.0.1:18080 http://127.0.0.1:15001; frame-src 'self'; object-src 'none'",
    },
  },
});
