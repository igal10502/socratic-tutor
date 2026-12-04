"""One-time setup: backend venv + deps, frontend deps, .env from .env.example.

Run with Python 3.12+:  make setup   (or: py -3.12 scripts/setup.py)
"""

import shutil
import subprocess
import sys
import venv
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BACKEND = ROOT / "backend"
FRONTEND = ROOT / "frontend"
VENV = BACKEND / ".venv"
VENV_PY = VENV / ("Scripts/python.exe" if sys.platform == "win32" else "bin/python")


def run(cmd: list[str], cwd: Path) -> None:
    print(f"$ {' '.join(cmd)}  (in {cwd.relative_to(ROOT) or '.'})", flush=True)
    subprocess.run(cmd, cwd=cwd, check=True)


def main() -> None:
    if sys.version_info < (3, 12):  # noqa: UP036 - runs before the venv exists, on any Python
        sys.exit(f"Python 3.12+ required, found {sys.version.split()[0]}")

    if not VENV_PY.exists():
        print("Creating backend/.venv", flush=True)
        venv.EnvBuilder(with_pip=True).create(VENV)
    run([str(VENV_PY), "-m", "pip", "install", "-q", "--upgrade", "pip"], BACKEND)
    run([str(VENV_PY), "-m", "pip", "install", "-q", "-e", ".[dev]"], BACKEND)

    npm = shutil.which("npm")
    if not npm:
        sys.exit("npm not found: install Node.js LTS (https://nodejs.org) and re-run.")
    run([npm, "install"], FRONTEND)

    env, example = ROOT / ".env", ROOT / ".env.example"
    if not env.exists():
        shutil.copyfile(example, env)
        print("Created .env from .env.example: add your ANTHROPIC_API_KEY there.")

    (ROOT / "data").mkdir(exist_ok=True)
    print("\nSetup done. Start both servers with:  make dev")


if __name__ == "__main__":
    main()
