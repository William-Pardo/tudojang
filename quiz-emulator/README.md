# Native quiz browser harness

Run from the candidate worktree root after integrating student submission and the staff grading UI:

    node quiz-emulator/run.cjs browser true true

The two values set VITE_NATIVE_QUIZ_AUTHORING for Vite and
NATIVE_QUIZ_PUBLISH_ENABLED for Functions, only in the harness. Setup mode
accepts either boolean string for each flag: it signs in as the synthetic
teacher, checks the callable gate with an intentionally incomplete request,
asserts empty quiz collections, and checks the real authoring button.

Full mode seeds a synthetic academy, logins, program, execution, confirmed class,
and explicit active enrollment. The real app creates the file-free quiz and
assignment, opens sanitized questions, submits for 2/7 pending, grades to 5/7,
and shows 71% after student reload. Independent Firestore readback checks the
assignment, answer scores, one completed attempt, and zero pending grades.

Uses candidate Functions and rules unchanged, a fresh synthetic profile, and
the loopback demo project. No dotenv, credentials, real data, deployment, or
emulator imports/exports. Vite substitutes the demo Firebase bootstrap (no App
Check or Messaging), enforces loopback CSP, and Cypress allowlists only the
quiz callables. Drive status is stubbed disconnected.

The launcher runs Auth, Firestore, Functions, and Storage emulators on loopback. It fails closed unless Auth, Firestore, and Storage emulator endpoints are configured exactly to their local addresses. The launcher checks ports 19099, 18080, 15001, 19299, 15173, 4400, 4500, 9150, 9299 and 9499 and
uses the installed Firebase CLI, Firestore emulator JAR, Java, and locked
Cypress binary. Refresh dependencies with npm ci in the root and Functions
with CYPRESS_INSTALL_BINARY=0. Do not change the lockfiles.

Scratch isolation: each run creates one guarded `tudojang-quiz-emulator-*`
directory directly under the operating system temp directory, outside the Vite
project root. The runner verifies the canonical temp and scratch paths and
removes only that generated directory after stopping. If cleanup is interrupted,
remove only the exact printed scratch path after confirming its prefix and that
its canonical parent is the OS temp directory. Setup results are not full SDD
verification.

## Setup evidence on the incomplete candidate

- Root and Functions npm ci exited 0; Cypress 13.17.0 reused the installed
  Electron binary. Functions declared Node 22; Firebase used installed Node 24.
- Enabled setup: the callable reached input validation (INVALID_ARGUMENT),
  the real authoring button was present, and the browser spec passed 1/1.
  The wrapper returned 2 because Windows held the synthetic scratch directory
  open during cleanup. It had already unlinked the Functions junction.
- Disabled setup: the callable returned FAILED_PRECONDITION, the real authoring
  button was absent, and the browser spec passed 1/1. The wrapper also returned 2 for Windows scratch cleanup.
- Full E2E was not run: candidate submission and the grading panel are pending
  integration. No end-to-end pass is claimed.
