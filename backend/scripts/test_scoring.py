"""Unit checks: blueprint's synthetic Vizag A-D numbers and the Spearman example must reproduce exactly."""
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
from app.services import evaluation, scoring  # noqa: E402

W = scoring.DEFAULT_WEIGHTS
cases = {"A": ({"F": 80, "P": 100, "I": 100, "X": 80}, (92.0, 92.0)),
         "B": ({"F": 65, "P": 60, "I": 60, "X": 70}, (62.75, 62.75)),
         "C": ({"F": 95, "P": 0, "I": None, "X": 80}, (35.75, 65.75)),
         "D": ({"F": 90, "P": 0, "I": None, "X": 0}, (22.5, 52.5))}
ok = True
for z, (ind, exp) in cases.items():
    s = scoring.score(ind, W)
    got = (s["score_low"], s["score_high"])
    print(z, got, "expected", exp, "PASS" if got == exp else "FAIL")
    ok &= got == exp
# After the callback, C has I=100 -> 65.75 > B 62.75 (blueprint p.12)
s = scoring.score({"F": 95, "P": 0, "I": 100, "X": 80}, W)
print("C after call", s["score_low"], "PASS" if s["score_low"] == 65.75 else "FAIL"); ok &= s["score_low"] == 65.75
r = evaluation.spearman(["A", "B", "C", "D"], ["A", "C", "B", "D"])
print("spearman", r, "PASS" if r["rho"] == 0.8 and r["sum_d2"] == 2.0 else "FAIL"); ok &= r["rho"] == 0.8
import numpy as np  # noqa: E402
pred = np.array([1] * 30 + [1] * 10 + [0] * 20 + [0] * 40, bool)
ref = np.array([1] * 30 + [0] * 10 + [1] * 20 + [0] * 40, bool)
m = evaluation.pixel_metrics(pred, ref, np.ones(100, bool))
print("pixel", {k: round(v, 3) if isinstance(v, float) else v for k, v in m.items()})
ok &= (m["precision"], m["recall"], round(m["f1"], 3), m["iou"]) == (0.75, 0.6, 0.667, 0.5)
print("ALL PASS" if ok else "SOME FAILED")
sys.exit(0 if ok else 1)
