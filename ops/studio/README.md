# Studio worker

The offline Linux runner renders standalone HTML in Chromium and builds editable
Blender scenes with a bounded CPU preview. Each invocation uses a fresh workspace,
separate PID and network namespaces, a cleared environment, and read-only inputs.
The runner fails if isolation is unavailable. It publishes only the expected
output files and caps the result size and wall time. It needs a merged-`/usr` Linux
host with user namespaces, Bubblewrap, `unshare`, `prlimit`, and Python 3.11+.
Install the runtime packages on a clean worker image. Keep credentials outside
its runtime directories and apply host-level concurrency, memory and CPU limits
before connecting it to a queue.

## HTML

```sh
python3 -B ops/studio/run_isolated.py html /workspace/evidence/dashboard \
  --html /workspace/input/dashboard.html \
  --python-packages /opt/studio/python-packages
```

Install Python Playwright for the host Python version. The default browser is
`/usr/bin/chromium`. For another Chromium distribution, set `--chromium-dir` to
an operator-controlled directory containing its executable named `chromium` and
any bundled libraries. The input HTML can embed resources. The gate checks title,
rendered text, JavaScript and console errors, horizontal overflow, broken images,
and blocked network requests. The JSON report includes the source SHA-256 and
screenshots at 390×844 and 1440×900. Exit 1 means a check failed and the evidence
is available for review.

## Blender

```sh
python3 -B ops/studio/run_isolated.py blender-animation /workspace/evidence/orbit \
  --scene /workspace/input/orbit.json
```

Install Blender with Cycles and FFmpeg support. `blender-smoke` uses a fixed scene
and accepts no input. `blender-scene` accepts scene JSON and produces an editable
`.blend`, a 320×180 PNG and a report. `blender-animation` also produces a 12 fps
H.264 motion preview and requires at least one animated object. Blender reopens
its saved file and checks the render and every requested animation keyframe.

```json
{
  "title": "Orbit Study",
  "objects": [
    {
      "name": "Gold orb",
      "shape": "sphere",
      "location": [-1, 0, 1],
      "size": [0.8, 0.8, 0.8],
      "color": [0.95, 0.55, 0.08],
      "keyframes": [
        {"frame": 1, "location": [-1, 0, 1]},
        {"frame": 24, "location": [1, 0, 1.6]}
      ]
    }
  ]
}
```

Supported shapes are `box`, `sphere` and `cylinder`, with up to 20 objects.
Locations are in Blender units from −3 to 3. Object sizes are 0.1 to 4 and RGB
channels are 0 to 1. Animated objects accept 2 to 6 location keyframes within
frames 1 to 48. The file includes a camera, lighting, a base and a 24 fps
timeline. Use Blender to edit the scene or render a higher-quality version.

## Background tasks

`node ops/studio/worker.mjs` starts the CPU Studio endpoint at `127.0.0.1:8788`.
Run it on a patched Linux worker that passes the namespace test and has the
runtime above. Set `STUDIO_PYTHON_PACKAGES` and `STUDIO_CHROMIUM_DIR` on the
worker when using those runtime directories. The worker accepts one active job,
checks signed requests, rejects replays, and stops rendering if its client
cancels. The worker needs a private endpoint. Use HTTPS between hosts.

Set `STUDIO_WORKER_URL` on the assistant's task executor and give both processes
the same random `STUDIO_WORKER_SECRET` of at least 32 characters. The tool is
available to background tasks only when both settings are valid. Endpoint
settings are operator-controlled. A background task can submit one job and one
repair. Failed checks give the model a bounded report. Verified output files
are stored privately and appear under that task. The worker uses CPU only.

Keep the runtime disabled on an existing host until its own isolation and
resource limits pass verification. The worker does not provision or wake a VM.

## Verification

Run `python3 -B ops/studio/test_isolation.py` to check the real namespace boundary
using synthetic host state and two consecutive invocations. Exit 2 from the
runner indicates that the job failed or complete evidence could not be exported.
The output directory must be new. Keep reports and artifacts private until the
owner chooses to share them.

[Development log and acceptance checklist](../../docs/AUTONOMOUS_ASSISTANT_ACCEPTANCE.md)
