"""Run the FastAPI backend (port 8000) and Vite frontend (port 5173) together.

Vite opens the browser on start. Ctrl+C stops both.
"""

import shutil
import signal
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BACKEND = ROOT / "backend"
FRONTEND = ROOT / "frontend"
VENV_PY = BACKEND / ".venv" / ("Scripts/python.exe" if sys.platform == "win32" else "bin/python")
HEALTH_URL = "http://127.0.0.1:8000/health"


def wait_for_backend(proc: subprocess.Popen, timeout: float = 60.0) -> bool:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if proc.poll() is not None:
            return False
        try:
            with urllib.request.urlopen(HEALTH_URL, timeout=1) as resp:
                if resp.status == 200:
                    return True
        except OSError:
            pass
        time.sleep(0.3)
    return False


def main() -> int:
    if not VENV_PY.exists():
        sys.exit("backend/.venv missing: run `make setup` first.")
    npm = shutil.which("npm")
    if not npm:
        sys.exit("npm not found: install Node.js LTS.")

    procs = [
        subprocess.Popen(
            [str(VENV_PY), "-m", "uvicorn", "app.main:app", "--reload", "--port", "8000"],
            cwd=BACKEND,
        )
    ]
    try:
        # Start Vite (which opens the browser) only once the API answers, so the
        # first page load doesn't race the backend.
        if not wait_for_backend(procs[0]):
            print("Backend did not become healthy; see errors above.", file=sys.stderr)
            return 1
        procs.append(subprocess.Popen([npm, "run", "dev"], cwd=FRONTEND))
        while all(p.poll() is None for p in procs):
            time.sleep(0.5)
    except KeyboardInterrupt:
        pass
    finally:
        for p in procs:
            if p.poll() is None:
                if sys.platform == "win32":
                    # /T kills the whole tree (npm -> node, uvicorn reloader -> worker).
                    subprocess.run(
                        ["taskkill", "/F", "/T", "/PID", str(p.pid)],
                        check=False,
                        capture_output=True,
                    )
                else:
                    p.send_signal(signal.SIGINT)
        for p in procs:
            try:
                p.wait(timeout=10)
            except subprocess.TimeoutExpired:
                p.kill()
    return max((p.returncode or 0) for p in procs)


if __name__ == "__main__":
    sys.exit(main())
