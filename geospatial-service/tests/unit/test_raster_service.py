import numpy as np
import pytest
import rasterio
from rasterio.io import MemoryFile
from rasterio.transform import from_bounds
from app.core.exceptions import InvalidGeometryError
from app.services.raster_service import (
    analyze_dem_raster_dataset,
    analyze_sentinel2_raster_dataset,
)

FARM_POLYGON = {
    "type": "Polygon",
    "coordinates": [
        [
            [72.571, 23.022],
            [72.573, 23.022],
            [72.573, 23.024],
            [72.571, 23.024],
            [72.571, 23.022],
        ]
    ],
}


def _create_sentinel2_memfile(b02=0.1, b04=0.2, b05=0.25, b08=0.6, b11=0.3, mask_val=1.0):
    transform = from_bounds(72.570, 23.021, 72.574, 23.025, 20, 20)
    memfile = MemoryFile()
    with memfile.open(
        driver="GTiff",
        height=20,
        width=20,
        count=6,
        dtype="float32",
        crs="EPSG:4326",
        transform=transform,
        nodata=-9999.0,
    ) as ds:
        ds.write(np.full((20, 20), b02, dtype=np.float32), 1)
        ds.write(np.full((20, 20), b04, dtype=np.float32), 2)
        ds.write(np.full((20, 20), b05, dtype=np.float32), 3)
        ds.write(np.full((20, 20), b08, dtype=np.float32), 4)
        ds.write(np.full((20, 20), b11, dtype=np.float32), 5)
        mask_arr = np.full((20, 20), mask_val, dtype=np.float32)
        ds.write(mask_arr, 6)
    return memfile


def test_sentinel2_indices_formulas_and_zonal_stats():
    # B02=0.1, B04=0.2, B08=0.6, B11=0.3
    # NDVI = (0.6 - 0.2) / (0.6 + 0.2) = 0.5
    # SAVI = ((0.6 - 0.2) / (0.6 + 0.2 + 0.5)) * 1.5 = 0.4 / 1.3 * 1.5 = 0.4615
    # NDMI = (0.6 - 0.3) / (0.6 + 0.3) = 0.3333
    # BSI  = ((0.3 + 0.2) - (0.6 + 0.1)) / ((0.3 + 0.2) + (0.6 + 0.1)) = -0.2 / 1.2 = -0.1667
    with _create_sentinel2_memfile() as mem, mem.open() as ds:
        result = analyze_sentinel2_raster_dataset(ds, FARM_POLYGON)

    indices = result["indices"]
    assert indices["ndvi"]["status"] == "ok"
    assert indices["ndvi"]["mean"] == pytest.approx(0.5, abs=1e-3)
    assert indices["savi"]["mean"] == pytest.approx(0.4615, abs=1e-3)
    assert indices["ndmi"]["mean"] == pytest.approx(0.3333, abs=1e-3)
    assert indices["bsi"]["mean"] == pytest.approx(-0.1667, abs=1e-3)
    assert 0.8 <= result["validPixelRatio"] <= 1.0


def test_sentinel2_nodata_and_insufficient_coverage():
    with _create_sentinel2_memfile(mask_val=0.0) as mem, mem.open() as ds:
        result = analyze_sentinel2_raster_dataset(ds, FARM_POLYGON, min_valid_ratio=0.2)

    assert result["indices"]["ndvi"]["status"] == "insufficient_coverage"
    assert result["indices"]["ndvi"]["mean"] is None
    assert result["indices"]["ndvi"]["validPixelCount"] == 0


def test_sentinel2_missing_required_band_raises_error():
    transform = from_bounds(72.570, 23.021, 72.574, 23.025, 10, 10)
    with MemoryFile() as mem:
        with mem.open(
            driver="GTiff", height=10, width=10, count=2, dtype="float32", crs="EPSG:4326", transform=transform
        ) as ds:
            ds.write(np.ones((10, 10), dtype=np.float32), 1)
            ds.write(np.ones((10, 10), dtype=np.float32), 2)
        with mem.open() as ds:
            with pytest.raises(InvalidGeometryError) as exc:
                analyze_sentinel2_raster_dataset(ds, FARM_POLYGON)
            assert exc.value.code == "MISSING_RASTER_BAND"


def test_dem_terrain_elevation_slope_and_aspect():
    transform = from_bounds(72.570, 23.021, 72.574, 23.025, 20, 20)
    # Create sloped terrain increasing eastward (100m -> 119m)
    dem_grid = np.tile(np.linspace(100.0, 119.0, 20, dtype=np.float32), (20, 1))
    with MemoryFile() as mem:
        with mem.open(
            driver="GTiff", height=20, width=20, count=1, dtype="float32", crs="EPSG:4326", transform=transform
        ) as ds:
            ds.write(dem_grid, 1)
        with mem.open() as ds:
            dem_res = analyze_dem_raster_dataset(ds, FARM_POLYGON)

    assert dem_res["elevationMeters"]["status"] == "ok"
    assert 100.0 <= dem_res["elevationMeters"]["mean"] <= 120.0
    assert dem_res["slopeDegrees"]["status"] == "ok"
    assert dem_res["slopeDegrees"]["mean"] > 0.0
    assert dem_res["meanAspectDegrees"] is not None
