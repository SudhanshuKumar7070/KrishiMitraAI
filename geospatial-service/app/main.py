import time
import uuid
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from app.api.routes.geometry import router as geometry_router
from app.api.routes.health import router as health_router
from app.api.routes.raster import router as raster_router
from app.api.routes.storage import router as storage_router
from app.core.config import settings
from app.core.exceptions import (
    GeospatialError,
    geospatial_error_handler,
    unhandled_exception_handler,
    validation_error_handler,
)
from app.core.logging import logger


def create_app() -> FastAPI:
    app = FastAPI(
        title="Krishimitra AI — Geospatial Service",
        version="0.1.0",
        docs_url="/docs" if settings.app_env != "production" else None,
        redoc_url=None,
    )

    @app.middleware("http")
    async def request_context_middleware(request: Request, call_next):
        request_id = request.headers.get("X-Request-Id") or str(uuid.uuid4())
        request.state.request_id = request_id
        start = time.perf_counter()

        response = await call_next(request)
        duration_ms = round((time.perf_counter() - start) * 1000, 2)
        response.headers["X-Request-Id"] = request_id

        logger.info(
            "HTTP request completed",
            extra={
                "requestId": request_id,
                "extra_fields": {
                    "method": request.method,
                    "path": request.url.path,
                    "statusCode": response.status_code,
                    "durationMs": duration_ms,
                },
            },
        )
        return response

    app.add_exception_handler(GeospatialError, geospatial_error_handler)
    app.add_exception_handler(RequestValidationError, validation_error_handler)
    app.add_exception_handler(Exception, unhandled_exception_handler)

    app.include_router(health_router)
    app.include_router(geometry_router)
    app.include_router(storage_router)
    app.include_router(raster_router)

    return app


app = create_app()
