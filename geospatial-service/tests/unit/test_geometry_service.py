import pytest
from shapely.geometry import Polygon
from app.core.exceptions import (
    InvalidGeoJsonError,
    InvalidGeometryError,
    UnsupportedGeometryError,
)
from app.services.geometry_service import validate_and_analyze_polygon
from app.utils.crs import determine_local_utm_crs, project_polygon_to_crs

# Mathematically justified fixture:
# 0.01 deg x 0.01 deg square at the equator (lat 0.00..0.01, lng 0.00..0.01).
# At equator on WGS84: 1 deg lat ≈ 110,574 m, 1 deg lng ≈ 111,319 m.
# 0.01 deg ≈ 1,105.74 m x 1,113.19 m => area ≈ 1,230,900 m², perimeter ≈ 4,437.9 m.
EQUATOR_SQUARE = {
    "type": "Polygon",
    "coordinates": [
        [
            [0.0, 0.0],
            [0.01, 0.0],
            [0.01, 0.01],
            [0.0, 0.01],
            [0.0, 0.0],
        ]
    ],
}

# Polygon crossing UTM zone 42N/43N boundary at 72.0 deg East
UTM_BOUNDARY_POLYGON = {
    "type": "Polygon",
    "coordinates": [
        [
            [71.99, 23.0],
            [72.01, 23.0],
            [72.01, 23.01],
            [71.99, 23.01],
            [71.99, 23.0],
        ]
    ],
}


def test_valid_polygon_geodesic_area_perimeter_and_bbox():
    result = validate_and_analyze_polygon(EQUATOR_SQUARE, request_id="req-unit-1")

    assert result.valid is True
    assert result.geometryType == "Polygon"
    assert result.measurementUnits.area == "square_meters"
    assert result.measurementUnits.perimeter == "meters"
    assert 1_225_000 <= result.areaSqMeters <= 1_235_000
    assert 4_420 <= result.perimeterMeters <= 4_455
    assert result.boundingBox == [0.0, 0.0, 0.01, 0.01]
    assert result.coordinateReferenceSystem.inputCrs == "EPSG:4326"
    assert result.requestId == "req-unit-1"


def test_unclosed_ring_rejected():
    unclosed = {
        "type": "Polygon",
        "coordinates": [[[0.0, 0.0], [0.01, 0.0], [0.01, 0.01], [0.0, 0.01]]],
    }
    with pytest.raises(InvalidGeometryError) as exc:
        validate_and_analyze_polygon(unclosed, request_id="req-unit-2")
    assert exc.value.code == "UNCLOSED_RING"


def test_self_intersecting_polygon_rejected():
    bowtie = {
        "type": "Polygon",
        "coordinates": [
            [[0.0, 0.0], [0.01, 0.01], [0.01, 0.0], [0.0, 0.01], [0.0, 0.0]]
        ],
    }
    with pytest.raises(InvalidGeometryError) as exc:
        validate_and_analyze_polygon(bowtie, request_id="req-unit-3")
    assert exc.value.code == "INVALID_TOPOLOGY"


def test_empty_geometry_rejected():
    with pytest.raises(InvalidGeoJsonError) as exc:
        validate_and_analyze_polygon({}, request_id="req-unit-4")
    assert exc.value.code == "EMPTY_GEOMETRY"


def test_invalid_coordinate_ranges_rejected():
    bad_lng = {
        "type": "Polygon",
        "coordinates": [
            [[185.0, 10.0], [186.0, 10.0], [186.0, 11.0], [185.0, 10.0]]
        ],
    }
    with pytest.raises(InvalidGeometryError) as exc:
        validate_and_analyze_polygon(bad_lng, request_id="req-unit-5")
    assert exc.value.code == "LONGITUDE_OUT_OF_RANGE"

    bad_lat = {
        "type": "Polygon",
        "coordinates": [
            [[72.0, 95.0], [72.1, 95.0], [72.1, 96.0], [72.0, 95.0]]
        ],
    }
    with pytest.raises(InvalidGeometryError) as exc2:
        validate_and_analyze_polygon(bad_lat, request_id="req-unit-6")
    assert exc2.value.code == "LATITUDE_OUT_OF_RANGE"


@pytest.mark.parametrize(
    "unsupported",
    [
        {"type": "Point", "coordinates": [72.5, 23.0]},
        {"type": "Feature", "geometry": EQUATOR_SQUARE, "properties": {}},
        {"type": "FeatureCollection", "features": []},
    ],
)
def test_unsupported_geometry_types_rejected(unsupported):
    with pytest.raises(UnsupportedGeometryError) as exc:
        validate_and_analyze_polygon(unsupported, request_id="req-unit-7")
    assert exc.value.code == "UNSUPPORTED_GEOMETRY_TYPE"


def test_zero_area_polygon_rejected():
    zero_area = {
        "type": "Polygon",
        "coordinates": [
            [[72.5, 23.0], [72.5, 23.0], [72.5, 23.0], [72.5, 23.0]]
        ],
    }
    with pytest.raises(InvalidGeometryError) as exc:
        validate_and_analyze_polygon(zero_area, request_id="req-unit-8")
    assert exc.value.code == "ZERO_AREA_POLYGON"


def test_crs_projection_and_utm_zone_boundary_detection():
    result = validate_and_analyze_polygon(UTM_BOUNDARY_POLYGON, request_id="req-unit-9")
    assert result.coordinateReferenceSystem.crossesUtmZoneBoundary is True
    assert any("UTM zone boundary" in w for w in result.validationWarnings)

    epsg, zone = determine_local_utm_crs(72.57, 23.02)
    assert epsg == "EPSG:32643"
    assert zone == "43N"

    wgs_poly = Polygon([(72.571, 23.022), (72.572, 23.022), (72.572, 23.023), (72.571, 23.023)])
    utm_poly = project_polygon_to_crs(wgs_poly, epsg)
    # Projected coordinates in UTM Zone 43N are in meters (~250,000 E, ~2,547,000 N)
    assert utm_poly.area > 10_000
