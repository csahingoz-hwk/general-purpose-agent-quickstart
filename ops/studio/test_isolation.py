"""Exercise the actual job sandbox with a synthetic file, process and listener."""

import json
import os
from pathlib import Path
import socket
import subprocess
import tempfile
import unittest

from run_isolated import sandbox_command


PROBE = """
import json
import os
from pathlib import Path
import socket
import sys

try:
    with socket.create_connection(("127.0.0.1", int(sys.argv[2])), timeout=1):
        can_connect = True
except OSError:
    can_connect = False

print(json.dumps({
    "canConnectToHost": can_connect,
    "canReadHostFile": Path(sys.argv[1]).exists(),
    "canSeeHostSecret": "STUDIO_TEST_SECRET" in os.environ,
    "networkNamespace": os.readlink("/proc/self/ns/net"),
    "pidNamespace": os.readlink("/proc/self/ns/pid"),
    "freshWorkspace": list(Path("/work").iterdir()) == [],
}))
Path("/work/probe-marker").write_text("private to this invocation")
"""


class StudioIsolationTest(unittest.TestCase):
    def test_host_and_consecutive_jobs_are_isolated(self):
        with tempfile.TemporaryDirectory() as directory, socket.socket() as listener:
            secret_file = Path(directory) / "synthetic-secret.txt"
            secret_file.write_text("synthetic-secret")
            listener.bind(("127.0.0.1", 0))
            listener.listen()
            port = listener.getsockname()[1]
            with socket.create_connection(("127.0.0.1", port), timeout=1):
                pass

            for _ in range(2):
                output = subprocess.check_output(
                    [*sandbox_command(), "/usr/bin/python3", "-c", PROBE, str(secret_file), str(port)],
                    env={"PATH": os.defpath, "STUDIO_TEST_SECRET": "synthetic-secret"},
                    timeout=10,
                )
                report = json.loads(output)
                self.assertFalse(report["canConnectToHost"])
                self.assertFalse(report["canReadHostFile"])
                self.assertFalse(report["canSeeHostSecret"])
                self.assertNotEqual(report["networkNamespace"], os.readlink("/proc/self/ns/net"))
                self.assertNotEqual(report["pidNamespace"], os.readlink("/proc/self/ns/pid"))
                self.assertTrue(report["freshWorkspace"])


if __name__ == "__main__":
    unittest.main()
