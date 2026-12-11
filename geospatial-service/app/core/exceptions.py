from typing import Any, Optional
from fastapi import Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from app.core.logging import logger


class GeospatialError(Exception):
    def __init__(
        self,
        status_code: int,
        code: str,
        message: str,
        details: Optional[Any] = None,
    ) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message
        self.details = details


class InvalidRequestError(GeospatialError):
    def __init__(self, message: str, details: Optional[Any] = None) -> None:
        super().__init__(400, "INVALID_REQUEST", message, details)


class InvalidGeoJsonError(GeospatialError):
    def __init__(self, message: str, code: str = "INVALID_GEOJSON", details: Optional[Any] = None) -> None:
        super().__init__(422, code, message, details)


class UnsupportedGeometryError(GeospatialError):
    def __init__(self, message: str, details: Optional[Any] = None) -> None:
        super().__init__(422, "UNSUPPORTED_GEOMETRY_TYPE", message, details)


class InvalidGeometryError(GeospatialError):
    def __init__(self, message: str, code: str = "INVALID_GEOMETRY", details: Optional[Any] = None) -> None:
        super().__init__(422, code, message, details)


class InternalProcessingError(GeospatialError):
    def __init__(self, message: str = "Internal geospatial processing error") -> None:
        super().__init__(500, "INTERNAL_PROCESSING_ERROR", message, None)


class TemporaryServiceError(GeospatialError):
    def __init__(self, message: str = "Geospatial service temporarily unavailable") -> None:
        super().__init__(503, "TEMPORARY_SERVICE_FAILURE", message, None)


def _get_request_id(request: Request) -> str:
    return getattr(request.state, "request_id", "unknown")


async def geospatial_error_handler(request: Request, exc: GeospatialError) -> JSONResponse:
    request_id = _get_request_id(request)
    logger.warning(
        exc.message,
        extra={"requestId": request_id, "extra_fields": {"code": exc.code, "statusCode": exc.status_code}},
    )
    return JSONResponse(
        status_code=exc.status_code,
        content={
            "success": False,
            "error": {
                "code": exc.code,
                "message": exc.message,
                **({"details": exc.details} if exc.details is not None else {}),
            },
            "requestId": request_id,
        },
    )


async def validation_error_handler(request: Request, exc: RequestValidationError) -> JSONResponse:
    request_id = _get_request_id(request)
    return JSONResponse(
        status_code=400,
        content={
            "success": False,
            "error": {
                "code": "INVALID_REQUEST",
                "message": "Request body validation failed",
                "details": exc.errors(),
            },
            "requestId": request_id,
        },
    )


async def unhandled_exception_handler(request: Request, exc: Exception) -> JSONResponse:
    request_id = _get_request_id(request)
    logger.error(
        "Unhandled exception during geospatial request",
        extra={"requestId": request_id, "extra_fields": {"errorType": type(exc).__name__}},
    )
    return JSONResponse(
        status_code=500,
        content={
            "success": False,
            "error": {
                "code": "INTERNAL_PROCESSING_ERROR",
                "message": "An unexpected error occurred while processing the geometry",
            },
            "requestId": request_id,
        },
    )
