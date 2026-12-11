import math
from typing import Tuple
import numpy as np
from pyproj import CRS, Geod, Transformer
from shapely import transform as shapely_transform
from shapely.geometry import Polygon

WGS84_GEOD = Geod(ellps="WGS84")

WGS84_GEOD = Geod(ellps="WGS84")


def get_utm_zone_number(longitude: float) -> int:
    """Computes standard 6-degree UTM zone number (1..60) for a WGS84 longitude."""
    if longitude == 180.0:
        return 60
    zone = int(math.floor((longitude + 180.0) / 6.0)) + 1
    return max(1, min(60, zone))


def determine_local_utm_crs(longitude: float, latitude: float) -> Tuple[str, str]:
    """
    Determines the appropriate local UTM EPSG code (WGS84 datum) for a centroid.
    Returns (epsg_code, human_zone_label).
    """
    zone = get_utm_zone_number(longitude)
    hemisphere = "N" if latitude >= 0 else "S"
    epsg_code = f"EPSG:{32600 + zone}" if latitude >= 0 else f"EPSG:{32700 + zone}"
    return epsg_code, f"{zone}{hemisphere}"


def polygon_crosses_utm_zone(min_lng: float, max_lng: float) -> bool:
    """Detects whether a polygon's longitudinal span crosses a 6-degree UTM zone boundary."""
    return get_utm_zone_number(min_lng) != get_utm_zone_number(max_lng)


def calculate_geodesic_measurements(polygon: Polygon) -> Tuple[float, float]:
    """
    Computes authoritative ellipsoidal area (square meters) and perimeter (meters)
    on the WGS84 ellipsoid using PyProj Geod.
    Geodesic computation is globally valid and avoids single-UTM-zone distortion
    or discontinuities near UTM zone boundaries.
    """
    signed_area, perimeter = WGS84_GEOD.geometry_area_perimeter(polygon)
    return round(abs(signed_area), 2), round(abs(perimeter), 2)


def project_polygon_to_crs(polygon: Polygon, target_epsg: str) -> Polygon:
    """Projects a WGS84 Shapely Polygon to a target projected CRS (e.g., local UTM)."""
    transformer = Transformer.from_crs(CRS.from_epsg(4326), CRS.from_string(target_epsg), always_xy=True)

    def _transform_coords(coords: np.ndarray) -> np.ndarray:
        x, y = transformer.transform(coords[:, 0], coords[:, 1])
        return np.column_stack((x, y))

    return shapely_transform(polygon, _transform_coords)
