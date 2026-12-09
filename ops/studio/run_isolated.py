#!/usr/bin/env python3
"""Run the offline Studio gates in a fresh Linux sandbox and export their evidence."""

import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile
import tempfile


HERE = Path(__file__).resolve().parent
MAX_ARCHIVE_BYTES = 24 * 1024 * 1024
MAX_HTML_BYTES = 2_000_000
MAX_SCENE_BYTES = 64 * 1024
ARTIFACTS = {
    "html": {"report.json", "390x844.png", "1440x900.png"},
    "blender-smoke": {"report.json", "scene.blend", "preview.png"},
    "blender-scene": {"report.json", "scene.blend", "preview.png"},
    "blender-animation": {"report.json", "scene.blend", "preview.png", "motion.mp4"},
}


def sandbox_command(source=None, python_packages=None, chromium_dir=None):
    # unshare creates a network namespace with no interfaces brought up. The
    # sandbox needs no sockets outside its own namespace, including loopback.
    command = [
        "unshare", "--user", "--map-current-user", "--net", "--",
        "bwrap", "--unshare-user", "--disable-userns", "--unshare-pid",
        "--unshare-ipc", "--unshare-uts", "--new-session", "--die-with-parent",
        "--clearenv", "--setenv", "PATH", "/usr/bin:/bin",
        "--setenv", "HOME", "/tmp", "--setenv", "LANG", "C.UTF-8",
        "--ro-bind", "/usr", "/usr", "--symlink", "usr/bin", "/bin",
        "--symlink", "usr/lib", "/lib", "--symlink", "usr/lib64", "/lib64",
        "--proc", "/proc", "--dev", "/dev",
        "--size", str(192 * 1024 * 1024), "--tmpfs", "/tmp",
        "--size", str(96 * 1024 * 1024), "--tmpfs", "/work",
        "--ro-bind", str(HERE), "/studio", "--chdir", "/work",
    ]
    for system_path in ("/etc/alternatives", "/etc/fonts", "/etc/ld.so.cache"):
        if Path(system_path).exists():
            command.extend(["--ro-bind", system_path, system_path])
    if source:
        command.extend(["--ro-bind", str(source), f"/{source.name}"])
    if python_packages:
        command.extend([
            "--ro-bind", str(python_packages), "/python-packages",
            "--setenv", "PYTHONPATH", "/python-packages",
        ])
    if chromium_dir:
        command.extend([
            "--ro-bind", str(chromium_dir), "/chromium-dist",
            "--setenv", "LD_LIBRARY_PATH", "/chromium-dist",
        ])
    return command + ["--"]


def run_gate(job, chromium):
    evidence = Path("/work/evidence")
    if job == "html":
        command = [
            sys.executable, "/studio/check_html.py", "/input.html",
            str(evidence), "--chromium", chromium,
        ]
    else:
        command = [
            "blender", "--background", "--factory-startup", "--disable-autoexec",
            "--python-exit-code", "3", "--python", "/studio/blender_smoke.py",
            "--", "--output", str(evidence),
        ]
        if job in ("blender-scene", "blender-animation"):
            command.extend(["--scene", "/scene.json"])
        if job == "blender-animation":
            command.append("--animate")
    result = subprocess.run(command, stdin=subprocess.DEVNULL, stdout=sys.stderr)
    if result.returncode not in (0, 1) or not (evidence / "report.json").is_file():
        return 2

    with tarfile.open(fileobj=sys.stdout.buffer, mode="w|") as archive:
        for name in sorted(ARTIFACTS[job]):
            artifact = evidence / name
            if artifact.is_symlink() or not artifact.is_file():
                return 2
            with artifact.open("rb") as source:
                member = tarfile.TarInfo(name)
                member.size = artifact.stat().st_size
                archive.addfile(member, source)
    return result.returncode


