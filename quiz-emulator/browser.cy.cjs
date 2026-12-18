const enterStudyCenter = (role) => {
  cy.location('hash').should('eq', '#/login');
  cy.get('input[name=email]').type('quiz-' + role + '@example.test');
  cy.get('input[name=contrasena]').type('local-demo-quiz-only', { log: false });
  cy.contains('button', /^Iniciar Sesi.n$/i).click();
  cy.get('nav a[href="#/centro-estudios"]').filter(':visible').first().click();
  cy.location('hash').should('include', '/centro-estudios');
};
const logout = () => {
  cy.get('a[href="#/mi-perfil"]').filter(':visible').first().click();
  cy.location('hash').should('eq', '#/mi-perfil');
  cy.contains('button', /Cerrar sesi.n/i).filter(':visible').first().click();
  cy.contains('a', /Entrar a mi academia/i).click();
};
const openQuiz = () => cy.contains('button', /Abrir material|Abrir quiz/i).click();

beforeEach(() => {
  const callables = new Set(['publishQuiz', 'publishAsignacion', 'obtenerQuizEstudiante', 'getQuizAttemptState', 'submitQuizAttempt', 'listPendingQuizAnswers', 'gradeQuizAnswer']);
  cy.intercept({ url: '**/*', middleware: true }, (req) => {
    const url = new URL(req.url);
    if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !['15173', '19099', '18080', '15001'].includes(url.port)) return req.destroy();
    if (url.port === '15001') {
      const callable = url.pathname.split('/').at(-1);
      if (url.pathname === '/demo-tudojang-quiz/us-central1/getDriveConnection') {
        return req.reply({ result: { connected: false } });
      }
      if (!url.pathname.startsWith('/demo-tudojang-quiz/us-central1/') || !callables.has(callable)) return req.destroy();
    }
  });
});

if (Cypress.env('mode') === 'setup') {
  it('checks the real authoring gate without creating a quiz', () => {
    cy.visit('/quiz-emulator/browser.html#/login');
    enterStudyCenter('teacher');
    cy.get('button[aria-label="Agregar video"]').should('exist');
    cy.get('button[aria-label="Crear quiz"]').should(Cypress.env('authoring') ? 'exist' : 'not.exist');
  });
}

if (Cypress.env('mode') === 'browser') it('creates, assigns, submits, grades and reloads a native quiz against the demo emulators', () => {
  cy.intercept('POST', '**/obtenerQuizEstudiante').as('studentQuiz');
  cy.intercept('POST', '**/submitQuizAttempt').as('submitted');
  cy.intercept('POST', '**/gradeQuizAnswer').as('graded');
  cy.visit('/quiz-emulator/browser.html#/login');
  enterStudyCenter('teacher');
  cy.get('button[aria-label="Crear quiz"]').click();
  cy.contains('label', /T.tulo del quiz/).find('input').type('Quiz sin archivo');
  cy.get('article input[placeholder="Escribe el enunciado de la pregunta"]').first().type('Selecciona B');
  cy.get('input[placeholder="Opci\u00f3n 1"]').type('A');
  cy.get('input[placeholder="Opci\u00f3n 2"]').type('B');
  cy.get('input[aria-label^="Marcar opci\u00f3n 2"]').check();
  cy.get('input[aria-label="Puntos de la pregunta 1"]').clear().type('2');
  cy.contains('button', 'Agregar pregunta').click();
  cy.get('select[aria-label="Tipo de pregunta 2"]').select('open-ended');
  cy.get('article input[placeholder="Escribe el enunciado de la pregunta"]').eq(1).type('Explica la tecnica');
  cy.get('input[aria-label="Puntos de la pregunta 2"]').clear().type('5');
  cy.contains('button', 'Publicar quiz').click();
  cy.contains(/Quiz.*Sin archivo/).should('exist');
  cy.get('select[aria-label=Programa]').select('Demo program');
  cy.contains('button', '+ Agregar material').click();
  cy.contains('button', 'Quiz sin archivo').click();
  cy.contains('button', 'Continuar').click();
  cy.contains('label', /^Grupo objetivo/).find('select').select('Infantil');
  cy.contains('label', /^Criterio/).find('select').select('evaluacion');
  cy.contains('button', 'Continuar').click();
  cy.contains('button', /^Blanco$/).click();
  cy.contains('button', /^Asignar$/).click();
  cy.contains('button[aria-expanded]', 'Quiz sin archivo').should('exist');
  logout();
  enterStudyCenter('student');
  openQuiz();
  cy.wait('@studentQuiz').then(({ response }) => {
    expect(response.body.result.preguntas).to.have.length(2);
    expect(response.body.result.preguntas[0]).not.to.have.property('respuestaCorrecta');
  });
  cy.contains('Intentos disponibles:', { timeout: 15000 }).should('exist');
  cy.get('input[type=radio][value=B]').check();
  cy.get('textarea[aria-label="Explica la tecnica"]').type('Respuesta de prueba');
  cy.contains('button', 'Enviar respuestas').click();
  cy.wait('@submitted').its('response.body.result').should('include', { score: 2, maxScore: 7, pendingGrading: true });
  cy.contains(/Pendiente de calificaci.n/).should('exist');
  cy.reload();
  openQuiz();
  cy.contains(/Pendiente de calificaci.n/).should('exist');
  cy.get('button[aria-label="Cerrar material"]').click();
  logout();
  enterStudyCenter('teacher');
  cy.contains('button[aria-expanded]', 'Quiz sin archivo').click();
  cy.contains('Respuesta de prueba').should('exist');
  cy.get('input[name=points]').type('3');
  cy.contains('button', /Guardar calificaci.n/).click();
  cy.wait('@graded').its('response.body.result').should('include', { score: 5, maxScore: 7, pendingGrading: false });
  cy.contains('No hay respuestas pendientes.').should('exist');
  logout();
  enterStudyCenter('student');
  cy.reload();
  openQuiz();
  cy.contains('Puntaje: 71%').should('exist');
  cy.contains(/Pendiente de calificaci.n/).should('not.exist');
});
