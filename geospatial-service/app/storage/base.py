from dataclasses import dataclass
from datetime import datetime
from typing import BinaryIO, Dict, Iterator, Optional, Protocol
from app.core.exceptions import GeospatialError


class StorageNotFoundError(GeospatialError):
    def __init__(self, key: str) -> None:
        super().__init__(404, "STORAGE_OBJECT_NOT_FOUND", f"Object not found: {key}")


class InvalidStorageInputError(GeospatialError):
    def __init__(self, message: str, code: str = "INVALID_STORAGE_INPUT") -> None:
        super().__init__(400, code, message)


class ChecksumMismatchError(GeospatialError):
    def __init__(self, expected: str, actual: str) -> None:
        super().__init__(
            422,
            "CHECKSUM_MISMATCH",
            "Uploaded object checksum does not match expected SHA-256 digest",
            details={"expected": expected, "actual": actual},
        )


class StorageUnavailableError(GeospatialError):
    def __init__(self, message: str = "Object storage service is currently unavailable") -> None:
        super().__init__(503, "STORAGE_UNAVAILABLE", message)


@dataclass(frozen=True)
class UploadResult:
    object_key: str
    content_type: str
    size_bytes: int
    checksum_sha256: str
    etag: Optional[str] = None


@dataclass(frozen=True)
class StoredObjectMetadata:
    object_key: str
    content_type: str
    size_bytes: int
    etag: Optional[str]
    last_modified: Optional[datetime]
    metadata: Dict[str, str]


class StorageAdapter(Protocol):
    def upload_stream(
        self,
        key: str,
        stream: BinaryIO,
        content_type: str,
        expected_sha256: Optional[str] = None,
        metadata: Optional[Dict[str, str]] = None,
    ) -> UploadResult: ...

    def download_stream(self, key: str, chunk_size: int = 65536) -> Iterator[bytes]: ...

    def exists(self, key: str) -> bool: ...

    def get_metadata(self, key: str) -> StoredObjectMetadata: ...

    def delete_object(self, key: str) -> None: ...

    def generate_presigned_url(self, key: str, expires_in_seconds: Optional[int] = None) -> str: ...
