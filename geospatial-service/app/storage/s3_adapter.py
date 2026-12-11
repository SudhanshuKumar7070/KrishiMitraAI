import hashlib
from typing import Any, BinaryIO, Dict, Iterator, Optional
import boto3
from boto3.s3.transfer import TransferConfig
from botocore.config import Config
from botocore.exceptions import BotoCoreError, ClientError, EndpointConnectionError
from app.core.config import settings
from app.core.logging import logger
from app.storage.base import (
    ChecksumMismatchError,
    StorageAdapter,
    StorageNotFoundError,
    StorageUnavailableError,
    StoredObjectMetadata,
    UploadResult,
)
from app.storage.validation import (
    bound_presigned_expiry,
    validate_content_type,
    validate_object_key,
)


class _HashingStreamWrapper:
    """Wraps a binary stream to compute SHA-256 and byte count incrementally during streaming."""

    def __init__(self, stream: BinaryIO) -> None:
        self._stream = stream
        self._hasher = hashlib.sha256()
        self.size_bytes = 0

    def read(self, amount: int = -1) -> bytes:
        chunk = self._stream.read(amount)
        if chunk:
            self._hasher.update(chunk)
            self.size_bytes += len(chunk)
        return chunk

    @property
    def sha256_hex(self) -> str:
        return self._hasher.hexdigest()


