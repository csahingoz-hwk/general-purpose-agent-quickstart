# Personal assistant development log and acceptance

## 9 December 2026

- Started on draft [PR #23](https://github.com/csahingoz-hwk/general-purpose-agent-quickstart/pull/23), based on `feat/phase-5-resilient-routing-bridge`. Production on Vercel was serving `main` at `12d6452`. The PR's earlier preview failed its Cloud Computer build probe. Its log reported `assistant-computer-01`, exit 1 and no `metadata_blocked` marker. The current VM isolation must be verified before it runs unattended work. [Earlier Vercel build](https://vercel.com/csahingoz-3779/general-purpose-agent-quickstart/CgpHrYJT7TQDYxzNPzwVRbDUatjM)
- Preview and local builds now compile without migrations or live provider checks. Next.js compilation suppresses the startup Gmail probe. Vercel production builds retain their live checks and migration. The explicit `pnpm check:live` runs the cloud isolation gate first. The existing production configuration was left in place.
- Fixed dependency advisories inherited by PR #23. Both dependency audits returned no known vulnerabilities with pnpm 10.32.1. The frozen install, TypeScript, Biome and local production compilation passed.
- Fixed a journal DB binding error on writes with tags. Tested owner-authenticated profile and journal create, edit, read after a server restart, and delete against PostgreSQL 17.12. Confirmed array storage for new JSONB tags, read compatibility for legacy tags, and rejection of anonymous and non-owner requests.
- Recovered the Studio tests from two real failures. Blender packages without OpenImageDenoise can run the CPU gate. The Chromium gate rejects fully hidden documents even when they contain text. Chromium 158 accepted a responsive dashboard and detected overflow, JavaScript errors, broken images, remote resources and hidden documents. Inspected phone and desktop screenshots and exercised its expandable details control.
- Added the offline Studio worker. The isolation test used a synthetic host file, environment variable and listening socket and checked two consecutive jobs. Verified Blender 4.3.2 in the isolated runtime with an authored scene, an editable `.blend`, three reopened keyframes, a PNG, and an H.264 MP4. Inspected three frames. The MP4 has 24 frames at 12 fps and runs for 2 seconds.
- Verified durable task leases, resumption, no replay of a completed tool, duplicate routine claim protection, active cancellation and approval handling against fresh PostgreSQL 17.12. The multistep executor test supplied synthetic model and tool responses. The security suite passed 449 cases with one skip. The local browser readiness suite passed eight checks. Both SDK 7 browser integration modes passed using real app routes and PostgreSQL with synthetic Vertex and Copilot responses.
- The Tasks screen now wraps long titles and lists private artifact downloads from signed tool results. The task API renews a file link only after checking the signature and matching the stored task owner. Chromium downloaded the actual HTML tool's file through the running Next.js app and PostgreSQL store, with exact bytes and filename verified. Anonymous and wrong-user requests were rejected.

## Acceptance checklist

| Capability | Evidence | Production acceptance still open |
| --- | --- | --- |
| English and Turkish live voice | Existing build log recorded one live English weather turn. Local browser suite covers Turkish UI and dictation with a fixture. | Real owner voice conversations in both languages with microphone, interruptions, tool calls and audio playback on iPhone Safari. |
| Editable long-term memory | Actual local API and PostgreSQL create, edit, restart, delete and access checks passed. | Owner session and cloud database check, plus recall in subsequent model conversations. |
| Gmail | Connector and approval primitives are present. Existing tests cover policies and failure handling. | Owner OAuth read and draft in a protected session. Sending requires a separately approved test message. |
| Scheduled and durable work | PostgreSQL lease, checkpoint, cancellation, duplicate prevention and routine claim tests passed locally. | Cloud dispatch while the Mac is off, resume after worker restart, result delivered once. |
| Persistent cloud computer and browser | Existing relay reached its VM in the earlier preview. The new offline jobs passed local namespace checks and Chromium validation. | Repair and attest VM isolation, verify file persistence through VM stop and restart, prove live browser operations and owner handoff on a benign site. |
| Websites, dashboards and apps | Standalone dashboard rendered and responded to input on two viewport sizes. Structural failure cases returned failing reports. | Model-authored artifact from a real assistant task, task-specific test, repair and private download through the protected app. |
| Blender modeling, animation and rendering | Authored scene built in isolated Blender. Editable file, keyframes, PNG and MP4 verified on CPU. | Dispatch Studio jobs from the protected app. Expand supported modeling and render controls after accepting the existing worker. |
| On-demand GPU and spending controls | Current Studio modes use CPU. Existing model spending rules were retained. | Approved GPU budget and provider, estimate, hard cap, timeout, cancellation, idle stop and billing reconciliation. |
| Visual self-assessment and iterative repair | Automated structural checks and manual inspection of actual screenshots and rendered frames. | Automated visual evaluation and one bounded repair loop with artifact-level evidence. |
| Mobile task progress and downloadable files | Local Chromium tests and phone/desktop screenshots cover Tasks and readiness. A real local artifact download passed through the Tasks UI. Signed-file checks exercise owner verification and renewal. | Live owner Safari test covering progress, approvals and saved deliverables after reconnecting. |

Production acceptance requires a protected owner session and appropriate access to
the existing Google Cloud project. Studio is available as a standalone worker
command. It is pending integration with the durable cloud dispatcher and the
owner app. No GPU or new paid service was provisioned during this work.
