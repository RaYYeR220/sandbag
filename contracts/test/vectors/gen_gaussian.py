"""Reference vectors for GaussianMath / PmAmmMath tests (mpmath, 50 digits)."""
import json
import random
from mpmath import mp, mpf, ncdf, npdf

mp.dps = 50
WAD = mpf(10) ** 18


def to_wad(v):
    return int(mp.nint(v * WAD))


xs = [mpf(i) / 20 for i in range(-160, 161)]  # -8 .. 8 step 0.05
rng = random.Random(8453)
xs += [mpf(rng.uniform(-4, 4)) for _ in range(200)]
rows = []
for x in xs:
    xw = to_wad(x)
    x = mpf(xw) / WAD  # use the exact WAD input
    phi_c = ncdf(x)
    phi_d = npdf(x)
    g = phi_d - x * (1 - phi_c)
    h = phi_d + x * phi_c
    rows.append({"x": str(xw), "cdf": str(to_wad(phi_c)), "pdf": str(to_wad(phi_d)), "g": str(to_wad(g)), "h": str(to_wad(h))})

with open("gaussian.json", "w") as f:
    json.dump({"rows": rows}, f)
print(len(rows), "rows")
