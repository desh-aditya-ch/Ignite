"""Live test: Claude extraction on two prepared reports + the real MHA PDF, with geolocation."""
import json
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
from app.services import imagery, osm, reports, zones  # noqa: E402

base = os.path.join(os.path.dirname(__file__), "..", "data", "scenarios", "vijayawada_2024", "reports")
bbox = [80.58, 16.48, 80.72, 16.58]
grid = imagery.make_grid(bbox)
feats = osm.fetch_features(bbox)
zs = zones.build_grid_zones(grid, 5, 4, feats["places"])
gaz = reports.build_gazetteer(zs, feats["places"], lambda lon, lat: zones.zone_for_point(zs, grid, lon, lat))
print("gazetteer entries:", len(gaz))

for name, focus in [("R01_ajit_singh_nagar_volunteer.txt", None), ("R07_unlocated_helpline.txt", None),
                    ("MHA_sitrep_2024-09-08_OFFICIAL.pdf", "NTR district (Vijayawada) flood impacts")]:
    text = reports.load_text(os.path.join(base, name))
    out = reports.extract_claims(text, focus)
    print(f"\n== {name}  chars={len(text)} usage={out['usage']}")
    for c in out["claims"][:6]:
        geo = reports.geolocate(c["location_text"], c["admin_level"], gaz)
        print(json.dumps({k: c[k] for k in ("incident_type", "location_text", "admin_level", "reported_count",
                                             "access_status", "validation_flags")}, ensure_ascii=False))
        print("   excerpt:", c["evidence_excerpt"][:140].replace("\n", " "))
        print("   geo:", geo)
