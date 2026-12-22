"""Probe Earth Search STAC for Sentinel-2 L2A scenes over an AOI and date range. Prints real scene metadata."""
import json
import sys

import requests

bbox = [float(x) for x in sys.argv[1].split(",")]  # minlon,minlat,maxlon,maxlat
dt = sys.argv[2]  # e.g. 2024-08-01T00:00:00Z/2024-09-30T23:59:59Z
body = {"collections": ["sentinel-2-l2a"], "bbox": bbox, "datetime": dt, "limit": 100,
        "sortby": [{"field": "properties.datetime", "direction": "asc"}]}
r = requests.post("https://earth-search.aws.element84.com/v1/search", json=body, timeout=60)
r.raise_for_status()
feats = r.json()["features"]
print(f"{len(feats)} scenes")
for f in feats:
    p = f["properties"]
    print(f"{p['datetime'][:10]}  cloud={p.get('eo:cloud_cover'):6.2f}  tile={p.get('s2:mgrs_tile', p.get('grid:code'))}  "
          f"offset_applied={p.get('earthsearch:boa_offset_applied')}  id={f['id']}")
if feats:
    print("asset keys:", sorted(feats[0]["assets"].keys()))
    print("green href:", feats[0]["assets"]["green"]["href"])
