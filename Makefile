# StudyDesk. Works with GNU make on Windows (cmd) and macOS/Linux (sh).
# Recipes only call python/npm with arguments, so they run under either shell.

ifeq ($(OS),Windows_NT)
  PY_BOOT ?= py -3.12
  VENV_PY := backend/.venv/Scripts/python.exe
else
  PY_BOOT ?= python3.12
  VENV_PY := backend/.venv/bin/python
endif

.PHONY: help setup dev backend frontend test test-backend test-frontend lint lint-backend lint-frontend format

help:
	@echo "make setup    - create backend venv, install deps, create .env"
	@echo "make dev      - run API (:8000) + web (:5173) and open the browser"
	@echo "make test     - pytest + vitest"
	@echo "make lint     - ruff + oxlint + tsc"
	@echo "make format   - ruff format (backend)"

setup:
	$(PY_BOOT) scripts/setup.py

dev:
	$(VENV_PY) scripts/dev.py

# API only, no auto-reload (make dev restarts it on change; see scripts/dev.py).
backend:
	$(VENV_PY) -m uvicorn app.main:app --port 8000 --app-dir backend

frontend:
	npm --prefix frontend run dev

test: test-backend test-frontend

test-backend:
	$(VENV_PY) -m pytest backend

test-frontend:
	npm --prefix frontend test

lint: lint-backend lint-frontend

lint-backend:
	$(VENV_PY) -m ruff check backend scripts
	$(VENV_PY) -m ruff format --check backend scripts

lint-frontend:
	npm --prefix frontend run lint

format:
	$(VENV_PY) -m ruff format backend scripts
	$(VENV_PY) -m ruff check --fix backend scripts
