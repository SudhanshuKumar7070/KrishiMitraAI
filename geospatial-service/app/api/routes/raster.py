from typing import Any, Dict, Optional
from fastapi import APIRouter, Request
from pydantic import BaseModel, Field
from app.schemas.responses import SuccessResponse
from app.services.raster_service import DEFAULT_MIN_VALID_PIXEL_RATIO, analyze_stored_rasters

router = APIRouter(prefix="/api/v1/raster", tags=["raster"])


class RasterAnalyzeRequest(BaseModel):
    geometry: Dict[str, Any]
    sentinel2ObjectKey: Optional[str] = None
    demObjectKey: Optional[str] = None
    bandMap: Optional[Dict[str, int]] = None
    minValidPixelRatio: float = Field(default=DEFAULT_MIN_VALID_PIXEL_RATIO, ge=0.0, le=1.0)


@router.post("/analyze", response_model=SuccessResponse[dict])
async def analyze_rasters(
    payload: RasterAnalyzeRequest,
    request: Request,
) -> SuccessResponse[dict]:
    data = analyze_stored_rasters(
        geometry=payload.geometry,
        sentinel2_object_key=payload.sentinel2ObjectKey,
        dem_object_key=payload.demObjectKey,
        band_map=payload.bandMap,
        min_valid_ratio=payload.minValidPixelRatio,
    )
    return SuccessResponse(data=data, requestId=request.state.request_id)
