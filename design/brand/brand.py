import json, math, re
d = json.load(open('tag.json'))
R = lambda s: re.sub(r'-?\d+\.\d+', lambda m: str(round(float(m.group()))), s)
for p in d['parts']:
    p['d'] = R(p['d']); p['strokes'] = [R(s) for s in p['strokes']]
parts = d['parts']
bx, by, bw, bh = d['box']; bw += 30

def plen(s):
    pts = [tuple(map(float, q.split())) for q in re.split('[ML]', s) if q.strip()]
    return sum(math.dist(pts[i], pts[i+1]) for i in range(len(pts)-1)) or 1

letters = [p for p in parts if p['name'] != 'pin']
total = sum(plen(s) for p in letters for s in p['strokes'])
speed = total / 1.35; t = 0.5
masks, inks = [], []
for i, p in enumerate(letters):
    ws = []
    for s in p['strokes']:
        dur = max(plen(s) / speed, 0.012)
        ws.append(f'<path class="w" pathLength="1" d="{s}" stroke-width="{p["w"]:.0f}" style="--d:{t:.2f}s;--t:{dur:.3f}s"/>')
        t += dur
    if p['name'] in ('ho', 'no', 'ai', 'so', 'do'): t += 0.03
    masks.append(f'<mask id="tm{i}" maskUnits="userSpaceOnUse" x="{bx-40}" y="{by-40}" width="{bw+80}" height="{bh+80}">{"".join(ws)}</mask>')
    inks.append(f'<path d="{p["d"]}" mask="url(#tm{i})"/>')
write_end = t
pin = [p for p in parts if p['name'] == 'pin'][0]
allp = ''.join(f'<path d="{p["d"]}"/>' for p in letters)
dashes = d['dashes']
dash_ink = ''.join(f'<path d="{s}" style="--d:{write_end + 0.2 + k*0.06:.2f}s"/>' for k, s in enumerate(dashes))
dash_sh = ''.join(f'<path d="{s}"/>' for s in dashes)
pin_at = write_end + 0.2 + len(dashes) * 0.06 + 0.04
splash_svg = (f'<svg class="tag" viewBox="{bx} {by} {bw} {bh}" role="img" aria-label="ຫຼິ່ນໃສດີ Linshdee">'
  f'<defs>{"".join(masks)}</defs>'
  f'<g class="tag-sh" style="--d:{write_end - 0.1:.2f}s">{allp}<g class="tag-dl">{dash_sh}</g><path d="{pin["d"]}"/></g>'
  f'<g class="tag-ink">{"".join(inks)}</g>'
  f'<g class="tag-dl tag-dash">{dash_ink}</g>'
  f'<g class="tag-pin" style="--d:{pin_at:.2f}s"><path d="{pin["d"]}"/></g></svg>')
open('splash-svg.txt', 'w').write(splash_svg)

def ext(ps):
    xs, ys = [], []
    for p in ps:
        n = [float(v) for v in re.findall(r'-?\d+\.?\d*', p['d'])]
        xs += n[0::2]; ys += n[1::2]
    return min(xs), min(ys), max(xs), max(ys)

# header logo: letters only, as standalone SVG files
small = [p for p in parts if p['name'] not in ('swoosh', 'pin')]
x0, y0, x1, y1 = ext(small)
vb = f'{x0-6:.0f} {y0-6:.0f} {x1-x0+24:.0f} {y1-y0+26:.0f}'
sp = ''.join(f'<path d="{p["d"]}"/>' for p in small)
for name, fg, sh in [('night', '#F5F1E8', '#FF8361'), ('day', '#2A2419', '#F27A57')]:
    open(f'/home/claude/muan/assets/tag-{name}.svg', 'w').write(
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{vb}"><g fill="{sh}" transform="translate(9 11)">{sp}</g><g fill="{fg}">{sp}</g></svg>\n')
print('header aspect', round((x1-x0+24)/(y1-y0+26), 3))

# full static tag (letters + underline + route + pin), for the share card and native splash
full = [p for p in parts]
fx0, fy0, fx1, fy1 = ext(full)
fvb = f'{fx0-10:.0f} {fy0-10:.0f} {fx1-fx0+40:.0f} {fy1-fy0+40:.0f}'
fp = ''.join(f'<path d="{p["d"]}"/>' for p in full)
fd = ''.join(f'<path d="{s}"/>' for s in dashes)
for name, fg, sh in [('night', '#F5F1E8', '#FF8361'), ('day', '#2A2419', '#F27A57')]:
    open(f'tagfull-{name}.svg', 'w').write(
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{fvb}"><g transform="translate(11 13)" fill="{sh}">{fp}<g fill="none" stroke="{sh}" stroke-width="16" stroke-linecap="round">{fd}</g></g>'
        f'<g fill="{fg}">{fp}</g><g fill="none" stroke="{fg}" stroke-width="16" stroke-linecap="round">{fd}</g></svg>\n')

# icon: coral pin with the ຫ tag inside
ho = [p for p in parts if p['name'] in ('ho', 'lo_sub')]
hx0, hy0, hx1, hy1 = ext(ho)
hw, hh = hx1 - hx0, hy1 - hy0
sc = 46 / max(hw, hh)
hp = ''.join(f'<path d="{p["d"]}"/>' for p in ho)
inner = (f'<g transform="translate({50 - hw*sc/2:.2f} {44 - hh*sc/2:.2f}) scale({sc:.4f}) translate({-hx0:.0f} {-hy0:.0f})">'
         f'<g fill="#141215" transform="translate(7 8)">{hp}</g><g fill="#F5F1E8">{hp}</g></g>')
PIN = 'M50 9C30.7 9 16 23.3 16 41.5C16 62 38 79 50 92C62 79 84 62 84 41.5C84 23.3 69.3 9 50 9Z'
open('/home/claude/muan/assets/logo.svg', 'w').write(
    f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" rx="22" fill="#141215"/><path d="{PIN}" fill="#FF8361"/>{inner}</svg>\n')
# foreground-only version (Android adaptive icon: pin on transparent)
open('icon-fg.svg', 'w').write(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><path d="{PIN}" fill="#FF8361"/>{inner}</svg>\n')
json.dump({'write_end': write_end, 'pin_at': pin_at}, open('timing.json', 'w'))
print('splash svg bytes', len(splash_svg), 'write', round(write_end, 2), 'pin', round(pin_at, 2))
