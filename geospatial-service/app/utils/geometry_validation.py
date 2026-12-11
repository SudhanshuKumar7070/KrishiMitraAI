import math
from typing import Any, Dict, List, Tuple
from shapely.geometry import Polygon
from shapely.validation import explain_validity
from app.core.config import settings
from app.core.exceptions import (
    InvalidGeoJsonError,
    InvalidGeometryError,
    UnsupportedGeometryError,
)


def parse_and_validate_polygon(raw_geometry: Dict[str, Any]) -> Tuple[Polygon, int, List[str]]:
    """
    Parses and strictly validates a GeoJSON Polygon in WGS84 [longitude, latitude] order.
    Never silently repairs invalid user geometry.
    Returns (shapely_polygon, vertex_count, warnings).
    """
    if not isinstance(raw_geometry, dict) or not raw_geometry:
        raise InvalidGeoJsonError("Geometry must be a non-empty GeoJSON object", code="EMPTY_GEOMETRY")

    geom_type = raw_geometry.get("type")
    if geom_type is None:
        raise InvalidGeoJsonError("GeoJSON geometry is missing required 'type' field")

    if geom_type in ("Feature", "FeatureCollection"):
        raise UnsupportedGeometryError(
            f"Unsupported GeoJSON wrapper '{geom_type}'. Send a raw GeoJSON 'Polygon' object inside 'geometry'."
        )

    if geom_type != "Polygon":
        raise UnsupportedGeometryError(
            f"Unsupported geometry type '{geom_type}'. Only 'Polygon' is supported."
        )

    coordinates = raw_geometry.get("coordinates")
    if not isinstance(coordinates, list) or len(coordinates) == 0:
        raise InvalidGeoJsonError(
            "Polygon 'coordinates' must be a non-empty array of linear rings",
            code="EMPTY_GEOMETRY",
        )

    vertex_count = 0
    for ring_idx, ring in enumerate(coordinates):
        if not isinstance(ring, list) or len(ring) < 4:
            raise InvalidGeometryError(
                f"Polygon ring {ring_idx} must contain at least 4 coordinate positions",
                code="INVALID_RING_LENGTH",
            )

        vertex_count += len(ring)
        if vertex_count > settings.max_vertices:
            raise InvalidGeometryError(
                f"Polygon exceeds maximum allowed vertex count ({settings.max_vertices})",
                code="TOO_MANY_VERTICES",
            )

        for pt_idx, point in enumerate(ring):
            if not isinstance(point, (list, tuple)) or len(point) < 2:
                raise InvalidGeoJsonError(
                    f"Coordinate at ring {ring_idx}, index {pt_idx} must be [longitude, latitude]"
                )

            lng, lat = point[0], point[1]
            if (
                isinstance(lng, bool)
                or isinstance(lat, bool)
                or not isinstance(lng, (int, float))
                or not isinstance(lat, (int, float))
                or not math.isfinite(lng)
                or not math.isfinite(lat)
            ):
                raise InvalidGeoJsonError(
                    f"Coordinate values must be finite numbers at ring {ring_idx}, index {pt_idx}"
                )

            if lng < -180.0 or lng > 180.0:
                raise InvalidGeometryError(
                    f"Longitude {lng} is out of valid WGS84 range [-180, 180]",
                    code="LONGITUDE_OUT_OF_RANGE",
                )

            if lat < -90.0 or lat > 90.0:
                raise InvalidGeometryError(
                    f"Latitude {lat} is out of valid WGS84 range [-90, 90]",
                    code="LATITUDE_OUT_OF_RANGE",
                )

        first = ring[0]
        last = ring[-1]
        if first[0] != last[0] or first[1] != last[1]:
            raise InvalidGeometryError(
                f"Polygon ring {ring_idx} is not closed (first and last coordinates must match)",
                code="UNCLOSED_RING",
            )

    try:
        exterior = [(float(pt[0]), float(pt[1])) for pt in coordinates[0]]
        holes = [
            [(float(pt[0]), float(pt[1])) for pt in hole]
            for hole in coordinates[1:]
        ]
        polygon = Polygon(shell=exterior, holes=holes)
    except Exception as exc:
        raise InvalidGeoJsonError(f"Failed to construct Polygon geometry: {exc}") from exc

    if polygon.is_empty:
        raise InvalidGeometryError("Polygon geometry is empty", code="EMPTY_GEOMETRY")

    if len(set(exterior)) < 3:
        raise InvalidGeometryError("Polygon area must be greater than zero", code="ZERO_AREA_POLYGON")

    if not polygon.is_valid:
        reason = explain_validity(polygon)
        raise InvalidGeometryError(
            f"Invalid polygon topology (e.g., self-intersection): {reason}",
            code="INVALID_TOPOLOGY",
        )

    if polygon.area == 0:
        raise InvalidGeometryError("Polygon area must be greater than zero", code="ZERO_AREA_POLYGON")

    warnings: List[str] = []
    if len(coordinates) > 1:
        warnings.append("Polygon contains interior rings (holes).")

    return polygon, vertex_count, warnings