class S3StorageAdapter(StorageAdapter):
    """
    S3-compatible object storage adapter (MinIO for local dev, AWS S3 / R2 / GCS S3-interop in prod).
    All binary transfers use streaming to avoid loading large rasters into memory.
    """

    def __init__(
        self,
        bucket: Optional[str] = None,
        client: Optional[Any] = None,
    ) -> None:
        self.bucket = bucket or settings.s3_bucket
        self._client = client or self._create_client()
        self._transfer_config = TransferConfig(
            multipart_threshold=8 * 1024 * 1024,
            multipart_chunksize=8 * 1024 * 1024,
            max_concurrency=4,
            use_threads=True,
        )

    @staticmethod
    def _create_client() -> Any:
        s3_config = Config(
            signature_version="s3v4",
            s3={"addressing_style": "path" if settings.s3_force_path_style else "virtual"},
            connect_timeout=5,
            read_timeout=30,
            retries={"max_attempts": 2, "mode": "standard"},
        )
        kwargs: Dict[str, Any] = {
            "region_name": settings.s3_region,
            "config": s3_config,
        }
        if settings.s3_endpoint_url:
            kwargs["endpoint_url"] = settings.s3_endpoint_url
        if settings.s3_access_key_id and settings.s3_secret_access_key:
            kwargs["aws_access_key_id"] = settings.s3_access_key_id
            kwargs["aws_secret_access_key"] = settings.s3_secret_access_key
        return boto3.client("s3", **kwargs)

    @staticmethod
    def _is_not_found_error(exc: ClientError) -> bool:
        code = str(exc.response.get("Error", {}).get("Code", ""))
        status = exc.response.get("ResponseMetadata", {}).get("HTTPStatusCode")
        return code in {"404", "NoSuchKey", "NotFound"} or status == 404

    def upload_stream(
        self,
        key: str,
        stream: BinaryIO,
        content_type: str,
        expected_sha256: Optional[str] = None,
        metadata: Optional[Dict[str, str]] = None,
    ) -> UploadResult:
        safe_key = validate_object_key(key)
        safe_content_type = validate_content_type(content_type)
        hashing_stream = _HashingStreamWrapper(stream)

        extra_args: Dict[str, Any] = {"ContentType": safe_content_type}
        if metadata:
            extra_args["Metadata"] = {str(k): str(v) for k, v in metadata.items()}

        try:
            self._client.upload_fileobj(
                Fileobj=hashing_stream,
                Bucket=self.bucket,
                Key=safe_key,
                ExtraArgs=extra_args,
                Config=self._transfer_config,
            )
        except (EndpointConnectionError, BotoCoreError, ClientError) as exc:
            logger.error(
                "S3 streaming upload failed",
                extra={"extra_fields": {"objectKey": safe_key, "errorType": type(exc).__name__}},
            )
            raise StorageUnavailableError("Failed to upload artifact to object storage") from exc

        actual_sha256 = hashing_stream.sha256_hex
        if expected_sha256 and actual_sha256.lower() != expected_sha256.lower():
            raise ChecksumMismatchError(expected=expected_sha256, actual=actual_sha256)

        head = self.get_metadata(safe_key)
        return UploadResult(
            object_key=safe_key,
            content_type=safe_content_type,
            size_bytes=hashing_stream.size_bytes,
            checksum_sha256=actual_sha256,
            etag=head.etag,
        )

    def download_stream(self, key: str, chunk_size: int = 65536) -> Iterator[bytes]:
        safe_key = validate_object_key(key)
        try:
            response = self._client.get_object(Bucket=self.bucket, Key=safe_key)
        except ClientError as exc:
            if self._is_not_found_error(exc):
                raise StorageNotFoundError(safe_key) from exc
            raise StorageUnavailableError("Failed to download artifact from object storage") from exc
        except (EndpointConnectionError, BotoCoreError) as exc:
            raise StorageUnavailableError("Object storage service is unreachable") from exc

        body = response["Body"]
        try:
            for chunk in body.iter_chunks(chunk_size=chunk_size):
                if chunk:
                    yield chunk
        finally:
            body.close()

    def exists(self, key: str) -> bool:
        safe_key = validate_object_key(key)
        try:
            self._client.head_object(Bucket=self.bucket, Key=safe_key)
            return True
        except ClientError as exc:
            if self._is_not_found_error(exc):
                return False
            raise StorageUnavailableError("Failed to check object existence") from exc
        except (EndpointConnectionError, BotoCoreError) as exc:
            raise StorageUnavailableError("Object storage service is unreachable") from exc

    def get_metadata(self, key: str) -> StoredObjectMetadata:
        safe_key = validate_object_key(key)
        try:
            head = self._client.head_object(Bucket=self.bucket, Key=safe_key)
        except ClientError as exc:
            if self._is_not_found_error(exc):
                raise StorageNotFoundError(safe_key) from exc
            raise StorageUnavailableError("Failed to retrieve object metadata") from exc
        except (EndpointConnectionError, BotoCoreError) as exc:
            raise StorageUnavailableError("Object storage service is unreachable") from exc

        raw_etag = head.get("ETag")
        return StoredObjectMetadata(
            object_key=safe_key,
            content_type=head.get("ContentType", "application/octet-stream"),
            size_bytes=int(head.get("ContentLength", 0)),
            etag=raw_etag.strip('"') if isinstance(raw_etag, str) else None,
            last_modified=head.get("LastModified"),
            metadata=dict(head.get("Metadata") or {}),
        )

    def delete_object(self, key: str) -> None:
        safe_key = validate_object_key(key)
        try:
            self._client.delete_object(Bucket=self.bucket, Key=safe_key)
        except (EndpointConnectionError, BotoCoreError, ClientError) as exc:
            raise StorageUnavailableError("Failed to delete artifact from object storage") from exc

    def generate_presigned_url(self, key: str, expires_in_seconds: Optional[int] = None) -> str:
        safe_key = validate_object_key(key)
        expiry = bound_presigned_expiry(expires_in_seconds)
        try:
            return self._client.generate_presigned_url(
                ClientMethod="get_object",
                Params={"Bucket": self.bucket, "Key": safe_key},
                ExpiresIn=expiry,
            )
        except (EndpointConnectionError, BotoCoreError, ClientError) as exc:
            raise StorageUnavailableError("Failed to generate presigned download URL") from exc

    def verify_object_checksum(self, key: str, expected_sha256: str) -> str:
        """Streams object chunks to compute SHA-256 without loading the raster into memory."""
        hasher = hashlib.sha256()
        for chunk in self.download_stream(key):
            hasher.update(chunk)
        actual = hasher.hexdigest()
        if actual.lower() != expected_sha256.lower():
            raise ChecksumMismatchError(expected=expected_sha256, actual=actual)
        return actual
