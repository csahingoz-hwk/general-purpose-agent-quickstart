# Autonomous Studio: first validation slice

This isolated development branch does not provision or start a VM, enable billing,
change OAuth scopes, deploy production, or claim that the full autonomous agent works.
It introduces executable quality gates and routes Blender work away from the 8 GB Mac.

## HTML gate
Inside a disposable, network-isolated, credential-free worker, install Python Playwright
and Chromium using the worker image build. Do not run untrusted generated HTML in
the same security domain as the relay, OAuth tokens or model-provider secrets.

    python3 ops/studio/check_html.py /workspace/task/index.html /workspace/task/evidence

Optional --chromium points to an installed executable. The evidence directory must
not already exist. The gate is for self-contained HTML only (no remote resources);
it captures 390x844 and 1440x900 PNGs, records a content hash, and fails on JS exceptions,
console errors, horizontal overflow, broken images, empty body text or missing title.
A nonzero exit, missing report or missing screenshot must fail the job. Network
blocking is defense in depth, not a substitute for an OS-isolated browser.
Task-specific interactions and actual visual review remain separate requirements.

Local evidence: real Chromium 144, positive fixture passed both viewports; negative
fixture containing a thrown JS error and 2500px-wide element failed both viewports.
No customer or employer data was used.

## Blender gate
Blender is NOT installed by the existing VM provisioning script. On a separately
approved, credential-free worker image with Blender installed, use a bounded CPU
smoke test before enabling GPU workloads:

    timeout 180s blender --background --factory-startup --python-exit-code 1 --python ops/studio/blender_smoke.py -- --output /workspace/task/blender-evidence

The output directory must be new. This creates an editable scene, renders a 320x180
PNG, reopens the saved blend, checks camera, mesh count, dimensions and nonflat
pixels, and records evidence. It is a smoke scene, not a user-specified 3D project.
Blender runtime is unverified in this session: no Blender executable is installed
in the current test environment. Never claim success from code inspection alone.

## Integration gate (not yet implemented)
- Reuse durable task leases/checkpoints; each mission gets its own isolated workspace,
  bounded deadline and cost reservation. Keep cancellation and retry idempotent.
- Use separate isolated job processes/containers, not the relay daemon's OS identity.
  No access to daemon environment, metadata, tokens or other jobs. Test egress and
  filesystem isolation rather than relying on command regex filtering.
- Run build -> browser/render -> inspect evidence -> repair (bounded) -> deliver.
  Store source and output hashes; do not mark success without actual evidence and
  task-specific checks. Save files privately and export signed owner-only links.
- Use the existing CPU VM only after isolation acceptance. GPU rendering needs
  separately approved budget, provider quota, job timeout, idle stop and verified
  file transfer. No GPU automatically provisioned by this branch.
- Perform real authenticated end-to-end tests on a protected preview, then verify
  cancellation, crash recovery, no duplicate jobs, costs and sleeping machines.
- Never use personal cloud workers for employer material. Keep approvals for
  externally visible actions, destructive operations and new spending.
