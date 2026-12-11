import hashlib
import io
import os
import httpx
import pytest
from botocore.exceptions import ClientError
from app.core.config import settings
from app.storage.base import StorageNotFoundError
from app.storage.s3_adapter import S3StorageAdapter

RUN_MINIO_TESTS = os.getenv("S3_INTEGRATION_TEST", "").lower() == "true"


@pytest.mark.skipif(
    not RUN_MINIO_TESTS,
    reason="Set S3_INTEGRATION_TEST=true with local MinIO running to execute live MinIO integration tests",
)
def test_minio_full_storage_lifecycle_and_security():
    adapter = S3StorageAdapter()
    client = adapter._client
    bucket = settings.s3_bucket

    # 1. Bucket initialization
    try:
        client.head_bucket(Bucket=bucket)
    except ClientError:
        client.create_bucket(Bucket=bucket)

    # 2. Private bucket access (anonymous request must fail with 403)
    endpoint = (settings.s3_endpoint_url or "http://127.0.0.1:9000").rstrip("/")
    anon_res = httpx.get(f"{endpoint}/{bucket}/nonexistent-probe.tif", timeout=5.0)
    assert anon_res.status_code in (403, 401)

    # 3–7. Streaming + Multipart upload (>8MB threshold) + Incremental SHA-256 + Streaming download
    payload = b"MINIO_MULTIPART_GEOTIFF_" + (b"\xAB\xCD\xEF\x01" * 2_200_000)  # ~8.8 MB
    expected_sha = hashlib.sha256(payload).hexdigest()
    key = "farms/minio-test/boundaries/b1/runs/r1/sentinel-2/raw_band/v1/multipart-live.tif"

    upload_res = adapter.upload_stream(
        key=key,
        stream=io.BytesIO(payload),
        content_type="image/tiff",
        expected_sha256=expected_sha,
        metadata={"farmId": "minio-test"},
    )
    assert upload_res.size_bytes == len(payload)
    assert upload_res.checksum_sha256 == expected_sha

    # 8. Object existence
    assert adapter.exists(key) is True

    # 9. Object metadata retrieval
    meta = adapter.get_metadata(key)
    assert meta.size_bytes == len(payload)
    assert meta.content_type == "image/tiff"
    assert meta.metadata.get("farmid") == "minio-test" or meta.metadata.get("farmId") == "minio-test"

    # Streaming download & checksum match
    downloaded_hasher = hashlib.sha256()
    downloaded_len = 0
    for chunk in adapter.download_stream(key, chunk_size=262144):
        downloaded_hasher.update(chunk)
        downloaded_len += len(chunk)
    assert downloaded_len == len(payload)
    assert downloaded_hasher.hexdigest() == expected_sha

    # 10. Missing-object handling
    missing_key = "farms/minio-test/boundaries/b1/runs/r1/sentinel-2/raw_band/v1/does-not-exist.tif"
    assert adapter.exists(missing_key) is False
    with pytest.raises(StorageNotFoundError):
        adapter.get_metadata(missing_key)

    # 11–12. Presigned URL generation & retrieval against running MinIO
    presigned_url = adapter.generate_presigned_url(key, expires_in_seconds=60)
    signed_res = httpx.get(presigned_url, timeout=15.0)
    assert signed_res.status_code == 200
    assert hashlib.sha256(signed_res.content).hexdigest() == expected_sha

    # 13. Object deletion
    adapter.delete_object(key)
    assert adapter.exists(key) is False
