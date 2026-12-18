const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const project = 'demo-tudojang-quiz';
const guard = path.join(__dirname, 'loopback-only.cjs');
const [mode, authoring, publishing, ...extra] = process.argv.slice(2);
const ports = [19099, 18080, 15001, 19299, 15173, 4400, 4500, 9150, 9299, 9499];

function requireFree(port) {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.on('error', error => reject(new Error('Loopback port ' + port + ' unavailable: ' + error.code)));
    server.listen(port, '127.0.0.1', () => server.close(resolve));
  });
}

async function main() {
  assert.ok(['setup', 'browser'].includes(mode) && [authoring, publishing].every(v => ['true', 'false'].includes(v)) && !extra.length,
    'Usage: node quiz-emulator/run.cjs <setup|browser> <true|false:authoring> <true|false:publishing>');
  assert.ok(mode !== 'browser' || (authoring === 'true' && publishing === 'true'),
    'Full E2E requires both flags enabled; use setup for gate checks.');
  const functions = path.join(root, 'functions');
  assert.equal(fs.realpathSync(functions), functions, 'Unexpected Functions source redirection');
  assert.ok(!fs.readdirSync(functions).some(name => /^\.(env|secret|runtimeconfig)/i.test(name)),
    'Refusing to load candidate Functions environment or secret files');
  const cli = path.join(process.env.APPDATA, 'npm/node_modules/firebase-tools/lib/bin/firebase.js');
  const cache = path.join(process.env.USERPROFILE, '.cache/firebase/emulators');
  const cypressCache = path.join(process.env.LOCALAPPDATA, 'Cypress/Cache');
  const cypressVersion = require('cypress/package.json').version;
  const binary = path.join(cypressCache, cypressVersion, 'Cypress/Cypress.exe');
  for (const file of [cli, binary, path.join(cache, 'cloud-firestore-emulator-v1.22.0.jar'),
    path.join(functions, 'node_modules/firebase-functions/package.json')]) {
    assert.ok(fs.statSync(file).isFile(), 'Missing installed tool/dependency: ' + file);
  }
  await Promise.all(ports.map(requireFree));
  const scratchRoot = fs.realpathSync(os.tmpdir());
  const scratch = fs.mkdtempSync(path.join(scratchRoot, 'tudojang-quiz-emulator-'));
  const canonicalScratch = fs.realpathSync(scratch);
  assert.equal(canonicalScratch, scratch, 'Scratch redirected');
  assert.equal(path.dirname(canonicalScratch), scratchRoot, 'Scratch must be a direct child of the canonical temp directory');
  assert.match(path.basename(canonicalScratch), /^tudojang-quiz-emulator-[A-Za-z0-9]+$/);
  const link = path.join(scratch, 'functions');
  let linked = false;
  try {
    fs.copyFileSync(path.join(__dirname, 'firebase.json'), path.join(scratch, 'firebase.json'));
    fs.copyFileSync(path.join(root, 'firestore.rules'), path.join(scratch, 'firestore.rules'));
    fs.copyFileSync(path.join(root, 'storage.rules'), path.join(scratch, 'storage.rules'));
    fs.symlinkSync(functions, link, 'junction');
    linked = true;
    const profile = path.join(scratch, 'profile');
    const roaming = path.join(profile, 'AppData/Roaming');
    const local = path.join(profile, 'AppData/Local');
    const tmp = path.join(local, 'Temp');
    for (const dir of [roaming, tmp, ...['Desktop', 'Documents', 'Downloads'].map(name => path.join(profile, name))]) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
      /^(PATH|SYSTEMROOT|WINDIR|COMSPEC|PATHEXT|PROGRAMFILES(\(X86\))?|SYSTEMDRIVE|JAVA_HOME)$/i.test(key)));
    Object.assign(env, {
      USERPROFILE: profile, HOME: profile, APPDATA: roaming, LOCALAPPDATA: local, TEMP: tmp, TMP: tmp,
      XDG_CONFIG_HOME: profile, CLOUDSDK_CONFIG: profile, FIREBASE_EMULATORS_PATH: cache,
      JAVA_TOOL_OPTIONS: '-Dhttp.proxyHost=127.0.0.1 -Dhttp.proxyPort=1 -Dhttps.proxyHost=127.0.0.1 -Dhttps.proxyPort=1 -Dhttp.nonProxyHosts=localhost|127.0.0.1',
      NODE_OPTIONS: '--require "' + guard.split(path.sep).join('/') + '"',
      CI: 'true', GCLOUD_PROJECT: project, FIREBASE_CLI_DISABLE_UPDATE_CHECK: 'true',
      CYPRESS_RUN_BINARY: binary, CYPRESS_SKIP_VERIFY: 'true', CYPRESS_CRASH_REPORTS: '0',
      FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:19099', FIRESTORE_EMULATOR_HOST: '127.0.0.1:18080',
      FIREBASE_STORAGE_EMULATOR_HOST: '127.0.0.1:19299',
      QUIZ_BROWSER_MODE: mode, VITE_NATIVE_QUIZ_AUTHORING: authoring, NATIVE_QUIZ_PUBLISH_ENABLED: publishing,
    });
    const result = spawnSync(process.execPath, [cli, '--non-interactive', 'emulators:exec',
      '--project', project, '--only', 'auth,firestore,functions,storage', `node "${path.join(__dirname, 'scenario.cjs')}"`],
    { cwd: scratch, env, stdio: 'inherit', windowsHide: true });
    if (result.error) throw result.error;
    process.exitCode = result.status ?? 1;
  } finally {
    assert.equal(fs.realpathSync(scratch), canonicalScratch, 'Scratch target changed');
    assert.equal(path.dirname(canonicalScratch), scratchRoot, 'Scratch escaped canonical temp directory');
    assert.match(path.basename(canonicalScratch), /^tudojang-quiz-emulator-[A-Za-z0-9]+$/);
    if (linked) {
      assert.ok(fs.lstatSync(link).isSymbolicLink(), 'Expected a harness junction');
      fs.unlinkSync(link);
    }
    try { await fs.promises.rm(scratch, { recursive: true, maxRetries: 10, retryDelay: 350 }); }
    catch (error) {
      console.error('Cleanup incomplete; synthetic scratch retained at ' + scratch + ': ' + error.message);
      process.exitCode ||= 2;
    }
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
