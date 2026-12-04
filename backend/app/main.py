import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app import __version__
from app.config import get_settings
from app.db import init_db
from app.ingest import jobs
from app.routers import courses, documents, health

logging.basicConfig(level=logging.INFO, format="%(levelname)s:     %(name)s: %(message)s")


@asynccontextmanager
async def lifespan(_: FastAPI):
    init_db()
    jobs.resume_pending()
    yield
    jobs.shutdown()


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(title="StudyDesk API", version=__version__, lifespan=lifespan)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=[o.strip() for o in settings.studydesk_cors_origins.split(",") if o.strip()],
        allow_methods=["*"],
        allow_headers=["*"],
    )
    app.include_router(health.router)
    app.include_router(courses.router)
    app.include_router(documents.router)
    return app


app = create_app()
