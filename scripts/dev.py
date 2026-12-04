"""Run the FastAPI backend (port 8000) and Vite frontend (port 5173) together.

The backend restarts when files in backend/app or backend/prompts change. We do
the reloading here instead of `uvicorn --reload`: on Windows uvicorn's reloader
stops its worker by broadcasting Ctrl+C to the whole console, which also ends
npm and this script. If the backend crashes (say, a syntax error) it is restarted
on the next save; the frontend keeps running.

Vite opens the browser once the API is healthy. Ctrl+C stops both.
"""

import contextlib
import os
import shutil
import signal
import subprocess
import sys
import threading
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BACKEND = ROOT / "backend"
FRONTEND = ROOT / "frontend"
VENV_PY = BACKEND / ".venv" / ("Scripts/python.exe" if sys.platform == "win32" else "bin/python")
HEALTH_URL = "http://127.0.0.1:8000/health"
WATCH_DIRS = [BACKEND / "app", BACKEND / "prompts"]
WIN = sys.platform == "win32"


def spawn(cmd: list[str], cwd: Path) -> subprocess.Popen:
    if WIN:
        return subprocess.Popen(cmd, cwd=cwd, creationflags=subprocess.CREATE_NEW_PROCESS_GROUP)
    return subprocess.Popen(cmd, cwd=cwd, start_new_session=True)


def kill_tree(proc: subprocess.Popen) -> None:
    if proc.poll() is not None:
        return
    if WIN:
        # /T kills the whole tree (npm -> node).
        subprocess.run(
            ["taskkill", "/F", "/T", "/PID", str(proc.pid)], check=False, capture_output=True
        )
    else:
        with contextlib.suppress(ProcessLookupError):
            os.killpg(proc.pid, signal.SIGTERM)
    try:
        proc.wait(timeout=10)
    except subprocess.TimeoutExpired:
        proc.kill()


def start_backend() -> subprocess.Popen:
    return spawn([str(VENV_PY), "-m", "uvicorn", "app.main:app", "--port", "8000"], BACKEND)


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


def watch_backend(changed: threading.Event, stop: threading.Event) -> None:
    from watchfiles import watch  # installed with uvicorn[standard]

    for changes in watch(*WATCH_DIRS, stop_event=stop):
        names = sorted({Path(p).name for _, p in changes})
        print(f"[dev] change in {', '.join(names)}: restarting backend", flush=True)
        changed.set()


def main() -> int:
    if not VENV_PY.exists():
        sys.exit("backend/.venv missing: run `make setup` first.")
    npm = shutil.which("npm")
    if not npm:
        sys.exit("npm not found: install Node.js LTS.")

    backend = start_backend()
    frontend: subprocess.Popen | None = None
    changed, stop = threading.Event(), threading.Event()
    threading.Thread(target=watch_backend, args=(changed, stop), daemon=True).start()
    try:
        # Start Vite (which opens the browser) only once the API answers, so the
        # first page load doesn't race the backend.
        if not wait_for_backend(backend):
            print("[dev] backend did not become healthy; see errors above.", file=sys.stderr)
            return 1
        frontend = spawn([npm, "run", "dev"], FRONTEND)
        crashed_reported = False
        while frontend.poll() is None:
            if changed.is_set():
                changed.clear()
                time.sleep(0.2)  # let editors finish writing
                changed.clear()
                kill_tree(backend)
                backend = start_backend()
                crashed_reported = False
            elif backend.poll() is not None and not crashed_reported:
                print("[dev] backend exited; fix the error and save to restart.", flush=True)
                crashed_reported = True
            time.sleep(0.3)
        return frontend.returncode or 0
    except KeyboardInterrupt:
        return 0
    finally:
        stop.set()
        kill_tree(backend)
        if frontend is not None:
            kill_tree(frontend)


if __name__ == "__main__":
    sys.exit(main())
