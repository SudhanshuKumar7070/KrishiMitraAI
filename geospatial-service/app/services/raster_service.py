import math
import os
import tempfile
from typing import Any, Dict, Optional
import numpy as np
import rasterio
from rasterio.features import geometry_mask
from rasterio.mask import mask as rasterio_mask
from shapely.geometry import mapping
from app.core.exceptions import InvalidGeometryError
from app.storage.s3_adapter import S3StorageAdapter
from app.utils.crs import determine_local_utm_crs, project_polygon_to_crs
from app.utils.geometry_validation import parse_and_validate_polygon

DEFAULT_MIN_VALID_PIXEL_RATIO = 0.10


def _compute_zonal_stats(
    values: np.ndarray,
    valid_mask: np.ndarray,
    total_pixels: int,
    min_valid_ratio: float,
) -> Dict[str, Any]:
    valid_count = int(np.count_nonzero(valid_mask))
    valid_ratio = round(valid_count / total_pixels, 4) if total_pixels > 0 else 0.0

    if valid_count == 0 or valid_ratio < min_valid_ratio:
        return {
            "status": "insufficient_coverage",
            "mean": None,
            "min": None,
            "max": None,
            "stdDev": None,
            "validPixelCount": valid_count,
            "totalPixelCount": int(total_pixels),
            "validPixelRatio": valid_ratio,
        }

    clean = values[valid_mask].astype(np.float64)
    return {
        "status": "ok",
        "mean": round(float(np.mean(clean)), 4),
        "min": round(float(np.min(clean)), 4),
        "max": round(float(np.max(clean)), 4),
        "stdDev": round(float(np.std(clean)), 4),
        "validPixelCount": valid_count,
        "totalPixelCount": int(total_pixels),
        "validPixelRatio": valid_ratio,
    }


def _safe_normalized_diff(numerator: np.ndarray, denominator: np.ndarray, base_valid: np.ndarray):
    valid = base_valid & np.isfinite(numerator) & np.isfinite(denominator) & (np.abs(denominator) > 1e-6)
    out = np.full(numerator.shape, np.nan, dtype=np.float64)
    out[valid] = numerator[valid] / denominator[valid]
    return out, valid


