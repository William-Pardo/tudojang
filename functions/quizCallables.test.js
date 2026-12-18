const test = require('node:test');
const assert = require('node:assert/strict');

test('registers all seven Gen 1 quiz callables with callable error translation', async () => {
  const { HttpsError } = require('firebase-functions/v1').https;
  const handlers = require('./index');
  for (const name of ['publishQuiz', 'obtenerQuizEstudiante', 'getQuizAttemptState',
    'saveQuizDraft', 'submitQuizAttempt', 'listPendingQuizAnswers', 'gradeQuizAnswer']) {
    assert.equal(handlers[name]?.__trigger?.labels?.['deployment-callable'], 'true', name);
    await assert.rejects(() => handlers[name].run({}, {}), (err) =>
      err instanceof HttpsError && err.code === 'unauthenticated', name);
  }
});
