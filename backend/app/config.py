import os

from dotenv import load_dotenv

BACKEND_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
load_dotenv(os.path.join(BACKEND_DIR, ".env"))

DATA_DIR = os.path.join(BACKEND_DIR, "data")
STATIC_DATA_DIR = os.path.join(DATA_DIR, "static")
SCENARIO_DIR = os.path.join(DATA_DIR, "scenarios")
OVERLAY_DIR = os.path.join(DATA_DIR, "overlays")
UPLOAD_DIR = os.path.join(DATA_DIR, "uploads")
for _d in (OVERLAY_DIR, UPLOAD_DIR):
    os.makedirs(_d, exist_ok=True)


def env(name: str, default: str | None = None) -> str | None:
    return os.environ.get(name, default)



MONGO_URI = env("MONGO_URI", "mongodb://localhost:27017")
MONGO_DB = env("MONGO_DB", "terraguard")
FRONTEND_ORIGIN = env("FRONTEND_ORIGIN", "http://localhost:3000")
WORLDPOP_2024_1KM = os.path.join(STATIC_DATA_DIR, "ind_pop_2024_CN_1km_R2025A_UA_v1.tif")
WORLDPOP_2024_1KM_SHA256 = "43399ee5b4a5a30f8d3fc2d1b9232a676752c80bddb03879eaf79164c1e39f71"
