# Native quiz rollout checklist

## Dark deployment

- [ ] Promote only a candidate that includes the sanitized student read and compatibility paths, the server-side publishing guard, and the frontend authoring flag consumer. Verify the Functions, app, Firestore emulator, and bundle gates are green as applicable.
- [ ] Keep NATIVE_QUIZ_RULES_READY unset/false and VITE_NATIVE_QUIZ_AUTHORING unset/false. Deploy from main in Functions → Hosting → Firestore/Storage rules order; authoring and publishing remain disabled regardless of the authoring variable until readiness is true.
- [ ] With publishing still off, use an enrolled test student and a pre-staged quiz fixture to exercise the sanitized read. Verify the quiz loads without raw answer keys or correctness markers and an out-of-scope student is denied. Do not publish a new quiz for this check.

## Smoke and cutover

- [ ] Confirm legacy and native student quiz flows still work, authoring is hidden, and the server rejects native publishing. Verify stale clients cannot read raw keys after the rules cutover and can still use the supported student compatibility paths. Stop if any check fails.
- [ ] After the dark deployment and legacy/native smoke checks pass, set NATIVE_QUIZ_RULES_READY and VITE_NATIVE_QUIZ_AUTHORING to exactly true, then redeploy from main. This rebuilds Hosting with authoring enabled and deploys Functions with NATIVE_QUIZ_PUBLISH_ENABLED=true. Changing repository variables alone does not update deployed artifacts.
- [ ] Smoke-test draft and publish as an authorized instructor with a test quiz, then repeat the sanitized read and student compatibility checks.

## Rollback

- [ ] Set VITE_NATIVE_QUIZ_AUTHORING to false and redeploy a known-good **compatible** revision from main to disable publishing and authoring. If a deploy stops partway, verify the live Functions, Hosting, and rules versions before declaring recovery.
- [ ] Never restore raw answer keys to student-readable data or revert to rules that expose them. Keep the sanitized reads, tightened rules, and student compatibility paths in place. Re-run the dark smoke checks.
