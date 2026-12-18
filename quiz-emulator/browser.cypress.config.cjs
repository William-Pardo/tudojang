const assert = require('node:assert/strict');
const { defineConfig } = require('cypress');
assert.equal(process.env.GCLOUD_PROJECT, 'demo-tudojang-quiz');
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST, '127.0.0.1:19099');
assert.equal(process.env.FIRESTORE_EMULATOR_HOST, '127.0.0.1:18080');
assert.equal(process.env.FIREBASE_STORAGE_EMULATOR_HOST, '127.0.0.1:19299');
module.exports = defineConfig({
  env: { mode: process.env.QUIZ_BROWSER_MODE, authoring: process.env.VITE_NATIVE_QUIZ_AUTHORING === 'true' },
  screenshotOnRunFailure: process.env.QUIZ_BROWSER_MODE === 'browser', video: false,
  screenshotsFolder: 'quiz-emulator/.screenshots',
  defaultCommandTimeout: 20000,
  e2e: { baseUrl: 'http://127.0.0.1:15173', supportFile: false, specPattern: 'quiz-emulator/browser.cy.cjs' },
});