def analyze_sentinel2_raster_dataset(
    dataset: rasterio.DatasetReader,
    geometry: Dict[str, Any],
    band_map: Optional[Dict[str, int]] = None,
    min_valid_ratio: float = DEFAULT_MIN_VALID_PIXEL_RATIO,
) -> Dict[str, Any]:
    """
    Clips a Sentinel-2 GeoTIFF to the confirmed farm polygon and computes zonal statistics
    for NDVI, SAVI, BSI (when B02 is present), and NDMI with NoData/mask handling.
    """
    polygon, _, _ = parse_and_validate_polygon(geometry)

    if dataset.crs is None:
        raise InvalidGeometryError("Sentinel-2 raster is missing CRS metadata", code="MISSING_RASTER_CRS")

    if dataset.crs.to_epsg() != 4326:
        projected_poly = project_polygon_to_crs(polygon, dataset.crs.to_string())
        mask_geom = [mapping(projected_poly)]
    else:
        mask_geom = [mapping(polygon)]

    clipped, _ = rasterio_mask(dataset, mask_geom, crop=True, filled=False)
    total_pixels = int(clipped.shape[1] * clipped.shape[2])

    # Default band layout matches SENTINEL2_EVALSCRIPT: [B04, B05, B08, B11, dataMask]
    resolved_map = band_map or (
        {"B02": 1, "B04": 2, "B05": 3, "B08": 4, "B11": 5, "dataMask": 6}
        if dataset.count >= 6
        else {"B04": 1, "B05": 2, "B08": 3, "B11": 4, "dataMask": 5}
    )

    required_bands = ("B04", "B08", "B11")
    for req in required_bands:
        idx = resolved_map.get(req)
        if not idx or idx < 1 or idx > dataset.count:
            raise InvalidGeometryError(
                f"Sentinel-2 raster is missing required band {req}",
                code="MISSING_RASTER_BAND",
            )

    def _band_arr(name: str) -> tuple[np.ndarray, np.ndarray]:
        idx = resolved_map[name] - 1
        band_masked = clipped[idx]
        arr = np.ma.filled(band_masked.astype(np.float64), np.nan)
        valid = (~np.ma.getmaskarray(band_masked)) & np.isfinite(arr)
        if dataset.nodata is not None:
            valid = valid & (arr != float(dataset.nodata))
        return arr, valid

    b04, v_b04 = _band_arr("B04")
    b08, v_b08 = _band_arr("B08")
    b11, v_b11 = _band_arr("B11")

    base_valid = v_b04 & v_b08 & v_b11
    dm_idx = resolved_map.get("dataMask")
    if dm_idx and 1 <= dm_idx <= dataset.count:
        dm_arr, dm_valid = _band_arr("dataMask")
        base_valid = base_valid & dm_valid & (dm_arr > 0)

    # NDVI = (B08 - B04) / (B08 + B04)
    ndvi_arr, ndvi_valid = _safe_normalized_diff(b08 - b04, b08 + b04, base_valid)
    ndvi_stats = _compute_zonal_stats(ndvi_arr, ndvi_valid, total_pixels, min_valid_ratio)

    # SAVI = ((B08 - B04) / (B08 + B04 + 0.5)) * 1.5
    savi_arr, savi_valid = _safe_normalized_diff((b08 - b04) * 1.5, b08 + b04 + 0.5, base_valid)
    savi_stats = _compute_zonal_stats(savi_arr, savi_valid, total_pixels, min_valid_ratio)

    # NDMI = (B08 - B11) / (B08 + B11)
    ndmi_arr, ndmi_valid = _safe_normalized_diff(b08 - b11, b08 + b11, base_valid)
    ndmi_stats = _compute_zonal_stats(ndmi_arr, ndmi_valid, total_pixels, min_valid_ratio)

    # BSI = ((B11 + B04) - (B08 + B02)) / ((B11 + B04) + (B08 + B02))
    b02_idx = resolved_map.get("B02")
    if b02_idx and 1 <= b02_idx <= dataset.count:
        b02, v_b02 = _band_arr("B02")
        bsi_base = base_valid & v_b02
        bsi_arr, bsi_valid = _safe_normalized_diff(
            (b11 + b04) - (b08 + b02),
            (b11 + b04) + (b08 + b02),
            bsi_base,
        )
        bsi_stats = _compute_zonal_stats(bsi_arr, bsi_valid, total_pixels, min_valid_ratio)
    else:
        bsi_stats = {
            "status": "unavailable",
            "reason": "Missing B02 (Blue) band required for standard Bare Soil Index",
            "mean": None,
            "min": None,
            "max": None,
            "stdDev": None,
            "validPixelCount": 0,
            "totalPixelCount": total_pixels,
            "validPixelRatio": 0.0,
        }

    return {
        "indices": {
            "ndvi": ndvi_stats,
            "savi": savi_stats,
            "bsi": bsi_stats,
            "ndmi": ndmi_stats,
        },
        "totalPixelCount": total_pixels,
        "validPixelRatio": ndvi_stats["validPixelRatio"],
        "diagnostics": {
            "rasterDimensions": {"width": int(dataset.width), "height": int(dataset.height)},
            "bandCount": int(dataset.count),
            "totalPixels": total_pixels,
            "validPixelsAfterMasking": ndvi_stats["validPixelCount"],
            "validCoveragePercentage": round(ndvi_stats["validPixelRatio"] * 100.0, 2),
            "status": ndvi_stats["status"],
        },
    }


