from fastapi.testclient import TestClient
from app.main import app

client = TestClient(app)

VALID_POLYGON = {
    "type": "Polygon",
    "coordinates": [
        [
            [72.571, 23.022],
            [72.572, 23.022],
            [72.572, 23.023],
            [72.571, 23.023],
            [72.571, 23.022],
        ]
    ],
}


def test_health_endpoints():
    live = client.get("/health/live", headers={"X-Request-Id": "req-live-1"})
    assert live.status_code == 200
    assert live.json()["success"] is True
    assert live.json()["data"]["status"] == "live"
    assert live.json()["requestId"] == "req-live-1"
    assert live.headers["X-Request-Id"] == "req-live-1"

    ready = client.get("/health/ready", headers={"X-Request-Id": "req-ready-1"})
    assert ready.status_code == 200
    assert ready.json()["success"] is True
    assert ready.json()["data"]["status"] == "ready"
    assert ready.json()["requestId"] == "req-ready-1"


def test_validate_and_analyze_endpoints_with_request_id_propagation():
    for endpoint in ("/api/v1/geometry/validate", "/api/v1/geometry/analyze"):
        res = client.post(
            endpoint,
            json={"geometry": VALID_POLYGON},
            headers={"X-Request-Id": "req-trace-42"},
        )
        assert res.status_code == 200
        body = res.json()
        assert body["success"] is True
        assert body["requestId"] == "req-trace-42"
        assert body["data"]["valid"] is True
        assert body["data"]["geometryType"] == "Polygon"
        assert body["data"]["areaSqMeters"] > 10_000
        assert body["data"]["perimeterMeters"] > 400
        assert len(body["data"]["boundingBox"]) == 4


def test_standard_error_response_for_invalid_geometry():
    res = client.post(
        "/api/v1/geometry/validate",
        json={"geometry": {"type": "Point", "coordinates": [72.5, 23.0]}},
        headers={"X-Request-Id": "req-err-99"},
    )
    assert res.status_code == 422
    body = res.json()
    assert body["success"] is False
    assert body["requestId"] == "req-err-99"
    assert body["error"]["code"] == "UNSUPPORTED_GEOMETRY_TYPE"
    assert "stack" not in str(body).lower()


def test_storage_object_endpoints_validate_keys_and_return_metadata(monkeypatch):
    from app.api.routes import storage as storage_route
    from app.storage.base import StoredObjectMetadata
    from datetime import datetime, timezone

    class StubAdapter:
        def exists(self, key: str) -> bool:
            return key.endswith("present.tif")

        def get_metadata(self, key: str) -> StoredObjectMetadata:
            return StoredObjectMetadata(
                object_key=key,
                content_type="image/tiff",
                size_bytes=2048,
                etag="abc123",
                last_modified=datetime(2026, 12, 11, tzinfo=timezone.utc),
                metadata={"farmid": "f1"},
            )

    monkeypatch.setattr(storage_route, "get_storage_adapter", lambda: StubAdapter())

    ex = client.get(
        "/api/v1/storage/objects/exists",
        params={"key": "farms/f1/boundaries/b1/runs/r1/sentinel-2/raw_band/v1/present.tif"},
        headers={"X-Request-Id": "req-stor-1"},
    )
    assert ex.status_code == 200
    assert ex.json()["data"]["exists"] is True

    meta = client.get(
        "/api/v1/storage/objects/metadata",
        params={"key": "farms/f1/boundaries/b1/runs/r1/sentinel-2/raw_band/v1/present.tif"},
        headers={"X-Request-Id": "req-stor-2"},
    )
    assert meta.status_code == 200
    assert meta.json()["data"]["sizeBytes"] == 2048


def test_fetch_and_upload_security_rejects_untrusted_hosts_private_ips_and_bad_keys(monkeypatch):
    valid_key = "farms/f1/boundaries/b1/runs/r1/sentinel-2/raw_band/v1/123e4567.tif"

    # Untrusted host rejected
    r_host = client.post(
        "/api/v1/storage/objects/fetch-and-upload",
        json={"objectKey": valid_key, "url": "https://evil.example.com/raster.tif"},
    )
    assert r_host.status_code == 400
    assert r_host.json()["error"]["code"] == "INVALID_REQUEST"

    # Non-HTTPS rejected
    r_http = client.post(
        "/api/v1/storage/objects/fetch-and-upload",
        json={"objectKey": valid_key, "url": "http://sh.dataspace.copernicus.eu/process/v1"},
    )
    assert r_http.status_code == 400

    # Arbitrary object key rejected
    r_key = client.post(
        "/api/v1/storage/objects/fetch-and-upload",
        json={"objectKey": "arbitrary/path/user.tif", "url": "https://sh.dataspace.copernicus.eu/process/v1"},
    )
    assert r_key.status_code == 400

    # Private IP resolution rejected
    import socket
    monkeypatch.setattr(
        socket,
        "getaddrinfo",
        lambda *args, **kwargs: [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("127.0.0.1", 443))],
    )
    r_priv = client.post(
        "/api/v1/storage/objects/fetch-and-upload",
        json={"objectKey": valid_key, "url": "https://sh.dataspace.copernicus.eu/process/v1"},
    )
    assert r_priv.status_code == 400
    assert "disallowed network address" in r_priv.json()["error"]["message"]
