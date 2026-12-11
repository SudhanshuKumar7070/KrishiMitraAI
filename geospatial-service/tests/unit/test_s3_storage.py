import hashlib
import io
import os
from datetime import datetime, timezone
import pytest
from botocore.exceptions import ClientError, EndpointConnectionError
from app.storage.base import (
    ChecksumMismatchError,
    InvalidStorageInputError,
    StorageNotFoundError,
    StorageUnavailableError,
)
from app.storage.s3_adapter import S3StorageAdapter


class FakeStreamingBody:
    def __init__(self, data: bytes) -> None:
        self._data = data
        self.closed = False

    def iter_chunks(self, chunk_size: int = 65536):
        for i in range(0, len(self._data), chunk_size):
            yield self._data[i : i + chunk_size]

    def close(self) -> None:
        self.closed = True


class FakeS3Client:
    def __init__(self) -> None:
        self.objects = {}
        self.fail_next_upload = False
        self.fail_connection = False

    def upload_fileobj(self, Fileobj, Bucket, Key, ExtraArgs=None, Config=None):
        if self.fail_connection:
            raise EndpointConnectionError(endpoint_url="http://127.0.0.1:9000")
        if self.fail_next_upload:
            # Simulate partial read then interrupted network failure
            Fileobj.read(16)
            raise ClientError(
                {"Error": {"Code": "RequestTimeout", "Message": "Stream interrupted"}},
                "PutObject",
            )
        buf = bytearray()
        while True:
            chunk = Fileobj.read(8192)
            if not chunk:
                break
            buf.extend(chunk)
        data = bytes(buf)
        self.objects[(Bucket, Key)] = {
            "body": data,
            "content_type": (ExtraArgs or {}).get("ContentType", "application/octet-stream"),
            "metadata": (ExtraArgs or {}).get("Metadata", {}),
            "etag": hashlib.md5(data).hexdigest(),
            "last_modified": datetime.now(timezone.utc),
        }

    def get_object(self, Bucket, Key):
        if self.fail_connection:
            raise EndpointConnectionError(endpoint_url="http://127.0.0.1:9000")
        obj = self.objects.get((Bucket, Key))
        if not obj:
            raise ClientError(
                {"Error": {"Code": "NoSuchKey", "Message": "Not found"}, "ResponseMetadata": {"HTTPStatusCode": 404}},
                "GetObject",
            )
        return {"Body": FakeStreamingBody(obj["body"])}

    def head_object(self, Bucket, Key):
        if self.fail_connection:
            raise EndpointConnectionError(endpoint_url="http://127.0.0.1:9000")
        obj = self.objects.get((Bucket, Key))
        if not obj:
            raise ClientError(
                {"Error": {"Code": "404", "Message": "Not found"}, "ResponseMetadata": {"HTTPStatusCode": 404}},
                "HeadObject",
            )
        return {
            "ContentType": obj["content_type"],
            "ContentLength": len(obj["body"]),
            "ETag": f'"{obj["etag"]}"',
            "LastModified": obj["last_modified"],
            "Metadata": obj["metadata"],
        }

    def delete_object(self, Bucket, Key):
        self.objects.pop((Bucket, Key), None)

    def generate_presigned_url(self, ClientMethod, Params, ExpiresIn):
        return f"https://storage.example/{Params['Bucket']}/{Params['Key']}?X-Amz-Expires={ExpiresIn}"


def test_streaming_upload_download_exists_and_metadata():
    fake = FakeS3Client()
    adapter = S3StorageAdapter(bucket="krishimitra-rasters", client=fake)
    payload = b"GEOTIFF_HEADER_" + (b"\x01\x02\x03\x04" * 20000)  # ~80KB multi-chunk stream
    expected_sha = hashlib.sha256(payload).hexdigest()
    key = "farms/f1/boundaries/b1/runs/r1/sentinel-2/raw_band/v1/test-uuid.tif"

    result = adapter.upload_stream(
        key=key,
        stream=io.BytesIO(payload),
        content_type="image/tiff",
        expected_sha256=expected_sha,
        metadata={"farmId": "f1"},
    )

    assert result.object_key == key
    assert result.size_bytes == len(payload)
    assert result.checksum_sha256 == expected_sha
    assert adapter.exists(key) is True

    meta = adapter.get_metadata(key)
    assert meta.size_bytes == len(payload)
    assert meta.content_type == "image/tiff"
    assert meta.metadata["farmId"] == "f1"

    chunks = list(adapter.download_stream(key, chunk_size=16384))
    assert len(chunks) > 1
    assert b"".join(chunks) == payload


def test_checksum_mismatch_raises_error():
    adapter = S3StorageAdapter(bucket="krishimitra-rasters", client=FakeS3Client())
    with pytest.raises(ChecksumMismatchError):
        adapter.upload_stream(
            key="farms/f1/boundaries/b1/runs/r1/sentinel-2/raw_band/v1/bad-sha.tif",
            stream=io.BytesIO(b"raster-bytes"),
            content_type="image/tiff",
            expected_sha256="0" * 64,
        )


def test_missing_object_and_exists_false():
    adapter = S3StorageAdapter(bucket="krishimitra-rasters", client=FakeS3Client())
    missing_key = "farms/f1/boundaries/b1/runs/r1/sentinel-2/raw_band/v1/missing.tif"

    assert adapter.exists(missing_key) is False
    with pytest.raises(StorageNotFoundError):
        adapter.get_metadata(missing_key)
    with pytest.raises(StorageNotFoundError):
        list(adapter.download_stream(missing_key))


def test_interrupted_upload_and_storage_unavailability():
    fake = FakeS3Client()
    adapter = S3StorageAdapter(bucket="krishimitra-rasters", client=fake)
    key = "farms/f1/boundaries/b1/runs/r1/sentinel-2/raw_band/v1/interrupted.tif"

    fake.fail_next_upload = True
    with pytest.raises(StorageUnavailableError):
        adapter.upload_stream(key=key, stream=io.BytesIO(b"x" * 1024), content_type="image/tiff")

    fake.fail_next_upload = False
    fake.fail_connection = True
    with pytest.raises(StorageUnavailableError):
        adapter.exists(key)


def test_presigned_url_and_input_validation():
    adapter = S3StorageAdapter(bucket="krishimitra-rasters", client=FakeS3Client())
    key = "farms/f1/boundaries/b1/runs/r1/sentinel-2/raw_band/v1/signed.tif"

    url = adapter.generate_presigned_url(key, expires_in_seconds=120)
    assert "X-Amz-Expires=120" in url

    with pytest.raises(InvalidStorageInputError):
        adapter.generate_presigned_url(key, expires_in_seconds=99999)

    with pytest.raises(InvalidStorageInputError):
        adapter.exists("../etc/passwd")

    with pytest.raises(InvalidStorageInputError):
        adapter.upload_stream(key=key, stream=io.BytesIO(b"x"), content_type="text/html")


@pytest.mark.skipif(
    os.getenv("S3_INTEGRATION_TEST") != "true",
    reason="Set S3_INTEGRATION_TEST=true with local MinIO running to execute live S3 test",
)
def test_live_minio_upload_download_roundtrip():
    adapter = S3StorageAdapter()
    key = "farms/test/boundaries/b1/runs/r1/sentinel-2/raw_band/v1/live-test.tif"
    payload = b"LIVE_MINIO_GEOTIFF_TEST"
    res = adapter.upload_stream(key=key, stream=io.BytesIO(payload), content_type="image/tiff")
    assert adapter.exists(key) is True
    assert b"".join(adapter.download_stream(key)) == payload
    adapter.delete_object(key)
    assert res.size_bytes == len(payload)