def analyze_dem_raster_dataset(
    dataset: rasterio.DatasetReader,
    geometry: Dict[str, Any],
    min_valid_ratio: float = DEFAULT_MIN_VALID_PIXEL_RATIO,
) -> Dict[str, Any]:
    """
    Clips a Copernicus DEM GeoTIFF to the confirmed farm polygon and computes
    elevation (m), slope (degrees), and circular mean aspect (degrees).
    """
    polygon, _, _ = parse_and_validate_polygon(geometry)

    if dataset.crs is None:
        raise InvalidGeometryError("DEM raster is missing CRS metadata", code="MISSING_RASTER_CRS")

    if dataset.crs.to_epsg() != 4326:
        target_poly = project_polygon_to_crs(polygon, dataset.crs.to_string())
    else:
        target_poly = polygon

    mask_geom = [mapping(target_poly)]
    clipped, _ = rasterio_mask(dataset, mask_geom, crop=True, filled=False)
    band = clipped[0]
    elev = np.ma.filled(band.astype(np.float64), np.nan)
    valid = (~np.ma.getmaskarray(band)) & np.isfinite(elev)
    if dataset.nodata is not None:
        valid = valid & (elev != float(dataset.nodata))

    total_pixels = int(elev.shape[0] * elev.shape[1])
    elev_stats = _compute_zonal_stats(elev, valid, total_pixels, min_valid_ratio)

    # Convert pixel spacing to meters when DEM is in EPSG:4326
    res_x, res_y = dataset.res
    if dataset.crs.to_epsg() == 4326:
        centroid = polygon.centroid
        lat_rad = math.radians(centroid.y)
        dx_m = abs(res_x) * 111_320.0 * max(math.cos(lat_rad), 0.1)
        dy_m = abs(res_y) * 110_574.0
    else:
        dx_m = abs(res_x)
        dy_m = abs(res_y)

    # Read a buffered DEM window so boundary pixels have valid neighbors for np.gradient,
    # then mask the resulting slope back to the exact farm polygon (excluding buffer pixels).
    buffer_dist = max(abs(res_x), abs(res_y)) * 1.5
    buffered_poly = target_poly.buffer(buffer_dist)
    buf_clipped, buf_transform = rasterio_mask(dataset, [mapping(buffered_poly)], crop=True, filled=False)
    buf_band = buf_clipped[0]
    buf_elev = np.ma.filled(buf_band.astype(np.float64), np.nan)
    buf_valid = (~np.ma.getmaskarray(buf_band)) & np.isfinite(buf_elev)
    if dataset.nodata is not None:
        buf_valid = buf_valid & (buf_elev != float(dataset.nodata))

    if buf_elev.shape[0] >= 2 and buf_elev.shape[1] >= 2 and elev_stats["status"] == "ok":
        dz_dy, dz_dx = np.gradient(np.where(buf_valid, buf_elev, np.nan), dy_m, dx_m)
        slope_deg = np.degrees(np.arctan(np.hypot(dz_dx, dz_dy)))
        in_farm_mask = geometry_mask(
            [mapping(target_poly)],
            out_shape=buf_elev.shape,
            transform=buf_transform,
            invert=True,
        )
        slope_valid = in_farm_mask & buf_valid & np.isfinite(slope_deg)
        in_farm_total = int(np.count_nonzero(in_farm_mask)) or total_pixels
        slope_stats = _compute_zonal_stats(slope_deg, slope_valid, in_farm_total, min_valid_ratio)

        aspect_rad = np.arctan2(-dz_dx, dz_dy)
        aspect_valid = slope_valid & np.isfinite(aspect_rad) & (np.hypot(dz_dx, dz_dy) > 1e-6)
        if np.count_nonzero(aspect_valid) > 0:
            sin_mean = float(np.mean(np.sin(aspect_rad[aspect_valid])))
            cos_mean = float(np.mean(np.cos(aspect_rad[aspect_valid])))
            mean_aspect = round((math.degrees(math.atan2(sin_mean, cos_mean)) + 360.0) % 360.0, 2)
        else:
            mean_aspect = None
    else:
        slope_stats = {
            "status": "insufficient_coverage",
            "mean": None,
            "min": None,
            "max": None,
            "stdDev": None,
            "validPixelCount": 0,
            "totalPixelCount": total_pixels,
            "validPixelRatio": 0.0,
        }
        mean_aspect = None

    return {
        "elevationMeters": elev_stats,
        "slopeDegrees": slope_stats,
        "meanAspectDegrees": mean_aspect,
        "recommendedProjectedCrs": determine_local_utm_crs(polygon.centroid.x, polygon.centroid.y)[0],
        "diagnostics": {
            "rasterDimensions": {"width": int(dataset.width), "height": int(dataset.height)},
            "bandCount": int(dataset.count),
            "totalPixels": total_pixels,
            "validElevationPixels": elev_stats["validPixelCount"],
            "validSlopePixels": slope_stats["validPixelCount"],
            "elevationStatus": elev_stats["status"],
            "slopeStatus": slope_stats["status"],
        },
    }


def _analyze_streamed_raster(adapter: S3StorageAdapter, object_key: str, analyze_fn):
    tmp_path = None
    try:
        with tempfile.NamedTemporaryFile(suffix=".tif", delete=False) as tmp:
            tmp_path = tmp.name
            for chunk in adapter.download_stream(object_key):
                tmp.write(chunk)
            tmp.flush()
        with rasterio.open(tmp_path) as ds:
            return analyze_fn(ds)
    finally:
        if tmp_path and os.path.exists(tmp_path):
            try:
                os.unlink(tmp_path)
            except OSError:
                pass


def analyze_stored_rasters(
    geometry: Dict[str, Any],
    sentinel2_object_key: Optional[str] = None,
    dem_object_key: Optional[str] = None,
    band_map: Optional[Dict[str, int]] = None,
    min_valid_ratio: float = DEFAULT_MIN_VALID_PIXEL_RATIO,
    storage_adapter: Optional[S3StorageAdapter] = None,
) -> Dict[str, Any]:
    adapter = storage_adapter or S3StorageAdapter()
    result: Dict[str, Any] = {
        "sentinel2": None,
        "dem": None,
    }

    if sentinel2_object_key:
        result["sentinel2"] = _analyze_streamed_raster(
            adapter,
            sentinel2_object_key,
            lambda ds: analyze_sentinel2_raster_dataset(
                ds, geometry, band_map=band_map, min_valid_ratio=min_valid_ratio
            ),
        )

    if dem_object_key:
        result["dem"] = _analyze_streamed_raster(
            adapter,
            dem_object_key,
            lambda ds: analyze_dem_raster_dataset(
                ds, geometry, min_valid_ratio=min_valid_ratio
            ),
        )

    return result
