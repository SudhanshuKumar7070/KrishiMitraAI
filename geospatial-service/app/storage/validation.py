import re
from app.core.config import settings
from app.storage.base import InvalidStorageInputError

ALLOWED_CONTENT_TYPES = frozenset(
    {
        "image/tiff",
        "image/geotiff",
        "application/octet-stream",
        "application/json",
    }
)

OBJECT_KEY_PATTERN = re.compile(r"^[a-zA-Z0-9][a-zA-Z0-9/_\-.]{2,511}$")


def validate_object_key(key: str) -> str:
    if not key or not isinstance(key, str):
        raise InvalidStorageInputError("Object key must be a non-empty string", code="INVALID_OBJECT_KEY")
    if key.startswith("/") or ".." in key or "\\" in key:
        raise InvalidStorageInputError(
            "Object key contains forbidden path traversal or leading slash characters",
            code="INVALID_OBJECT_KEY",
        )
    if not OBJECT_KEY_PATTERN.match(key):
        raise InvalidStorageInputError(
            "Object key contains invalid characters or exceeds length limits",
            code="INVALID_OBJECT_KEY",
        )
    return key


def validate_content_type(content_type: str) -> str:
    normalized = (content_type or "").split(";")[0].strip().lower()
    if normalized not in ALLOWED_CONTENT_TYPES:
        raise InvalidStorageInputError(
            f"Unsupported artifact content type '{content_type}'",
            code="INVALID_CONTENT_TYPE",
        )
    return normalized


def bound_presigned_expiry(expires_in_seconds: int | None) -> int:
    expiry = (
        settings.s3_presigned_expiry_seconds
        if expires_in_seconds is None
        else int(expires_in_seconds)
    )
    if expiry <= 0 or expiry > settings.s3_max_presigned_expiry_seconds:
        raise InvalidStorageInputError(
            f"Presigned URL expiration must be between 1 and {settings.s3_max_presigned_expiry_seconds} seconds",
            code="INVALID_PRESIGNED_EXPIRY",
        )
    return expiry
