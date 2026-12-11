from fastapi import APIRouter, Request
from pyproj import CRS, Geod
from app.core.config import settings
from app.core.exceptions import TemporaryServiceError
from app.schemas.responses import SuccessResponse

router = APIRouter(tags=["health"])


@router.get("/health/live", response_model=SuccessResponse[dict])
async def liveness(request: Request) -> SuccessResponse[dict]:
    return SuccessResponse(
        data={"status": "live", "service": settings.app_name},
        requestId=request.state.request_id,
    )


@router.get("/health/ready", response_model=SuccessResponse[dict])
async def readiness(request: Request) -> SuccessResponse[dict]:
    try:
        # Verify core geospatial libraries (PROJ / Shapely) are initialized and functional
        _ = CRS.from_epsg(4326)
        _ = Geod(ellps="WGS84")
    except Exception as exc:
        raise TemporaryServiceError("Geospatial engine initialization failed") from exc

    return SuccessResponse(
        data={"status": "ready", "service": settings.app_name},
        requestId=request.state.request_id,
    )
