# Krishimitra AI — Python Geospatial Service

Stateless FastAPI service for authoritative GeoJSON Polygon validation, WGS84 geodesic area/perimeter calculations, and CRS metadata.

## Prerequisites

- Python 3.11+ (tested on Python 3.13.7)
- Prebuilt wheels are used for `shapely`, `pyproj`, `geopandas`, `rasterio`, and `numpy` on Windows. If installing on Linux without wheels, install `libgdal-dev` and `libproj-dev` first.

## Local Setup (Windows PowerShell)

```powershell
cd geospatial-service
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
Copy-Item .env.example .env
```

## Running the Service

```powershell
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
```

## Running Tests

```powershell
.\.venv\Scripts\python.exe -m pytest -v
```
