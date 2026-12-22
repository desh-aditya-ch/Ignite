"""End-to-end real-data check: SAR hazard + zones + WorldPop + OSM for Vijayawada."""
import os
import sys

import numpy as np

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
from app.services import exposure, imagery, osm, sar, zones  # noqa: E402
from rasterio.windows import from_bounds  # noqa: E402
import rasterio  # noqa: E402
from app import config  # noqa: E402

bbox = [80.58, 16.48, 80.72, 16.58]
grid = imagery.make_grid(bbox)
sc = {s["id"]: s for s in sar.search_scenes(bbox, "2024-08-01T00:00:00Z/2024-10-15T23:59:59Z")}
hz = sar.flood_change(sc["S1A_IW_GRDH_1SDV_20240820T003107_20240820T003132_055289_06BD9B_rtc"],
                      sc["S1A_IW_GRDH_1SDV_20240901T003107_20240901T003132_055464_06C415_rtc"], grid)
feats = osm.fetch_features(bbox)
print("OSM:", {k: len(v) for k, v in feats.items() if isinstance(v, list)}, feats["source"])
zs = zones.build_grid_zones(grid, 5, 4, feats["places"])
pop, meta = exposure.population_grid(grid)
print("pop meta:", meta)

# Conservation check: WorldPop cells fully inside AOI summed directly vs our 20 m redistribution.
with rasterio.open(config.WORLDPOP_2024_1KM) as src:
    w = from_bounds(*bbox, src.transform)
    a = src.read(1, window=w.round_offsets().round_lengths())
    a = np.where((a == src.nodata) | (a < 0), 0, a)
print(f"direct WorldPop window sum ~ {a.sum():,.0f} (whole cells, edges approximate) | redistributed AOI sum {meta['aoi_population_estimate']:,.0f}")

infra = exposure.infrastructure(grid, hz["classes"], zs, feats)
cls = hz["classes"]
print(f"\n{'zone':4} {'label':24} {'flood%':>7} {'pop_tot':>9} {'pop_exp':>8} {'hlth':>5} {'sch':>4} {'road_m':>7}")
for z in zs:
    wv = z["window"]
    c = cls[wv["row0"]:wv["row1"], wv["col0"]:wv["col1"]]
    valid = (c != 0).sum()
    f = 100 * (c == 2).sum() / valid if valid else float("nan")
    p = exposure.zone_population(pop, cls, wv)
    i = infra[z["zone_id"]]
    print(f"{z['zone_id']:4} {z['label'][:24]:24} {f:7.2f} {p['pop_total_est']:9,.0f} {p['pop_exposed_est']:8,.0f} "
          f"{len(i['health_in_or_adjacent']):2d}/{i['health_total']:<3d}{len(i['schools_in_or_adjacent']):2d}/{i['schools_total']:<3d}{i['road_overlap_m']:7.0f}")
