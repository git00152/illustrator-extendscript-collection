/*
  Ink bleed / dry-brush (kasure) engine.
  Shared by the CEP panel (ink-bleed-panel) and the standalone script.
  Pure ES3, no Illustrator DOM access.

  How it works
  - The artwork (fills, strokes) is sampled into a signed distance field.
  - The field is distorted by layered gradient noise (domain warp, uneven
    spread, paper-fibre ridges, bristle streaks, paper grain).
  - Iso-contours are traced with marching squares: a solid core and two
    faint halos.
*/

var INKBLEED_ENGINE = (function () {
    var MM = 72 / 25.4;
    var INF = 1e20;

    /* ---------- random / noise ---------- */

    function makeRandom(seed) {
        var s = Math.abs(Math.floor(seed)) % 2147483646 + 1;
        return function () {
            s = (s * 16807) % 2147483647;
            return (s - 1) / 2147483646;
        };
    }

    var GX = [1, -1, 0, 0, 0.7071, -0.7071, 0.7071, -0.7071];
    var GY = [0, 0, 1, -1, 0.7071, 0.7071, -0.7071, -0.7071];

    // 2D gradient noise. Output roughly in [-1, 1].
    function makeNoise(seed) {
        var rnd = makeRandom(seed);
        var p = [], perm = new Array(512), i, j, t;
        for (i = 0; i < 256; i++) p[i] = i;
        for (i = 255; i > 0; i--) {
            j = Math.floor(rnd() * (i + 1));
            t = p[i]; p[i] = p[j]; p[j] = t;
        }
        for (i = 0; i < 512; i++) perm[i] = p[i & 255];

        return function (x, y) {
            var xf = Math.floor(x), yf = Math.floor(y);
            var X = xf & 255, Y = yf & 255;
            x -= xf; y -= yf;
            var u = x * x * x * (x * (x * 6 - 15) + 10);
            var v = y * y * y * (y * (y * 6 - 15) + 10);
            var pa = perm[X] + Y, pb = perm[X + 1] + Y;
            var g00 = perm[pa] & 7, g01 = perm[pa + 1] & 7;
            var g10 = perm[pb] & 7, g11 = perm[pb + 1] & 7;
            var x1 = x - 1, y1 = y - 1;
            var n00 = GX[g00] * x + GY[g00] * y;
            var n10 = GX[g10] * x1 + GY[g10] * y;
            var n01 = GX[g01] * x + GY[g01] * y1;
            var n11 = GX[g11] * x1 + GY[g11] * y1;
            var a = n00 + u * (n10 - n00);
            var b = n01 + u * (n11 - n01);
            return (a + v * (b - a)) * 1.414;
        };
    }

    function fbm(n, x, y, oct) {
        var sum = 0, amp = 1, norm = 0, f = 1, o;
        for (o = 0; o < oct; o++) {
            sum += amp * n(x * f + o * 17.13, y * f - o * 9.71);
            norm += amp;
            amp *= 0.5;
            f *= 2.03;
        }
        return sum / norm;
    }

    // Number of octaves whose period is still resolvable on the grid.
    function octavesFor(period, cell, maxOct) {
        var o = 1, q = period / 2.03;
        while (o < maxOct && q >= 2.5 * cell) {
            o++;
            q /= 2.03;
        }
        return o;
    }

    /* ---------- geometry helpers ---------- */

    function shapeBounds(shapes) {
        var b = [INF, INF, -INF, -INF], found = false, i, j, k, poly, w;
        function addPts(pts, pad) {
            for (k = 0; k < pts.length; k += 2) {
                if (pts[k] - pad < b[0]) b[0] = pts[k] - pad;
                if (pts[k + 1] - pad < b[1]) b[1] = pts[k + 1] - pad;
                if (pts[k] + pad > b[2]) b[2] = pts[k] + pad;
                if (pts[k + 1] + pad > b[3]) b[3] = pts[k + 1] + pad;
                found = true;
            }
        }
        for (i = 0; i < shapes.fills.length; i++) {
            for (j = 0; j < shapes.fills[i].length; j++) {
                poly = shapes.fills[i][j];
                addPts(poly, 0);
            }
        }
        for (i = 0; i < shapes.strokes.length; i++) {
            w = shapes.strokes[i].width / 2;
            addPts(shapes.strokes[i].pts, w);
        }
        return found ? b : null;
    }

    // Felzenszwalb & Huttenlocher 1D squared distance transform.
    function edt1d(f, n, d, v, z) {
        var k = 0, q, s;
        v[0] = 0;
        z[0] = -INF;
        z[1] = INF;
        for (q = 1; q < n; q++) {
            s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
            while (s <= z[k]) {
                k--;
                s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
            }
            k++;
            v[k] = q;
            z[k] = s;
            z[k + 1] = INF;
        }
        k = 0;
        for (q = 0; q < n; q++) {
            while (z[k + 1] < q) k++;
            d[q] = (q - v[k]) * (q - v[k]) + f[v[k]];
        }
    }

    // Squared distance (in cells) from every node to the nearest node where
    // mask[k] === want.
    function edt2d(mask, want, nx, ny) {
        var N = nx * ny, out = new Array(N), m = Math.max(nx, ny);
        var f = new Array(m), d = new Array(m), v = new Array(m), z = new Array(m + 1);
        var i, j, k;
        for (k = 0; k < N; k++) out[k] = (mask[k] === want) ? 0 : INF;
        for (i = 0; i < nx; i++) {
            for (j = 0; j < ny; j++) f[j] = out[j * nx + i];
            edt1d(f, ny, d, v, z);
            for (j = 0; j < ny; j++) out[j * nx + i] = d[j];
        }
        for (j = 0; j < ny; j++) {
            k = j * nx;
            for (i = 0; i < nx; i++) f[i] = out[k + i];
            edt1d(f, nx, d, v, z);
            for (i = 0; i < nx; i++) out[k + i] = d[i];
        }
        return out;
    }

    function segDist(px, py, ax, ay, bx, by) {
        var dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy, t = 0;
        if (L > 0) {
            t = ((px - ax) * dx + (py - ay) * dy) / L;
            if (t < 0) t = 0; else if (t > 1) t = 1;
        }
        var qx = ax + t * dx - px, qy = ay + t * dy - py;
        return Math.sqrt(qx * qx + qy * qy);
    }

    /* ---------- marching squares ---------- */

    function marchContours(val, nx, ny) {
        var H = (nx - 1) * ny;
        var total = H + nx * (ny - 1);
        var next = new Array(total), i, j, k0, a, b, c, d, idx, e0, e1, e2, e3, center;
        for (i = 0; i < total; i++) next[i] = -1;

        for (j = 0; j < ny - 1; j++) {
            for (i = 0; i < nx - 1; i++) {
                k0 = j * nx + i;
                a = val[k0]; b = val[k0 + 1]; c = val[k0 + nx + 1]; d = val[k0 + nx];
                idx = (a > 0 ? 1 : 0) | (b > 0 ? 2 : 0) | (c > 0 ? 4 : 0) | (d > 0 ? 8 : 0);
                if (idx === 0 || idx === 15) continue;
                e0 = j * (nx - 1) + i;
                e2 = (j + 1) * (nx - 1) + i;
                e3 = H + j * nx + i;
                e1 = e3 + 1;
                switch (idx) {
                    case 1: next[e0] = e3; break;
                    case 2: next[e1] = e0; break;
                    case 3: next[e1] = e3; break;
                    case 4: next[e2] = e1; break;
                    case 5:
                        center = a + b + c + d;
                        if (center > 0) { next[e0] = e1; next[e2] = e3; } else { next[e0] = e3; next[e2] = e1; }
                        break;
                    case 6: next[e2] = e0; break;
                    case 7: next[e2] = e3; break;
                    case 8: next[e3] = e2; break;
                    case 9: next[e0] = e2; break;
                    case 10:
                        center = a + b + c + d;
                        if (center > 0) { next[e3] = e0; next[e1] = e2; } else { next[e1] = e0; next[e3] = e2; }
                        break;
                    case 11: next[e1] = e2; break;
                    case 12: next[e3] = e1; break;
                    case 13: next[e0] = e1; break;
                    case 14: next[e3] = e0; break;
                }
            }
        }

        function edgePoint(e, out) {
            var ii, jj, va, vb, t, q;
            if (e < H) {
                jj = Math.floor(e / (nx - 1));
                ii = e - jj * (nx - 1);
                va = val[jj * nx + ii]; vb = val[jj * nx + ii + 1];
                t = va / (va - vb);
                out.push(ii + t, jj);
            } else {
                q = e - H;
                jj = Math.floor(q / nx);
                ii = q - jj * nx;
                va = val[jj * nx + ii]; vb = val[(jj + 1) * nx + ii];
                t = va / (va - vb);
                out.push(ii, jj + t);
            }
        }

        var loops = [], s, cur, nn, loop;
        for (s = 0; s < total; s++) {
            if (next[s] === -1) continue;
            loop = [];
            cur = s;
            while (cur !== -1 && next[cur] !== -1) {
                edgePoint(cur, loop);
                nn = next[cur];
                next[cur] = -1;
                cur = nn;
            }
            if (loop.length >= 6) loops.push(loop);
        }
        return loops;
    }

    function polyArea(p) {
        var a = 0, n = p.length, i, j;
        for (i = 0, j = n - 2; i < n; j = i, i += 2) {
            a += (p[j] - p[i]) * (p[j + 1] + p[i + 1]);
        }
        return a / 2;
    }

    // Ramer-Douglas-Peucker on a closed loop (flat array). Returns [[x,y],...].
    function simplifyClosed(p, tol) {
        var n = p.length / 2, keep = new Array(n), stack = [], i;
        if (n <= 4) {
            var all = [];
            for (i = 0; i < n; i++) all.push([p[i * 2], p[i * 2 + 1]]);
            return all;
        }
        // split at point farthest from the first point
        var far = 0, fd = -1, dx, dy, dd;
        for (i = 1; i < n; i++) {
            dx = p[i * 2] - p[0]; dy = p[i * 2 + 1] - p[1];
            dd = dx * dx + dy * dy;
            if (dd > fd) { fd = dd; far = i; }
        }
        for (i = 0; i < n; i++) keep[i] = false;
        keep[0] = true;
        keep[far] = true;
        stack.push(0, far, far, n); // index n means "point 0" again
        var a, b, k, best, bi, ax, ay, bx, by, kk, dist;
        while (stack.length) {
            b = stack.pop();
            a = stack.pop();
            if (b - a < 2) continue;
            ax = p[a * 2]; ay = p[a * 2 + 1];
            kk = b % n;
            bx = p[kk * 2]; by = p[kk * 2 + 1];
            best = -1; bi = -1;
            for (k = a + 1; k < b; k++) {
                dist = segDist(p[k * 2], p[k * 2 + 1], ax, ay, bx, by);
                if (dist > best) { best = dist; bi = k; }
            }
            if (best > tol) {
                keep[bi] = true;
                stack.push(a, bi, bi, b);
            }
        }
        var out = [];
        for (i = 0; i < n; i++) if (keep[i]) out.push([p[i * 2], p[i * 2 + 1]]);
        return out;
    }

    // Separable box blur of a 0/1 grid; returns values in [0, 1].
    function boxBlur(src, nx, ny, r) {
        var N = nx * ny, tmp = new Array(N), out = new Array(N), i, j, k, acc, w = 2 * r + 1, lo, hi;
        for (j = 0; j < ny; j++) {
            k = j * nx;
            acc = 0;
            for (i = -r; i <= r; i++) if (i >= 0 && i < nx) acc += src[k + i];
            for (i = 0; i < nx; i++) {
                tmp[k + i] = acc / w;
                lo = i - r; hi = i + r + 1;
                if (lo >= 0) acc -= src[k + lo];
                if (hi < nx) acc += src[k + hi];
            }
        }
        for (i = 0; i < nx; i++) {
            acc = 0;
            for (j = -r; j <= r; j++) if (j >= 0 && j < ny) acc += tmp[j * nx + i];
            for (j = 0; j < ny; j++) {
                out[j * nx + i] = acc / w;
                lo = j - r; hi = j + r + 1;
                if (lo >= 0) acc -= tmp[lo * nx + i];
                if (hi < ny) acc += tmp[hi * nx + i];
            }
        }
        return out;
    }

    /* ---------- main ---------- */

    /*
      shapes: {
        fills:   [ [polyFlat, polyFlat, ...], ... ]   // one entry per filled item (even-odd)
        strokes: [ {pts: flat, closed: bool, width: pt}, ... ]
        focus:   [ flat, ... ]   // optional: polylines/points where the effect
                                 // is applied; elsewhere the shape stays as is
      }
      P: {
        bleed (pt), uneven, feather, halo, kasure, angle (deg), bristle,
        rough, grain, scale (1 = 100%), res (cells on the long side), seed,
        falloff (pt, distance over which a focused effect fades out),
        irregular (0-1: how much the character of the edge changes from place
                   to place, plus occasional pools and stray droplets)
      }
      Returns { core: [[ [x,y], ... ], ...], halo: [...], cell: pt } or null.
    */
    function generate(shapes, P, progress) {
        var bb = shapeBounds(shapes);
        if (!bb) return null;
        if (!progress) progress = function () {};

        var s = P.scale > 0 ? P.scale : 1;
        var B = P.bleed, U = P.uneven, F = P.feather, Hh = P.halo;
        var K = P.kasure, R = P.rough, G = P.grain;
        var objW = bb[2] - bb[0], objH = bb[3] - bb[1];

        var I = (P.irregular === undefined || P.irregular === null) ? 0.5 : P.irregular;
        // ACT_MAX: upper bound of the local activity factor (calm 0.15 .. wild ACT_MAX)
        var ACT_MAX = 1 + 1.6 * I;
        var poolAmp = I * B * 1.5;
        var dropReach = I > 0 && B > 0 ? B * 1.6 + 0.4 * MM * s : 0;
        var warpAmp = R * (0.12 * MM * s + 0.3 * B) * ACT_MAX;
        var roughAmp = R * 0.12 * MM * s * ACT_MAX;
        var haloW = Hh > 0 ? B * (0.4 + 1.6 * Hh) + 0.35 * MM * s * Hh : 0;
        var fiberAmp = F * (2.2 * B + 0.7 * MM * s) * ACT_MAX;
        // INK_MAX: upper bound of the ink-amount factor used below
        var INK_MAX = 1.6;
        // the halo gets its own, larger distortion so it does not run parallel to the core
        var warpH = Hh > 0 ? warpAmp * 1.5 + haloW * 0.35 * U : 0;
        var reach = INK_MAX * (B * (0.6 + 0.55 * U) + haloW * (0.45 + 1.7 * U) + poolAmp) + fiberAmp + dropReach +
            Math.max(warpAmp, warpH) + roughAmp * 1.5 + 0.1 * MM;

        var res = P.res || 320;
        var cell = (Math.max(objW, objH) + 2 * reach) / res;
        if (cell < 0.02 * MM) cell = 0.02 * MM;
        var margin = reach + 3 * cell;
        var x0 = bb[0] - margin, y0 = bb[1] - margin;
        var nx = Math.ceil((objW + 2 * margin) / cell) + 1;
        var ny = Math.ceil((objH + 2 * margin) / cell) + 1;
        var N = nx * ny;
        var i, j, k, m, q;

        /* 1. inside mask + exact distance near edges */
        var mask = new Array(N), band = new Array(N);
        for (k = 0; k < N; k++) { mask[k] = 0; band[k] = INF; }

        var fi, pi, poly, np, ax, ay, bx, by, rows, yj, jmin, jmax, row, xa, xb, imin, imax;
        for (fi = 0; fi < shapes.fills.length; fi++) {
            rows = new Array(ny);
            for (pi = 0; pi < shapes.fills[fi].length; pi++) {
                poly = shapes.fills[fi][pi];
                np = poly.length / 2;
                if (np < 3) continue;
                for (q = 0; q < np; q++) {
                    ax = poly[q * 2]; ay = poly[q * 2 + 1];
                    m = (q + 1) % np;
                    bx = poly[m * 2]; by = poly[m * 2 + 1];
                    if (ay === by) continue;
                    jmin = Math.ceil((Math.min(ay, by) - y0) / cell);
                    jmax = Math.ceil((Math.max(ay, by) - y0) / cell) - 1;
                    for (j = jmin; j <= jmax; j++) {
                        if (j < 0 || j >= ny) continue;
                        yj = y0 + j * cell;
                        if (!rows[j]) rows[j] = [];
                        rows[j].push(ax + (yj - ay) * (bx - ax) / (by - ay));
                    }
                }
            }
            for (j = 0; j < ny; j++) {
                row = rows[j];
                if (!row) continue;
                row.sort(function (p1, p2) { return p1 - p2; });
                for (q = 0; q + 1 < row.length; q += 2) {
                    xa = row[q]; xb = row[q + 1];
                    imin = Math.ceil((xa - x0) / cell);
                    imax = Math.floor((xb - x0) / cell);
                    if (imin < 0) imin = 0;
                    if (imax > nx - 1) imax = nx - 1;
                    for (i = imin; i <= imax; i++) mask[j * nx + i] = 1;
                }
            }
        }

        // Stroke centreline info, used to run the dry-brush streaks along the path.
        var hasStroke = shapes.strokes.length > 0;
        var sBest = null, sT = null, sOff = null, sArc = null;
        if (hasStroke) {
            sBest = new Array(N); sT = new Array(N); sOff = new Array(N); sArc = new Array(N);
            for (k = 0; k < N; k++) { sBest[k] = INF; sT[k] = -1; sOff[k] = 0; sArc[k] = 0; }
        }

        // Exact distance to segments within a band around them.
        // stroke: null for fill edges, else {hw, arc0, total, pad}
        function bandSegment(ax, ay, bx, by, pad, stroke) {
            var dx = bx - ax, dy = by - ay;
            var L = Math.sqrt(dx * dx + dy * dy);
            var pieces = Math.max(1, Math.ceil(L / (4 * cell)));
            var LL = dx * dx + dy * dy;
            var i0, i1, j0, j1, ii, jj, kk, px, py, dd, p, t, tu, qx, qy, sx, sy, ex, ey, ts, te;
            for (p = 0; p < pieces; p++) {
                ts = p / pieces; te = (p + 1) / pieces;
                sx = ax + dx * ts; sy = ay + dy * ts;
                ex = ax + dx * te; ey = ay + dy * te;
                i0 = Math.floor((Math.min(sx, ex) - pad - x0) / cell);
                i1 = Math.ceil((Math.max(sx, ex) + pad - x0) / cell);
                j0 = Math.floor((Math.min(sy, ey) - pad - y0) / cell);
                j1 = Math.ceil((Math.max(sy, ey) + pad - y0) / cell);
                if (i0 < 0) i0 = 0;
                if (j0 < 0) j0 = 0;
                if (i1 > nx - 1) i1 = nx - 1;
                if (j1 > ny - 1) j1 = ny - 1;
                for (jj = j0; jj <= j1; jj++) {
                    py = y0 + jj * cell;
                    for (ii = i0; ii <= i1; ii++) {
                        px = x0 + ii * cell;
                        kk = jj * nx + ii;
                        t = LL > 0 ? ((px - ax) * dx + (py - ay) * dy) / LL : 0;
                        if (t < ts) t = ts; else if (t > te) t = te;
                        qx = px - (ax + t * dx); qy = py - (ay + t * dy);
                        dd = Math.sqrt(qx * qx + qy * qy);
                        if (stroke) {
                            if (dd < sBest[kk]) {
                                sBest[kk] = dd;
                                // unclamped line coordinates keep streaks straight through the caps
                                tu = LL > 0 ? ((px - ax) * dx + (py - ay) * dy) / LL : 0;
                                sArc[kk] = stroke.arc0 + tu * L;
                                sT[kk] = stroke.total > 0 ? sArc[kk] / stroke.total : 0;
                                sOff[kk] = L > 0 ? ((px - ax) * dy - (py - ay) * dx) / L : dd;
                            }
                            if (dd > stroke.hw + 2 * cell) continue;
                            dd -= stroke.hw;
                            if (dd < 0) { mask[kk] = 1; dd = -dd; }
                        } else if (dd > 2 * cell) {
                            continue;
                        }
                        if (dd < band[kk]) band[kk] = dd;
                    }
                }
            }
        }

        // Minimum distance to a segment, written into arr within radius pad.
        function distBand(arr, ax, ay, bx, by, pad) {
            var L = Math.sqrt((bx - ax) * (bx - ax) + (by - ay) * (by - ay));
            var pieces = Math.max(1, Math.ceil(L / (4 * cell)));
            var p, ts, te, sx, sy, ex, ey, i0, i1, j0, j1, ii, jj, dd;
            for (p = 0; p < pieces; p++) {
                ts = p / pieces; te = (p + 1) / pieces;
                sx = ax + (bx - ax) * ts; sy = ay + (by - ay) * ts;
                ex = ax + (bx - ax) * te; ey = ay + (by - ay) * te;
                i0 = Math.max(0, Math.floor((Math.min(sx, ex) - pad - x0) / cell));
                i1 = Math.min(nx - 1, Math.ceil((Math.max(sx, ex) + pad - x0) / cell));
                j0 = Math.max(0, Math.floor((Math.min(sy, ey) - pad - y0) / cell));
                j1 = Math.min(ny - 1, Math.ceil((Math.max(sy, ey) + pad - y0) / cell));
                for (jj = j0; jj <= j1; jj++) {
                    for (ii = i0; ii <= i1; ii++) {
                        dd = segDist(x0 + ii * cell, y0 + jj * cell, sx, sy, ex, ey);
                        if (dd < arr[jj * nx + ii]) arr[jj * nx + ii] = dd;
                    }
                }
            }
        }

        for (fi = 0; fi < shapes.fills.length; fi++) {
            for (pi = 0; pi < shapes.fills[fi].length; pi++) {
                poly = shapes.fills[fi][pi];
                np = poly.length / 2;
                if (np < 3) continue;
                for (q = 0; q < np; q++) {
                    m = (q + 1) % np;
                    bandSegment(poly[q * 2], poly[q * 2 + 1], poly[m * 2], poly[m * 2 + 1], 2 * cell, null);
                }
            }
        }
        var st, nseg, total, arc, segL, info;
        for (fi = 0; fi < shapes.strokes.length; fi++) {
            st = shapes.strokes[fi];
            np = st.pts.length / 2;
            nseg = np - 1 + (st.closed && np > 2 ? 1 : 0);
            total = 0;
            for (q = 0; q < nseg; q++) {
                m = (q + 1) % np;
                total += Math.sqrt(Math.pow(st.pts[m * 2] - st.pts[q * 2], 2) + Math.pow(st.pts[m * 2 + 1] - st.pts[q * 2 + 1], 2));
            }
            info = { hw: st.width / 2, arc0: 0, total: total };
            var pad = info.hw + reach + 2 * cell;
            if (nseg < 1) {
                bandSegment(st.pts[0], st.pts[1], st.pts[0], st.pts[1], pad, info);
                continue;
            }
            arc = 0;
            for (q = 0; q < nseg; q++) {
                m = (q + 1) % np;
                segL = Math.sqrt(Math.pow(st.pts[m * 2] - st.pts[q * 2], 2) + Math.pow(st.pts[m * 2 + 1] - st.pts[q * 2 + 1], 2));
                info.arc0 = arc;
                bandSegment(st.pts[q * 2], st.pts[q * 2 + 1], st.pts[m * 2], st.pts[m * 2 + 1], pad, info);
                arc += segL;
            }
        }
        progress(0.1);

        /* 1b. effect strength for a partial (focused) application */
        var wt = null;
        if (shapes.focus && shapes.focus.length) {
            var Ff = Math.max(P.falloff || 0, 2 * cell);
            var fdist = new Array(N);
            for (k = 0; k < N; k++) fdist[k] = INF;
            var fp, fn;
            for (fi = 0; fi < shapes.focus.length; fi++) {
                fp = shapes.focus[fi];
                fn = fp.length / 2;
                if (fn === 1) {
                    distBand(fdist, fp[0], fp[1], fp[0], fp[1], Ff);
                    continue;
                }
                for (q = 0; q < fn - 1; q++) {
                    distBand(fdist, fp[q * 2], fp[q * 2 + 1], fp[q * 2 + 2], fp[q * 2 + 3], Ff);
                }
            }
            wt = new Array(N);
            var wv;
            for (k = 0; k < N; k++) {
                wv = 1 - fdist[k] / Ff;
                wt[k] = wv <= 0 ? 0 : wv * wv * (3 - 2 * wv);
            }
            fdist = null;
        }

        /* 2. signed distance (pt, negative inside) */
        var dIn = edt2d(mask, 1, nx, ny);   // distance to nearest inside node
        var dOut = edt2d(mask, 0, nx, ny);  // distance to nearest outside node
        var dist = new Array(N), e, hasInside = false;
        for (k = 0; k < N; k++) {
            if (mask[k]) {
                hasInside = true;
                e = -(Math.sqrt(dOut[k]) - 0.5) * cell;
                if (band[k] < INF && -e <= 2.5 * cell) e = -band[k];
            } else {
                e = dIn[k] >= INF ? INF : (Math.sqrt(dIn[k]) - 0.5) * cell;
                if (band[k] < e) e = band[k];
            }
            dist[k] = e;
        }
        dIn = null; dOut = null; band = null;

        /* 3. local ink amount: thick areas and inner corners bleed more */
        var rD = Math.round(Math.max(2 * cell, 1.2 * B + 0.6 * MM * s) / cell);
        var dens = boxBlur(mask, nx, ny, rD);
        mask = null;
        progress(0.2);

        /* 4. noise channels */
        var seed = P.seed || 1;
        var nWarp = makeNoise(seed * 3 + 1);
        var nLowF = makeNoise(seed * 3 + 2);
        var nDet = makeNoise(seed * 3 + 3);

        var minP = 3 * cell;
        var pLow = Math.max(Math.max(6 * B, 4 * MM) * s, minP);
        var pBlot = Math.max(Math.max(2 * B, 1.5 * MM) * s, minP);
        var pWarp = Math.max(2.5 * MM * s, minP);
        var pRough = Math.max(0.7 * MM * s, minP);
        var pFiber = Math.max(1.4 * MM * s, 8 * cell);
        var pBristle = Math.max((1.6 - 1.3 * P.bristle) * MM * s, minP);
        var pGrain = Math.max(0.28 * MM * s, minP);
        var pRough2 = Math.max(pRough * 0.4, minP);
        var pAct = Math.max(Math.max(3 * B, 2.5 * MM) * s, minP);
        var pPool = Math.max(Math.max(4 * B, 3 * MM) * s, minP);
        var pDrop = Math.max(0.5 * MM * s, 4 * cell);
        var oRough = octavesFor(pRough, cell, 3);
        var oRough2 = octavesFor(pRough2, cell, 2);
        var oBlot = octavesFor(pBlot, cell, 2);
        var oBristle = octavesFor(pBristle, cell, 3);
        var oGrain = octavesFor(pGrain, cell, 2);

        // dry-brush direction for fills
        var ang = (P.angle || 0) * Math.PI / 180;
        var ca = Math.cos(ang), sa = Math.sin(ang);
        var tMin = INF, tMax = -INF, cx, cy, tt;
        for (q = 0; q < 4; q++) {
            cx = (q & 1) ? bb[2] : bb[0];
            cy = (q & 2) ? bb[3] : bb[1];
            tt = cx * ca + cy * sa;
            if (tt < tMin) tMin = tt;
            if (tt > tMax) tMax = tt;
        }
        var tSpan = Math.max(tMax - tMin, cell);
        var pDry = Math.max(tSpan / 2.5, minP);

        // paper fibre directions
        var fa = [], fc = [], fs = [];
        for (q = 0; q < 3; q++) {
            fa[q] = (seed * 0.61 + q * 1.047) % (2 * Math.PI);
            fc[q] = Math.cos(fa[q]);
            fs[q] = Math.sin(fa[q]);
        }

        // low-frequency channels on a coarse grid, contrast-normalised to [-1, 1]
        function lowF(n, a, b, oct) {
            var v = fbm(n, a, b, oct) * 1.8;
            return v > 1 ? 1 : (v < -1 ? -1 : v);
        }
        var cs = Math.floor(Math.min(pWarp, pLow) / (cell * 6));
        if (cs < 1) cs = 1;
        if (cs > 8) cs = 8;
        var cnx = Math.floor((nx - 1) / cs) + 2, cny = Math.floor((ny - 1) / cs) + 2;
        var CN = cnx * cny;
        var cWX = new Array(CN), cWY = new Array(CN), cHX = new Array(CN), cHY = new Array(CN);
        var cL1 = new Array(CN), cL2 = new Array(CN), cK = new Array(CN);
        var cAct = new Array(CN), cMix = new Array(CN), cPool = new Array(CN), cAng = new Array(CN);
        var nIrr = makeNoise(seed * 3 + 5);
        var gx, gy;
        for (j = 0; j < cny; j++) {
            gy = y0 + j * cs * cell;
            for (i = 0; i < cnx; i++) {
                gx = x0 + i * cs * cell;
                k = j * cnx + i;
                cWX[k] = fbm(nWarp, gx / pWarp, gy / pWarp, 2) * 1.5;
                cWY[k] = fbm(nWarp, gx / pWarp + 31.7, gy / pWarp - 12.3, 2) * 1.5;
                cHX[k] = fbm(nWarp, gx / (pWarp * 1.8) - 61.1, gy / (pWarp * 1.8) + 4.4, 2) * 1.5;
                cHY[k] = fbm(nWarp, gx / (pWarp * 1.8) + 18.2, gy / (pWarp * 1.8) + 77.5, 2) * 1.5;
                cL1[k] = lowF(nLowF, gx / pLow, gy / pLow, 3);
                cL2[k] = lowF(nLowF, gx / pLow - 53.1, gy / pLow + 27.9, 3);
                cK[k] = lowF(nLowF, (gx * ca + gy * sa) / pDry + 91.3, (-gx * sa + gy * ca) / pDry, 2);
                // local activity: calm stretches and busy stretches along the edge
                tt = 1 + I * 1.6 * lowF(nIrr, gx / pAct, gy / pAct, 2);
                cAct[k] = tt < 0.15 ? 0.15 : tt;
                // fine roughness only in some stretches (0 = coarse, 1 = fine)
                tt = (lowF(nIrr, gx / pAct - 23.9, gy / pAct + 41.7, 2) - 0.2) / 0.8;
                cMix[k] = tt > 0 ? I * tt : 0;
                // rare ink pools
                tt = (lowF(nIrr, gx / pPool + 66.6, gy / pPool - 5.2, 2) - 0.55) / 0.45;
                cPool[k] = tt > 0 ? tt * tt : 0;
                // local turn of the paper fibres
                cAng[k] = 3.2 * lowF(nIrr, gx / pAct + 12.4, gy / pAct + 88.8, 2);
            }
        }

        function sampleDist(fx, fy) {
            if (fx < 0) fx = 0; else if (fx > nx - 1.001) fx = nx - 1.001;
            if (fy < 0) fy = 0; else if (fy > ny - 1.001) fy = ny - 1.001;
            var ix = Math.floor(fx), iy = Math.floor(fy), tx = fx - ix, ty = fy - iy;
            var kk = iy * nx + ix;
            var a = dist[kk], b = dist[kk + 1], c = dist[kk + nx], d = dist[kk + nx + 1];
            if (a >= INF || b >= INF || c >= INF || d >= INF) return INF;
            return (a + (b - a) * tx) * (1 - ty) + (c + (d - c) * tx) * ty;
        }

        /* 5. ink fields */
        var C = 3 * cell;
        var core = new Array(N), halo = new Array(N), haloIn = new Array(N);
        var outLimit = reach + 2 * cell;
        var inLimit = warpAmp + roughAmp * 1.5 + 2 * cell;
        var edgeScale = 0.8 * MM * s;
        var Sk = pBristle * 2, Sg = pGrain * 1.5;
        var x, y, ci, cj, tx, ty, ck, w00, w10, w01, w11;
        var wx, wy, l1, l2, lk, dw, dwH, nr, nrH, fib, rr, u1, v1, wCore, cv, hv, hi, ink, blot, hT;
        var tn, ramp, dry, depth, b01, g01, kf, useStroke, wgt, base;
        var act, mix, pool, angOff, cA, over, drop;
        var progStep = Math.max(1, Math.floor(ny / 40));

        for (j = 0; j < ny; j++) {
            y = y0 + j * cell;
            cj = Math.floor(j / cs);
            ty = j / cs - cj;
            if (j % progStep === 0) progress(0.2 + 0.6 * j / ny);
            for (i = 0; i < nx; i++) {
                k = j * nx + i;
                e = dist[k];
                if (e > outLimit || i === 0 || j === 0 || i === nx - 1 || j === ny - 1) {
                    core[k] = -C;
                    halo[k] = -C;
                    haloIn[k] = -C;
                    continue;
                }
                // unaffected areas keep the original outline
                base = -e > C ? C : (-e < -C ? -C : -e);
                wgt = wt ? wt[k] : 1;
                if (wgt <= 0) {
                    core[k] = base;
                    halo[k] = base - 1.5 * cell;
                    haloIn[k] = base - 1.5 * cell;
                    continue;
                }
                x = x0 + i * cell;
                ci = Math.floor(i / cs);
                tx = i / cs - ci;
                ck = cj * cnx + ci;
                w00 = (1 - tx) * (1 - ty); w10 = tx * (1 - ty); w01 = (1 - tx) * ty; w11 = tx * ty;
                l1 = cL1[ck] * w00 + cL1[ck + 1] * w10 + cL1[ck + cnx] * w01 + cL1[ck + cnx + 1] * w11;
                l2 = cL2[ck] * w00 + cL2[ck + 1] * w10 + cL2[ck + cnx] * w01 + cL2[ck + cnx + 1] * w11;

                useStroke = hasStroke && sT[k] >= 0 && sBest[k] < INF;
                dry = 0;
                if (K > 0) {
                    lk = cK[ck] * w00 + cK[ck + 1] * w10 + cK[ck + cnx] * w01 + cK[ck + cnx + 1] * w11;
                    if (useStroke) {
                        tn = sT[k];
                    } else {
                        tn = ((x * ca + y * sa) - tMin) / tSpan;
                    }
                    if (tn < 0) tn = 0; else if (tn > 1) tn = 1;
                    ramp = tn < 0.1 ? 0 : (tn - 0.1) / 0.9;
                    ramp = ramp * ramp * (3 - 2 * ramp);
                    dry = K * (0.2 + 0.8 * ramp) * (0.8 + 0.3 * lk);
                    depth = e < 0 ? -e : 0;
                    dry *= 1 + 0.8 * Math.exp(-depth / edgeScale);
                }

                if (e < -inLimit) {
                    cv = C;
                    hv = C;
                    hi = C;
                } else {
                    act = cAct[ck] * w00 + cAct[ck + 1] * w10 + cAct[ck + cnx] * w01 + cAct[ck + cnx + 1] * w11;
                    mix = cMix[ck] * w00 + cMix[ck + 1] * w10 + cMix[ck + cnx] * w01 + cMix[ck + cnx + 1] * w11;
                    pool = cPool[ck] * w00 + cPool[ck + 1] * w10 + cPool[ck + cnx] * w01 + cPool[ck + cnx + 1] * w11;
                    angOff = cAng[ck] * w00 + cAng[ck + 1] * w10 + cAng[ck + cnx] * w01 + cAng[ck + cnx + 1] * w11;
                    wx = (cWX[ck] * w00 + cWX[ck + 1] * w10 + cWX[ck + cnx] * w01 + cWX[ck + cnx + 1] * w11) * warpAmp * act / ACT_MAX;
                    wy = (cWY[ck] * w00 + cWY[ck + 1] * w10 + cWY[ck + cnx] * w01 + cWY[ck + cnx + 1] * w11) * warpAmp * act / ACT_MAX;
                    dw = sampleDist(i + wx / cell, j + wy / cell);
                    if (dw >= INF) {
                        core[k] = -C;
                        halo[k] = -C;
                        haloIn[k] = -C;
                        continue;
                    }
                    ink = 0.25 + 1.3 * dens[k];
                    if (ink > INK_MAX) ink = INK_MAX;
                    nr = 0;
                    if (R > 0) {
                        // blend a coarse and a fine roughness so the grain of the edge varies
                        nr = fbm(nDet, x / pRough, y / pRough, oRough) * (1 - mix) +
                            fbm(nIrr, x / pRough2 - 9.4, y / pRough2 + 3.8, oRough2) * mix * 1.2;
                        nr *= act / ACT_MAX;
                    }
                    fib = 0;
                    if (F > 0) {
                        for (q = 0; q < 3; q++) {
                            // locally one or two fibre directions dominate
                            cA = 0.35 + 0.65 * Math.cos(angOff + q * 2.094);
                            if (cA < 0) cA = 0;
                            cA = 1 - I * (1 - cA);
                            if (cA <= 0.02) continue;
                            u1 = (x * fc[q] + y * fs[q]) / pFiber + 0.9 * l2;
                            v1 = (-x * fs[q] + y * fc[q]) / (pFiber * 5);
                            rr = 1 - Math.abs(nDet(u1 + 71.3 * (q + 1), v1 - 18.9 * q)) * 1.5;
                            if (rr > 0) {
                                rr = rr * rr * rr * cA;
                                if (rr > fib) fib = rr;
                            }
                        }
                        fib *= (0.7 + 0.3 * l1) * act / ACT_MAX;
                    }
                    wCore = B * ink * (0.6 + 0.55 * U * l1) * (1 - 0.6 * (dry > 1 ? 1 : dry));
                    wCore += poolAmp * ink * pool;
                    cv = -dw + wCore + fiberAmp * 0.6 * fib + roughAmp * nr;
                    // stray droplets just outside the edge
                    drop = -C;
                    if (dropReach > 0) {
                        over = dw - wCore;
                        if (over > 0 && over < dropReach) {
                            tt = 0.5 + 0.7 * nIrr(x / pDrop + 51.3, y / pDrop - 17.7);
                            drop = (tt - (1 - 0.11 * I)) * pDrop * 2.5 - over * 0.12 * (1 - dry);
                            if (drop > cv) cv = drop;
                        }
                    }
                    if (Hh > 0) {
                        wx = (cHX[ck] * w00 + cHX[ck + 1] * w10 + cHX[ck + cnx] * w01 + cHX[ck + cnx + 1] * w11) * warpH;
                        wy = (cHY[ck] * w00 + cHY[ck + 1] * w10 + cHY[ck + cnx] * w01 + cHY[ck + cnx + 1] * w11) * warpH;
                        dwH = sampleDist(i + wx / cell, j + wy / cell);
                        if (dwH >= INF) dwH = dw;
                        blot = fbm(nLowF, x / pBlot + 7.7, y / pBlot - 3.3, oBlot) * 1.6;
                        nrH = R > 0 ? fbm(nDet, x / pRough + 40.3, y / pRough - 40.9, oRough) * act / ACT_MAX : 0;
                        hT = haloW * ink * (0.45 + 1.0 * U * l2 + 0.7 * U * blot);
                        if (hT < 0) hT = 0;
                        hv = -dwH + wCore + hT + fiberAmp * fib + roughAmp * 1.5 * nrH - dry * B * 1.5;
                        hi = -dwH + wCore + hT * 0.45 + fiberAmp * 0.6 * fib + roughAmp * 1.5 * nrH - dry * B * 1.5;
                        if (drop > -C) {
                            tt = drop + 0.12 * MM * s;
                            if (tt > hv) hv = tt;
                            if (tt > hi) hi = tt;
                        }
                    } else {
                        hv = -C;
                        hi = -C;
                    }
                }

                if (K > 0) {
                    if (useStroke) {
                        u1 = sOff[k] / pBristle;
                        v1 = sArc[k] / (pBristle * 14);
                    } else {
                        u1 = (-x * sa + y * ca) / pBristle;
                        v1 = (x * ca + y * sa) / (pBristle * 18);
                    }
                    // bristles wander a little instead of running perfectly parallel
                    u1 += 0.6 * nDet(v1 * 0.7 + 3.3, u1 * 0.15 - 8.1);
                    b01 = 0.5 + 0.85 * fbm(nDet, u1 + 13.7, v1 + 5.1, oBristle);
                    kf = (b01 - dry) * Sk;
                    if (kf < cv) cv = kf;
                    kf = (b01 - dry * 0.8) * Sk;
                    if (kf < hv) hv = kf;
                    if (kf < hi) hi = kf;
                }
                if (G > 0) {
                    g01 = 0.5 + 0.7 * fbm(nDet, x / pGrain - 37.7, y / pGrain + 81.2, oGrain);
                    kf = (g01 - G * 0.42 * (0.75 - 0.45 * l1)) * Sg;
                    if (kf < cv) cv = kf;
                }

                if (wgt < 1) {
                    cv = base + wgt * ((cv > C ? C : cv) - base);
                    hv = base - 1.5 * cell + wgt * ((hv > C ? C : hv) - base + 1.5 * cell);
                    hi = base - 1.5 * cell + wgt * ((hi > C ? C : hi) - base + 1.5 * cell);
                }
                core[k] = cv > C ? C : (cv < -C ? -C : cv);
                halo[k] = hv > C ? C : (hv < -C ? -C : hv);
                haloIn[k] = hi > C ? C : (hi < -C ? -C : hi);
            }
        }
        dist = null;
        progress(0.8);

        /* 6. contours */
        var minIsland = 1.5 * cell * cell, minHole = 2.5 * cell * cell;
        var tol = 0.12 * cell;
        function toLoops(field) {
            var raw = marchContours(field, nx, ny), out = [], r, p, w, a;
            for (r = 0; r < raw.length; r++) {
                p = raw[r];
                w = new Array(p.length);
                for (q = 0; q < p.length; q += 2) {
                    w[q] = x0 + p[q] * cell;
                    w[q + 1] = y0 + p[q + 1] * cell;
                }
                a = polyArea(w);
                if (a >= 0 ? a < minIsland : -a < minHole) continue;
                out.push(simplifyClosed(w, tol));
            }
            return out;
        }
        var result = {
            core: hasInside || B > 0 ? toLoops(core) : [],
            halo: Hh > 0 ? toLoops(halo) : [],
            haloIn: Hh > 0 ? toLoops(haloIn) : [],
            cell: cell,
            grid: [nx, ny]
        };
        progress(1);
        return result;
    }

    return { generate: generate, MM: MM };
})();
