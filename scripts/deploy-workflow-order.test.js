import { spawnSync } from "node:child_process";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const bashCandidates = [
  process.env.BASH,
  process.env.PROGRAMFILES && path.join(process.env.PROGRAMFILES, "Git", "bin", "bash.exe"),
  process.env["PROGRAMFILES(X86)"] && path.join(process.env["PROGRAMFILES(X86)"], "Git", "bin", "bash.exe"),
  process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "Programs", "Git", "bin", "bash.exe"),
  "bash",
].filter(Boolean);
const bash = bashCandidates.find(candidate => candidate === "bash" || fs.existsSync(candidate));
assert.ok(bash, "Bash is required for workflow shell-contract tests (install Git for Windows or set BASH)");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const workflow = fs.readFileSync(
  path.join(root, ".github", "workflows", "deploy.yml"),
  "utf8"
).replace(/\r\n/g, "\n");

const stepIndex = (name) => workflow.indexOf(`- name: ${name}`);

test("deploys the native quiz compatibility rollout in release order", () => {
  const functions = stepIndex("Deploy Functions");
  const hosting = stepIndex("Deploy to Firebase Hosting");
  const rules = stepIndex("Deploy Firestore rules, indexes y Storage rules");

  assert.ok(functions >= 0, "Functions deployment step is present");
  assert.ok(hosting >= 0, "Hosting deployment step is present");
  assert.ok(rules >= 0, "Firestore and Storage rules deployment step is present");
  assert.ok(
    functions < hosting && hosting < rules,
    "release order is Functions, compatible Hosting, then Firestore/Storage rules"
  );
});

test("keeps native quiz authoring off unless a repository variable enables it", () => {
  assert.ok(
    workflow.includes(
      "VITE_NATIVE_QUIZ_AUTHORING: ${{ vars.NATIVE_QUIZ_RULES_READY == 'true' && vars.VITE_NATIVE_QUIZ_AUTHORING == 'true' && 'true' || 'false' }}"
    ),
    "native quiz authoring is sourced only from the repository variable"
  );
});

test("requires explicit rules readiness before enabling native authoring or publishing", () => {
  assert.ok(workflow.includes("NATIVE_QUIZ_RULES_READY: ${{ vars.NATIVE_QUIZ_RULES_READY }}"));
  assert.match(workflow, /NATIVE_QUIZ_RULES_READY:\s*\$\{\{ vars\.NATIVE_QUIZ_RULES_READY \}\}/);
  assert.match(workflow, /NATIVE_QUIZ_RULES_READY:-false/);
  assert.ok(workflow.includes("vars.VITE_NATIVE_QUIZ_AUTHORING == 'true'"));
  assert.ok(stepIndex("Deploy to Firebase Hosting") < workflow.indexOf("--only firestore:rules"));
});
const deploy = workflow.split("\n  build_and_deploy:")[1];

test("keeps the job filter for push and manual deployments to main", () => {
  assert.match(deploy, /needs: pruebas/);
  assert.match(
    deploy.replace(/\s+/g, " "),
    /if: >- \(github\.event_name == 'workflow_dispatch' && github\.ref == 'refs\/heads\/main'\) \|\| \(github\.event_name == 'push' && github\.ref == 'refs\/heads\/main'\)/
  );
});

for (const event of ["push", "workflow_dispatch"]) {
  test(`enforces the exact main ref before checkout on ${event}`, () => {
    const guard = deploy.match(/^      - name: Require exact main ref[^\n]*\n((?:^ +[^\n]+\n)+)/m);
    assert.ok(guard, "exact-ref step is present");
    const checkout = deploy.indexOf("uses: actions/checkout");
    assert.ok(checkout > guard.index, "guard precedes checkout");
    assert.doesNotMatch(guard[1], /^        if:/m, "the guard runs on every deploy");
    const command = guard[1].match(/^        run: '(.+)'$/m);
    assert.ok(command, "guard has an executable shell command");

    for (const [ref, expected] of [
      ["refs/heads/main", 0],
      ["refs/heads/Main", 1],
      ["refs/heads/topic", 1],
      ["refs/tags/main", 1],
    ]) {
      const result = spawnSync(bash, ["-c", command[1]], {
        env: { ...process.env, GITHUB_REF: ref, GITHUB_EVENT_NAME: event },
      });
      assert.ifError(result.error);
      assert.equal(result.status, expected, `${event}: ${ref}`);
    }
  });
}

test("keeps the rules emulator gate and applies rules only after Functions and Hosting", () => {
  const gate = stepIndex("Reglas de Firestore contra el emulador");
  assert.ok(gate >= 0 && gate < workflow.indexOf("\n  build_and_deploy:"));
  assert.match(workflow.slice(gate), /^- name: [^\n]+\n\s+run: npm run test:firestore-rules\n/);
  const deployCommands = [...workflow.matchAll(/^\s*npx firebase-tools deploy --only (\S+)/gm)]
    .map((match) => match[1]);
  assert.deepEqual(deployCommands, ["functions", "firestore:rules,firestore:indexes,storage"]);
  assert.ok(workflow.indexOf("--only functions") < stepIndex("Deploy to Firebase Hosting"));
  assert.ok(stepIndex("Deploy to Firebase Hosting") < workflow.indexOf("--only firestore:rules"));
});

test("writes an explicit false Functions runtime flag unless consent is exactly true", () => {
  const functions = workflow.slice(stepIndex("Deploy Functions"), stepIndex("Deploy to Firebase Hosting"));
  assert.ok(functions.includes(
    "NATIVE_QUIZ_PUBLISH_CONSENT: ${{ vars.VITE_NATIVE_QUIZ_AUTHORING }}"
  ));
  const nativeFlag = functions.match(/^          \{\n[\s\S]+?^          \} >> functions\/\.env$/m);
  assert.ok(nativeFlag, "flag is appended to the Functions dotenv file");
  assert.ok(nativeFlag.index < functions.indexOf("--only functions"));
  for (const value of [undefined, "", "false", "TRUE", "True", " true", "true ", "1", "true"]) {
    const env = { ...process.env };
    delete env.NATIVE_QUIZ_PUBLISH_CONSENT;
    if (value !== undefined) env.NATIVE_QUIZ_PUBLISH_CONSENT = value;
    env.NATIVE_QUIZ_RULES_READY = value === 'true' ? 'true' : 'false';
    // Execute only the dotenv emitter, sending the generated line to stdout.
    const result = spawnSync(bash, ["-c", nativeFlag[0].replace(" >> functions/.env", "")], {
      env,
      encoding: "utf8",
    });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, "NATIVE_QUIZ_PUBLISH_ENABLED=" + (value === "true") + "\n");
  }
});
