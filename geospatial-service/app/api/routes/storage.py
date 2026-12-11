import ipaddress
import re
import socket
import tempfile
from typing import Any, Dict, Optional
from urllib.parse import urlparse
import httpx
from fastapi import APIRouter, Query, Request
from pydantic import BaseModel, Field
from app.core.config import settings
from app.core.exceptions import GeospatialError, InvalidRequestError, TemporaryServiceError
from app.core.logging import logger
from app.schemas.responses import SuccessResponse
from app.storage.s3_adapter import S3StorageAdapter

router = APIRouter(prefix="/api/v1/storage/objects", tags=["storage"])

STRICT_ARTIFACT_KEY_RE = re.compile(
    r"^farms/[a-zA-Z0-9_-]+/boundaries/[a-zA-Z0-9_-]+/runs/[a-zA-Z0-9_-]+/[a-zA-Z0-9_-]+/[a-zA-Z0-9_-]+/v[0-9]+/[a-zA-Z0-9_-]+\.[a-z0-9]+$"
)


class FetchAndUploadRequest(BaseModel):
    objectKey: str = Field(..., min_length=10, max_length=512)
    url: str = Field(..., min_length=8, max_length=2048)
    method: str = Field(default="POST")
    headers: Dict[str, str] = Field(default_factory=dict)
    jsonBody: Optional[Dict[str, Any]] = None
    contentType: str = Field(default="image/tiff")
    metadata: Dict[str, str] = Field(default_factory=dict)
    timeoutSeconds: float = Field(default=60.0, gt=0, le=120.0)


def get_storage_adapter() -> S3StorageAdapter:
    return S3StorageAdapter()


def _validate_provider_url(raw_url: str) -> tuple[str, str, str, int]:
    """
    Validates provider URL against HTTPS, host allowlist, and resolved IP safety.
    Returns (raw_url, hostname, validated_ip, port) to prevent DNS-rebinding TOCTOU gaps.
    """
    parsed = urlparse(raw_url)
    if parsed.scheme.lower() != "https":
        raise InvalidRequestError("Provider URL must use HTTPS")

    hostname = (parsed.hostname or "").lower()
    if not hostname:
        raise InvalidRequestError("Provider URL is missing a valid hostname")

    allowed_hosts = {
        h.strip().lower()
        for h in settings.allowed_provider_hosts.split(",")
        if h.strip()
    }
    if hostname not in allowed_hosts:
        raise InvalidRequestError(f"Provider host '{hostname}' is not in the trusted allowlist")

    port = parsed.port or 443
    try:
        addr_info = socket.getaddrinfo(hostname, port, type=socket.SOCK_STREAM)
    except socket.gaierror as exc:
        raise TemporaryServiceError(f"Unable to resolve provider host '{hostname}'") from exc

    validated_ip = None
    for _, _, _, _, sockaddr in addr_info:
        ip_str = sockaddr[0]
        ip_obj = ipaddress.ip_address(ip_str)
        if (
            ip_obj.is_private
            or ip_obj.is_loopback
            or ip_obj.is_link_local
            or ip_obj.is_multicast
            or ip_obj.is_reserved
            or ip_obj.is_unspecified
        ):
            raise InvalidRequestError("Provider destination resolves to a disallowed network address")
        if validated_ip is None:
            validated_ip = ip_str

    if not validated_ip:
        raise TemporaryServiceError(f"No valid IP addresses resolved for '{hostname}'")

    return raw_url, hostname, validated_ip, port


@router.get("/exists", response_model=SuccessResponse[dict])
async def check_object_exists(
    request: Request,
    key: str = Query(..., min_length=3, max_length=512),
) -> SuccessResponse[dict]:
    adapter = get_storage_adapter()
    exists = adapter.exists(key)
    return SuccessResponse(
        data={"objectKey": key, "exists": exists},
        requestId=request.state.request_id,
    )


@router.get("/metadata", response_model=SuccessResponse[dict])
async def get_object_metadata(
    request: Request,
    key: str = Query(..., min_length=3, max_length=512),
) -> SuccessResponse[dict]:
    adapter = get_storage_adapter()
    meta = adapter.get_metadata(key)
    return SuccessResponse(
        data={
            "objectKey": meta.object_key,
            "contentType": meta.content_type,
            "sizeBytes": meta.size_bytes,
            "etag": meta.etag,
            "lastModified": meta.last_modified.isoformat() if meta.last_modified else None,
            "metadata": meta.metadata,
        },
        requestId=request.state.request_id,
    )