def publish_evidence(archive_file, evidence, job, exit_code):
    archive_file.seek(0)
    with tarfile.open(fileobj=archive_file, mode="r:") as archive:
        members = archive.getmembers()
        if (
            len(members) != len(ARTIFACTS[job])
            or {member.name for member in members} != ARTIFACTS[job]
            or any(not member.isfile() or member.size <= 0 for member in members)
            or sum(member.size for member in members) > MAX_ARCHIVE_BYTES
        ):
            raise ValueError("Invalid Studio evidence archive")
        report = json.load(archive.extractfile("report.json"))
        if report.get("passed") is not (exit_code == 0):
            raise ValueError("Studio report disagrees with the gate exit code")
        with tempfile.TemporaryDirectory(dir=evidence.parent) as stage:
            output = Path(stage) / "evidence"
            output.mkdir(mode=0o700)
            for member in members:
                with archive.extractfile(member) as source:
                    with (output / member.name).open("xb") as target:
                        shutil.copyfileobj(source, target)
            if evidence.exists() or evidence.is_symlink():
                raise FileExistsError("Studio evidence directory already exists")
            output.rename(evidence)
    return report


def run_isolated(job, evidence, source=None, python_packages=None, chromium_dir=None):
    # Copy the bounded input before handing it to the sandbox so its contents
    # cannot change between hashing, browser execution, and evidence export.
    with tempfile.TemporaryDirectory() as stage:
        staged_source = None
        if source:
            is_html = job == "html"
            limit = MAX_HTML_BYTES if is_html else MAX_SCENE_BYTES
            with source.open("rb") as input_file:
                data = input_file.read(limit + 1)
            if len(data) > limit:
                raise ValueError(f"Studio input exceeds {limit} bytes")
            staged_source = Path(stage) / ("input.html" if is_html else "scene.json")
            staged_source.write_bytes(data)
        command = sandbox_command(staged_source, python_packages, chromium_dir)
        chromium = "/chromium-dist/chromium" if chromium_dir else "/usr/bin/chromium"
        command.extend([
            "/usr/bin/python3", "/studio/run_isolated.py", "--inside",
            job, chromium,
        ])
        limit = str(MAX_ARCHIVE_BYTES)
        command = ["prlimit", f"--fsize={limit}:{limit}", "--", *command]
        with tempfile.TemporaryFile() as archive, tempfile.TemporaryFile() as log:
            result = subprocess.run(
                command, stdin=subprocess.DEVNULL, stdout=archive, stderr=log,
                timeout=120, env={"PATH": os.defpath},
            )
            if result.returncode not in (0, 1) or not 0 < archive.tell() <= MAX_ARCHIVE_BYTES:
                log.seek(max(0, log.tell() - 3_000))
                raise RuntimeError(log.read(3_000).decode("utf-8", errors="replace").strip()
                                   or "Studio sandbox did not return evidence")
            report = publish_evidence(archive, evidence, job, result.returncode)
    print(json.dumps(report))
    return result.returncode


def main():
    if len(sys.argv) == 4 and sys.argv[1] == "--inside":
        return run_gate(sys.argv[2], sys.argv[3])

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("job", choices=ARTIFACTS)
    parser.add_argument("evidence", type=Path, help="New private evidence directory")
    parser.add_argument("--html", type=Path, help="Standalone HTML input")
    parser.add_argument("--scene", type=Path, help="Blender scene JSON")
    parser.add_argument("--python-packages", type=Path, help="Trusted Playwright install")
    parser.add_argument("--chromium-dir", type=Path, help="Trusted browser distribution")
    args = parser.parse_args()
    needs_scene = args.job in ("blender-scene", "blender-animation")
    if (args.job == "html") != bool(args.html) or needs_scene != bool(args.scene):
        parser.error("Provide --html for html or --scene for blender-scene and blender-animation")

    try:
        requested_source = args.html or args.scene
        source = requested_source.resolve(strict=True) if requested_source else None
        extensions = {".html", ".htm"} if args.job == "html" else {".json"}
        if source and (not source.is_file() or source.suffix.lower() not in extensions):
            raise ValueError(f"Invalid source for {args.job}")
        evidence = args.evidence.parent.resolve(strict=True) / args.evidence.name
        if evidence.exists() or evidence.is_symlink():
            raise FileExistsError("Studio evidence directory already exists")
        for runtime in (args.python_packages, args.chromium_dir):
            if runtime and not runtime.is_dir():
                raise ValueError("Trusted runtime must be a directory")
        return run_isolated(
            args.job, evidence, source,
            args.python_packages.resolve() if args.python_packages else None,
            args.chromium_dir.resolve() if args.chromium_dir else None,
        )
    except (OSError, RuntimeError, ValueError, tarfile.TarError, subprocess.TimeoutExpired) as exc:
        print(f"Studio execution failed: {exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
