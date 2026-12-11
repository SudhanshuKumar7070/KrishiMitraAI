from fastapi import APIRouter, Request
from app.schemas.geometry import GeometryAnalysisData, GeometryValidationRequest
from app.schemas.responses import SuccessResponse
from app.services.geometry_service import validate_and_analyze_polygon

router = APIRouter(prefix="/api/v1/geometry", tags=["geometry"])


@router.post("/validate", response_model=SuccessResponse[GeometryAnalysisData])
async def validate_geometry(
    payload: GeometryValidationRequest,
    request: Request,
) -> SuccessResponse[GeometryAnalysisData]:
    data = validate_and_analyze_polygon(payload.geometry, request.state.request_id)
    return SuccessResponse(data=data, requestId=request.state.request_id)


@router.post("/analyze", response_model=SuccessResponse[GeometryAnalysisData])
async def analyze_geometry(
    payload: GeometryValidationRequest,
    request: Request,
) -> SuccessResponse[GeometryAnalysisData]:
    data = validate_and_analyze_polygon(payload.geometry, request.state.request_id)
    return SuccessResponse(data=data, requestId=request.state.request_id)
