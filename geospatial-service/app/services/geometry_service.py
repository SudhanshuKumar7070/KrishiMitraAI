from typing import Any, Dict
from app.core.config import settings
from app.core.exceptions import InvalidGeometryError
from app.schemas.geometry import CrsMetadata, GeometryAnalysisData, MeasurementUnits
from app.utils.crs import (
    calculate_geodesic_measurements,
    determine_local_utm_crs,
    polygon_crosses_utm_zone,
)
from app.utils.geometry_validation import parse_and_validate_polygon


def validate_and_analyze_polygon(raw_geometry: Dict[str, Any], request_id: str) -> GeometryAnalysisData:
    """
    Validates a GeoJSON Polygon and returns deterministic geodesic measurements,
    bounding box, and CRS metadata.
    """
    polygon, vertex_count, warnings = parse_and_validate_polygon(raw_geometry)

    area_sq_meters, perimeter_meters = calculate_geodesic_measurements(polygon)

    if area_sq_meters < settings.min_area_sq_meters:
        raise InvalidGeometryError(
            f"Polygon area ({area_sq_meters} sq m) must be at least {settings.min_area_sq_meters} sq m",
            code="ZERO_AREA_POLYGON",
        )

    if area_sq_meters > settings.max_area_sq_meters:
        raise InvalidGeometryError(
            f"Polygon area ({area_sq_meters} sq m) exceeds maximum limit ({settings.max_area_sq_meters} sq m)",
            code="AREA_EXCEEDS_LIMIT",
        )

    min_lng, min_lat, max_lng, max_lat = polygon.bounds
    centroid = polygon.centroid
    epsg_code, utm_zone = determine_local_utm_crs(centroid.x, centroid.y)
    crosses_utm = polygon_crosses_utm_zone(min_lng, max_lng)

    if crosses_utm:
        warnings.append(
            "Polygon spans across a 6-degree UTM zone boundary; geodesic WGS84 measurements were used to avoid projection distortion."
        )

    return GeometryAnalysisData(
        valid=True,
        geometryType="Polygon",
        areaSqMeters=area_sq_meters,
        perimeterMeters=perimeter_meters,
        boundingBox=[round(min_lng, 7), round(min_lat, 7), round(max_lng, 7), round(max_lat, 7)],
        coordinateReferenceSystem=CrsMetadata(
            inputCrs="EPSG:4326",
            measurementMethod="WGS84 Ellipsoidal Geodesic (PyProj Geod)",
            recommendedProjectedCrs=epsg_code,
            utmZone=utm_zone,
            crossesUtmZoneBoundary=crosses_utm,
        ),
        measurementUnits=MeasurementUnits(),
        vertexCount=vertex_count,
        validationWarnings=warnings,
        requestId=request_id,
    )
