from typing import Any, Dict, List
from pydantic import BaseModel, Field


class GeometryValidationRequest(BaseModel):
    """
    Accepts a raw GeoJSON Polygon wrapped in `{ "geometry": { "type": "Polygon", "coordinates": [...] } }`.
    Feature and FeatureCollection payloads are explicitly rejected.
    """

    geometry: Dict[str, Any] = Field(
        ...,
        description="GeoJSON Polygon geometry in WGS84 [longitude, latitude] coordinate order.",
    )


class CrsMetadata(BaseModel):
    inputCrs: str
    measurementMethod: str
    recommendedProjectedCrs: str
    utmZone: str
    crossesUtmZoneBoundary: bool


class MeasurementUnits(BaseModel):
    area: str = "square_meters"
    perimeter: str = "meters"
    boundingBox: str = "degrees_wgs84"


class GeometryAnalysisData(BaseModel):
    valid: bool
    geometryType: str
    areaSqMeters: float
    perimeterMeters: float
    boundingBox: List[float]
    coordinateReferenceSystem: CrsMetadata
    measurementUnits: MeasurementUnits
    vertexCount: int
    validationWarnings: List[str]
    requestId: str