@router.post("/fetch-and-upload", response_model=SuccessResponse[dict])
async def fetch_and_upload_object(
    payload: FetchAndUploadRequest,
    request: Request,
) -> SuccessResponse[dict]:
    """
    Securely fetches a raster binary from a trusted provider URL and streams it
    to S3-compatible object storage without proxying binaries through Node.js.
    """
    if not STRICT_ARTIFACT_KEY_RE.match(payload.objectKey):
        raise InvalidRequestError(
            "objectKey does not match the required server-generated farm artifact path"
        )

    safe_url, hostname, validated_ip, port = _validate_provider_url(payload.url)
    parsed = urlparse(safe_url)
    ip_host = f"[{validated_ip}]" if ":" in validated_ip else validated_ip
    pinned_path = parsed.path or "/"
    if parsed.query:
        pinned_path = f"{pinned_path}?{parsed.query}"
    pinned_url = f"https://{ip_host}:{port}{pinned_path}"

    request_headers = {**payload.headers, "Host": hostname}
    adapter = get_storage_adapter()
    max_bytes = settings.max_raster_download_bytes

    try:
        async with httpx.AsyncClient(
            timeout=payload.timeoutSeconds,
            follow_redirects=False,
        ) as http:
            async with http.stream(
                method=payload.method.upper(),
                url=pinned_url,
                headers=request_headers,
                json=payload.jsonBody,
                extensions={"sni_hostname": hostname},
            ) as resp:
                if 300 <= resp.status_code < 400:
                    location = resp.headers.get("location", "")
                    _validate_provider_url(location)
                    raise TemporaryServiceError(
                        "Unexpected redirect from external provider; automatic redirects are disabled"
                    )

                if resp.status_code == 401:
                    raise GeospatialError(
                        401,
                        "PROVIDER_AUTH_FAILED",
                        "External provider rejected authentication credentials (HTTP 401)",
                    )
                if resp.status_code == 403:
                    raise GeospatialError(
                        403,
                        "PROVIDER_ENTITLEMENT_DENIED",
                        "External provider denied access or dataset entitlement (HTTP 403)",
                    )
                if resp.status_code == 429:
                    raise TemporaryServiceError("External provider rate limit reached during raster fetch")
                if resp.status_code >= 400:
                    raise TemporaryServiceError(
                        f"External provider returned HTTP {resp.status_code} during raster fetch"
                    )

                content_len = resp.headers.get("content-length")
                if content_len and int(content_len) > max_bytes:
                    raise InvalidRequestError(
                        f"Provider raster exceeds maximum allowed size ({max_bytes} bytes)"
                    )

                with tempfile.SpooledTemporaryFile(max_size=4 * 1024 * 1024) as tmp_file:
                    total_bytes = 0
                    async for chunk in resp.aiter_bytes(chunk_size=65536):
                        total_bytes += len(chunk)
                        if total_bytes > max_bytes:
                            raise InvalidRequestError(
                                f"Provider raster stream exceeded maximum allowed size ({max_bytes} bytes)"
                            )
                        tmp_file.write(chunk)

                    tmp_file.seek(0)
                    result = adapter.upload_stream(
                        key=payload.objectKey,
                        stream=tmp_file,
                        content_type=payload.contentType,
                        metadata=payload.metadata,
                    )
    except httpx.TimeoutException as exc:
        raise TemporaryServiceError("Timed out fetching raster from external provider") from exc
    except httpx.HTTPError as exc:
        raise TemporaryServiceError("Failed to connect to external provider for raster download") from exc

    logger.info(
        "Fetched and uploaded provider raster",
        extra={
            "requestId": request.state.request_id,
            "extra_fields": {
                "objectKey": result.object_key,
                "sizeBytes": result.size_bytes,
            },
        },
    )

    return SuccessResponse(
        data={
            "objectKey": result.object_key,
            "contentType": result.content_type,
            "sizeBytes": result.size_bytes,
            "checksumSha256": result.checksum_sha256,
            "etag": result.etag,
        },
        requestId=request.state.request_id,
    )
