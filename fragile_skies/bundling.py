"""Force-directed edge bundling (Holten & van Wijk, 2009), vectorised with NumPy.

Edges live in the Natural Earth I projection (same formula as
``d3.geoNaturalEarth1``), so the browser can draw the bundled polylines with a
plain affine transform. Two deviations from the paper keep it tractable for
~19k edges, both documented in the report:

* each edge interacts with at most ``k`` most-compatible edges (instead of
  all edges above the threshold);
* subdivision points are initialised along the great-circle arc, not the
  straight projected chord, so bundles start from geographically honest
  routes and projection distortion of long-haul arcs is reduced.

Edges that cross the antimeridian are not bundled; the client draws them as
great circles, which d3 cuts correctly at the map edge.
"""
from __future__ import annotations

import logging

import numpy as np

log = logging.getLogger(__name__)
PIXEL_SCALE = 180.0  # projected units -> "pixels" so the paper's constants apply


def natural_earth(lon_deg: np.ndarray, lat_deg: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    lam, phi = np.radians(lon_deg), np.radians(lat_deg)
    p2 = phi * phi
    p4 = p2 * p2
    x = lam * (0.8707 - 0.131979 * p2 + p4 * (-0.013791 + p4 * (0.003971 * p2 - 0.001529 * p4)))
    y = phi * (1.007226 + p2 * (0.015085 + p4 * (-0.044475 + 0.028874 * p2 - 0.005916 * p4)))
    return x, y


def _to_xyz(lon, lat):
    lam, phi = np.radians(lon), np.radians(lat)
    return np.stack([np.cos(phi) * np.cos(lam), np.cos(phi) * np.sin(lam), np.sin(phi)], -1)


def great_circle_points(lon1, lat1, lon2, lat2, n_points: int) -> np.ndarray:
    """(E, n_points, 2) lon/lat samples along each great circle, endpoints included."""
    a, b = _to_xyz(lon1, lat1), _to_xyz(lon2, lat2)
    omega = np.arccos(np.clip((a * b).sum(-1), -1, 1))[:, None]
    t = np.linspace(0, 1, n_points)[None, :]
    so = np.sin(omega)
    so[so < 1e-9] = 1e-9
    wa = np.sin((1 - t) * omega) / so
    wb = np.sin(t * omega) / so
    p = wa[..., None] * a[:, None, :] + wb[..., None] * b[:, None, :]
    lon = np.degrees(np.arctan2(p[..., 1], p[..., 0]))
    lat = np.degrees(np.arcsin(np.clip(p[..., 2] / np.linalg.norm(p, axis=-1), -1, 1)))
    return np.stack([lon, lat], -1)


def compatibility_neighbours(p0: np.ndarray, p1: np.ndarray, k: int, threshold: float,
                             chunk: int = 1024) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Angle x scale x position compatibility; keep top-k above threshold."""
    v = p1 - p0
    length = np.linalg.norm(v, axis=1) + 1e-9
    mid = (p0 + p1) / 2
    e = len(p0)
    nbr = np.zeros((e, k), np.int32)
    w = np.zeros((e, k), np.float32)
    flip = np.zeros((e, k), bool)
    for s in range(0, e, chunk):
        sl = slice(s, min(e, s + chunk))
        dot = v[sl] @ v.T
        ca = np.abs(dot) / (length[sl, None] * length[None, :])
        lavg = (length[sl, None] + length[None, :]) / 2
        cs = 2 / (lavg / np.minimum(length[sl, None], length[None, :])
                  + np.maximum(length[sl, None], length[None, :]) / lavg)
        dm = np.linalg.norm(mid[sl, None, :] - mid[None, :, :], axis=-1)
        cp = lavg / (lavg + dm)
        c = (ca * cs * cp).astype(np.float32)
        c[np.arange(sl.stop - sl.start), np.arange(sl.start, sl.stop)] = 0
        c[c < threshold] = 0
        top = np.argpartition(-c, k, axis=1)[:, :k]
        nbr[sl] = top
        w[sl] = np.take_along_axis(c, top, 1)
        flip[sl] = np.take_along_axis(dot, top, 1) < 0
    return nbr, w, flip


def bundle(lon1, lat1, lon2, lat2, *, k: int = 40, threshold: float = 0.6, cycles: int = 5,
           iterations: int = 60, step: float = 0.1, stiffness: float = 0.1,
           smooth: bool = True) -> np.ndarray:
    """Return (E, 2**(cycles-1)+2, 2) bundled polylines in Natural-Earth units."""
    n_final = 2 ** (cycles - 1)
    gc = great_circle_points(lon1, lat1, lon2, lat2, n_final + 2)
    x, y = natural_earth(gc[..., 0], gc[..., 1])
    guide = np.stack([x, y], -1).astype(np.float32) * PIXEL_SCALE   # (E, n_final+2, 2)
    p0, p1 = guide[:, 0], guide[:, -1]
    log.info("bundling %d edges: compatibility...", len(p0))
    nbr, w, flip = compatibility_neighbours(p0, p1, k, threshold)
    active = (w > 0).astype(np.float32)
    length = np.linalg.norm(p1 - p0, axis=1) + 1e-3

    n_sub = 1
    pts = _resample(guide, n_sub)
    s, it = step, iterations
    for cyc in range(cycles):
        kp = (stiffness / (length * (n_sub + 1)))[:, None, None]
        for _ in range(it):
            inner = pts[:, 1:-1]
            spring = kp * (pts[:, :-2] + pts[:, 2:] - 2 * inner)
            elec = np.zeros_like(inner)
            for c0 in range(0, len(pts), 2048):
                sl = slice(c0, c0 + 2048)
                q = pts[nbr[sl]][:, :, 1:-1]                           # (c, k, P, 2)
                q = np.where(flip[sl][..., None, None], q[:, :, ::-1], q)
                d = q - inner[sl][:, None]
                dist = np.linalg.norm(d, axis=-1, keepdims=True)
                unit = np.divide(d, dist, out=np.zeros_like(d), where=dist > 1e-4)
                elec[sl] = (unit * (w[sl] * active[sl])[..., None, None]).sum(1)
            pts[:, 1:-1] = inner + s * (spring + elec)
        log.info("cycle %d done (P=%d)", cyc + 1, n_sub)
        if cyc < cycles - 1:
            n_sub *= 2
            pts = _resample(pts, n_sub)
            s /= 2
            it = max(5, int(it * 2 / 3))
    if smooth:
        pts[:, 1:-1] = 0.25 * pts[:, :-2] + 0.5 * pts[:, 1:-1] + 0.25 * pts[:, 2:]
    return pts / PIXEL_SCALE


def _resample(pts: np.ndarray, n_sub: int) -> np.ndarray:
    """Resample polylines to n_sub interior points, evenly by arc length."""
    seg = np.linalg.norm(np.diff(pts, axis=1), axis=-1)
    cum = np.concatenate([np.zeros((len(pts), 1), np.float32), np.cumsum(seg, 1)], 1)
    total = cum[:, -1:] + 1e-9
    t = np.linspace(0, 1, n_sub + 2)[None, :] * total
    out = np.empty((len(pts), n_sub + 2, 2), np.float32)
    for dim in range(2):
        out[..., dim] = np.array([np.interp(t[i], cum[i], pts[i, :, dim]) for i in range(len(pts))])
    return out
