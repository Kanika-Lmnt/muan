import numpy as np, cv2, json, potrace
from skimage.morphology import skeletonize

m = cv2.imread('cream.png', 0) > 127
lab = np.load('lab.npy')
H, W = m.shape
# component ids from the analysis
ORDER = [('ho',7),('lo_sub',9),('i',4),('tone',1),('no',8),('ai',2),('so',5),('do',6),('ii',3),('swoosh',11)]
DASHES = [13,14,15,16,12]; PIN = 10

def comp(i): return (lab == i) & m

parts = {}
for name, i in ORDER:
    b = comp(i).astype(np.uint8)
    if name in ('i', 'tone', 'ii'):        # lighter marks on top
        b = cv2.erode(b, np.ones((5,5), np.uint8))
    if name == 'swoosh':                   # thinner underline
        b = cv2.erode(b, np.ones((5,5), np.uint8))
    parts[name] = b.astype(bool)

# pin: move right and a touch down so it has room from the ດ tail
pin = comp(PIN).astype(np.uint8)
M = np.float32([[1,0,70],[0,1,10]])
parts['pin'] = cv2.warpAffine(pin, M, (W, H)).astype(bool)
ys, xs = np.nonzero(parts['pin']); pin_box = (xs.min(), ys.min(), xs.max(), ys.max())
print('pin box', pin_box)

def to_path(b):
    bm = potrace.Bitmap(~b.astype(bool))
    plist = bm.trace(turdsize=20, alphamax=1.0, opticurve=True, opttolerance=0.3)
    d = []
    for curve in plist:
        s = curve.start_point
        d.append(f'M{s.x:.1f} {s.y:.1f}')
        for seg in curve.segments:
            if seg.is_corner:
                d.append(f'L{seg.c.x:.1f} {seg.c.y:.1f}L{seg.end_point.x:.1f} {seg.end_point.y:.1f}')
            else:
                d.append(f'C{seg.c1.x:.1f} {seg.c1.y:.1f} {seg.c2.x:.1f} {seg.c2.y:.1f} {seg.end_point.x:.1f} {seg.end_point.y:.1f}')
        d.append('Z')
    return ''.join(d)

# skeleton strokes for the "write it" reveal
NB = [(-1,-1),(-1,0),(-1,1),(0,-1),(0,1),(1,-1),(1,0),(1,1)]
def strokes(b):
    sk = skeletonize(b)
    pts = set(zip(*np.nonzero(sk)))
    def nbrs(p): return [(p[0]+dy, p[1]+dx) for dy, dx in NB if (p[0]+dy, p[1]+dx) in pts]
    deg = {p: len(nbrs(p)) for p in pts}
    nodes = {p for p in pts if deg[p] != 2}
    seen_edges = set(); branches = []
    for n in nodes:
        for q in nbrs(n):
            if (n, q) in seen_edges: continue
            path = [n, q]; seen_edges.add((n, q)); seen_edges.add((q, n))
            prev, cur = n, q
            while cur not in nodes:
                nx = [r for r in nbrs(cur) if r != prev and (cur, r) not in seen_edges]
                if not nx: break
                nxt = nx[0]; seen_edges.add((cur, nxt)); seen_edges.add((nxt, cur))
                path.append(nxt); prev, cur = cur, nxt
            branches.append(path)
    if not branches and pts:  # a closed loop with no nodes
        p0 = min(pts, key=lambda p: p[1]); path = [p0]; prev = None; cur = p0
        while True:
            nx = [r for r in nbrs(cur) if r != prev and r not in path[-3:]]
            if not nx or (len(path) > 3 and nx[0] == p0): break
            prev, cur = cur, nx[0]; path.append(cur)
            if len(path) > 5000: break
        branches = [path]
    branches = [b for b in branches if len(b) > 6]
    # order: start from the leftmost end, then nearest next branch
    out = []; cur = None
    rest = branches[:]
    while rest:
        if cur is None:
            orig = min(rest, key=lambda br: min(br[0][1], br[-1][1])); best = orig
            if best[-1][1] < best[0][1]: best = best[::-1]
        else:
            def dist(br): return min(np.hypot(br[0][0]-cur[0], br[0][1]-cur[1]), np.hypot(br[-1][0]-cur[0], br[-1][1]-cur[1]))
            orig = min(rest, key=dist); best = orig
            if np.hypot(best[-1][0]-cur[0], best[-1][1]-cur[1]) < np.hypot(best[0][0]-cur[0], best[0][1]-cur[1]): best = best[::-1]
        rest.remove(orig); out.append(best); cur = best[-1]
    res = []
    for br in out:
        pp = np.array([(x, y) for y, x in br], np.float32)
        ap = cv2.approxPolyDP(pp.reshape(-1,1,2), 1.5, False).reshape(-1,2)
        res.append('M' + 'L'.join(f'{x:.0f} {y:.0f}' for x, y in ap))
    return res

data = {'W': W, 'H': H, 'parts': []}
for name in [n for n,_ in ORDER] + ['pin']:
    b = parts[name]
    dt = cv2.distanceTransform(b.astype(np.uint8), cv2.DIST_L2, 5)
    data['parts'].append({'name': name, 'd': to_path(b), 'strokes': strokes(b), 'w': float(dt.max()*2 + 8)})

# even dashes from the swoosh end to the pin
sw = parts['swoosh']; ys, xs = np.nonzero(sw)
end_x = xs.max(); end_y = ys[xs >= end_x - 3].mean()
px0, py0, px1, py1 = pin_box
tip = ((px0 + px1) / 2, py1)
start = (end_x + 24, end_y + 2)
dashes = []
n = 6
for k in range(n):
    t0 = (k + 0.15) / n; t1 = (k + 0.65) / n
    def pt(t):
        x = start[0] + (tip[0] - 14 - start[0]) * t
        y = start[1] + (tip[1] - 6 - start[1]) * t - 10 * np.sin(np.pi * t)
        return x, y
    (xa, ya), (xb, yb) = pt(t0), pt(t1)
    dashes.append(f'M{xa:.0f} {ya:.0f}L{xb:.0f} {yb:.0f}')
data['dashes'] = dashes
# tight bounding box of everything (plus shadow)
allm = np.zeros_like(m)
for p in parts.values(): allm |= p
ys, xs = np.nonzero(allm)
data['box'] = [int(xs.min()) - 20, int(ys.min()) - 20, int(xs.max() - xs.min()) + 60, int(ys.max() - ys.min()) + 60]
json.dump(data, open('tag.json', 'w'))
print('box', data['box'], [ (p['name'], len(p['strokes']), round(p['w'])) for p in data['parts']])
