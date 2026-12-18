const assert = require('node:assert/strict');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const cwd = path.resolve(__dirname, '..');
const [project, auth, firestore] = ['demo-tudojang-quiz', '127.0.0.1:19099', '127.0.0.1:18080'];
assert.equal(process.env.GCLOUD_PROJECT, project);
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST, auth);
assert.equal(process.env.FIRESTORE_EMULATOR_HOST, firestore);
assert.ok(['setup', 'browser'].includes(process.env.QUIZ_BROWSER_MODE));
assert.ok([process.env.VITE_NATIVE_QUIZ_AUTHORING, process.env.NATIVE_QUIZ_PUBLISH_ENABLED]
  .every(flag => ['true', 'false'].includes(flag)));
const origin = 'http://127.0.0.1:15173';

function run(args, env = process.env) {
  const result = spawnSync(process.execPath, args, { cwd, env, stdio: 'inherit', windowsHide: true });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, args.join(' ') + ' exited ' + (result.status ?? result.signal));
}

async function main() {
  run(['quiz-emulator/browser-data.cjs', 'seed']);
  run(['quiz-emulator/browser-data.cjs', 'gate']);
  const vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--config', 'quiz-emulator/browser-vite.mjs'],
    { cwd, stdio: 'inherit', windowsHide: true });
  try {
    for (let i = 0; ; i++) {
      assert.equal(vite.exitCode, null, 'Vite exited early');
      const response = await fetch(origin + '/quiz-emulator/browser.html',
        { redirect: 'error', signal: AbortSignal.timeout(1000) }).catch(() => null);
      if (response?.ok && response.headers.get('content-security-policy')?.includes('http://127.0.0.1:15001')) break;
      assert.ok(i < 59, 'Vite did not start with its loopback CSP');
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    const env = { ...process.env };
    delete env.NODE_OPTIONS; // The packaged Electron runner rejects preload flags.
    run(['--require', path.join(__dirname, 'loopback-only.cjs'), 'node_modules/cypress/bin/cypress',
      'run', '--browser', 'electron', '--config-file', 'quiz-emulator/browser.cypress.config.cjs'], env);
    if (env.QUIZ_BROWSER_MODE === 'browser') run(['quiz-emulator/browser-data.cjs', 'verify']);
  } finally {
    vite.kill();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
