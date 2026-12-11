from pathlib import Path
from typing import Optional
from pydantic_settings import BaseSettings, SettingsConfigDict

SERVICE_ROOT = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    app_name: str = "krishimitra-geospatial-service"
    app_env: str = "development"
    host: str = "127.0.0.1"
    port: int = 8000
    log_level: str = "INFO"

    max_vertices: int = 5000
    min_area_sq_meters: float = 1.0
    max_area_sq_meters: float = 100_000_000.0  # 10,000 hectares

    # S3-compatible object storage
    s3_endpoint_url: Optional[str] = None
    s3_region: str = "us-east-1"
    s3_bucket: str = "krishimitra-rasters"
    s3_access_key_id: Optional[str] = None
    s3_secret_access_key: Optional[str] = None
    s3_force_path_style: bool = True
    s3_presigned_expiry_seconds: int = 300
    s3_max_presigned_expiry_seconds: int = 900

    # Secure fetch-and-upload controls
    allowed_provider_hosts: str = "sh.dataspace.copernicus.eu,stac.dataspace.copernicus.eu,api.agromonitoring.com"
    max_raster_download_bytes: int = 104_857_600  # 100 MiB

    model_config = SettingsConfigDict(
        env_file=str(SERVICE_ROOT / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )


settings = Settings()
