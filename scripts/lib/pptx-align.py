"""Alignment audit and settle for an existing deck, and a slide-by-slide change summary.

Polish means the near-misses are gone: peers in a row share a top edge, peers in a column a left
edge, same-size panels one size, near-equal gaps are equal. This finds those near-misses, fixes the
ones geometry alone decides, and lists the rest for the reviewer. Geometry only: no wording, no
object added, removed or reordered. Only the place and size tags of moved shapes, and of connectors
attached to them, are rewritten; every other byte of the package is kept. Python standard library only."""
import collections
import hashlib
import importlib.util
import io
import json
import math
import re
import sys
import xml.etree.ElementTree as E
import xml.parsers.expat
import zipfile
from pathlib import Path

sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location('pptx_tools', Path(__file__).with_name('pptx_tools.py'))
tools = importlib.util.module_from_spec(spec)
spec.loader.exec_module(tools)
PT = 12700
RID_SPACE = tools.NS['r']
EDITOR_MARKS = ('dirty', 'err', 'smtClean')  # What an editor notes on a run for its own use.
TAG = re.compile(rb'<(?:"[^"]*"|\x27[^\x27]*\x27|[^\x27">])*>')
KINDS = dict(sp='shape', pic='picture', graphicFrame='object', cxnSp='connector')
FILLS = ('solidFill', 'gradFill', 'blipFill', 'pattFill', 'grpFill')
PLAIN = ('rect', 'roundRect', 'round1Rect', 'round2SameRect', 'snip1Rect')


def shapes(data, placed=True):
    """Every drawn shape, picture, table, chart and connector on a slide, with its place in slide space and how its text sits.
    A placeholder that takes its place from the layout is left out, unless placed is False."""
    parser = xml.parsers.expat.ParserCreate(namespace_separator='}')
    stack, groups, found, state = [], [], [], dict(shape=None)

    def start(name, attrs):
        local = name.rsplit('}', 1)[-1]
        stack.append(local)
        index = parser.CurrentByteIndex
        shape = state['shape']
        if local == 'grpSp' and 'spTree' in stack:
            groups.append(dict(depth=len(stack)))
        elif local in KINDS and 'spTree' in stack and shape is None:
            state['shape'] = dict(kind=local, what=KINDS[local], id=None, depth=len(stack), start=index, text='', words='', alt={}, refs=[], sizes=[], fill=None, flip=(False, False), ends={},
                                  style_fill=False, plain=False, look=[], rot=0, anchor='t', insets=None, body=False,
                                  frames=[dict(g) for g in groups])
        elif shape is None and groups and len(stack) >= 3 and stack[-2] == 'xfrm' and stack[-3] == 'grpSpPr':
            if local in ('off', 'chOff'):
                groups[-1][local] = (int(attrs['x']), int(attrs['y']))
            elif local in ('ext', 'chExt'):
                groups[-1][local] = (int(attrs['cx']), int(attrs['cy']))
        if shape is None:
            return
        parent = stack[-2] if len(stack) > 1 else ''
        # What the shape looks like apart from where it is and what it says, whatever the XML's spelling. Relationship IDs
        # mean nothing by themselves: what they point at is kept apart, to be compared by content.
        refs = [v for k, v in attrs.items() if k.startswith(RID_SPACE + '}')]
        if local in ('hlinkClick', 'hlinkHover'):
            shape['refs'].append(('link', refs + [attrs.get('action', '')]))
        elif refs:
            shape['refs'].append((dict(blip='picture', svgBlip='picture', chart='chart').get(local, 'embedded object'), refs))
        if local == 'cNvPr' and shape['id'] is None:
            shape['alt'] = {k: v for k, v in attrs.items() if k in ('descr', 'title') and v}
            attrs = {k: v for k, v in attrs.items() if k not in ('descr', 'title')}
        if local == 'rPr':
            attrs = {k: v for k, v in attrs.items() if k not in EDITOR_MARKS}
        if not (local == 'rPr' and not attrs) and not (local in ('off', 'ext') and parent == 'xfrm') and local not in ('hlinkClick', 'hlinkHover', 'br'):
            shape['look'].append((local, tuple(sorted((k, v) for k, v in attrs.items() if not k.startswith(RID_SPACE + '}')))))
        if parent == 'graphicData' and local in ('tbl', 'chart'):
            shape['what'] = dict(tbl='table', chart='chart')[local]
        if local == 'cNvPr' and shape['id'] is None:
            shape['id'] = attrs.get('id')
            shape['name'] = attrs.get('name', '')
        elif local == 'xfrm' and parent in ('spPr', 'graphicFrame'):
            shape['rot'] = int(attrs.get('rot', '0'))
            shape['flip'] = tuple(attrs.get(k) in ('1', 'true') for k in ('flipH', 'flipV'))
            shape['xfrm_span'] = (index, TAG.match(data, index).end())
        elif local in ('stCxn', 'endCxn') and parent == 'cNvCxnSpPr':
            shape['ends'][local] = attrs.get('id')
        elif local in ('off', 'ext') and parent == 'xfrm' and len(stack) >= 3 and stack[-3] in ('spPr', 'graphicFrame'):
            match = TAG.match(data, index)
            shape[local] = (int(attrs['x']), int(attrs['y'])) if local == 'off' else (int(attrs['cx']), int(attrs['cy']))
            shape[local + '_span'] = (index, match.end())
        elif parent == 'spPr' and local in FILLS:
            shape['fill'] = True
        elif parent == 'spPr' and local == 'noFill':
            shape['fill'] = False
        elif parent == 'spPr' and local == 'prstGeom':
            shape['plain'] = attrs.get('prst') in PLAIN
        elif local == 'fillRef' and parent == 'style':
            shape['style_fill'] = attrs.get('idx', '0') != '0'
        elif local == 'bodyPr' and parent == 'txBody':
            shape['body'] = True
            shape['anchor'] = attrs.get('anchor', 't')
            shape['insets'] = tuple(attrs.get(k) for k in ('tIns', 'bIns', 'lIns', 'rIns'))
        elif local in ('rPr', 'defRPr', 'endParaRPr') and attrs.get('sz'):
            shape['sizes'].append(int(attrs['sz']))
        if local == 'br':
            shape['words'] += '\v'
        elif local == 'fld':
            shape['number'] = attrs.get('type') == 'slidenum'

    def chars(text):
        # A slide number changes with its slide's position, not with an edit.
        if state['shape'] is not None and stack and stack[-1] == 't' and not (stack[-2] == 'fld' and state['shape'].get('number')):
            state['shape']['text'] += text
            state['shape']['words'] += text

    def end(name):
        local = name.rsplit('}', 1)[-1]
        shape = state['shape']
        if shape is not None and local in ('p', 'tc'):
            shape['words'] += '\n' if local == 'p' else '\t'
        if shape is not None and local == shape['kind'] and len(stack) == shape['depth']:
            close = TAG.match(data, parser.CurrentByteIndex)
            shape['end'] = close.end() if close else parser.CurrentByteIndex
            state['shape'] = None
            whole = 'off' in shape and 'ext' in shape and all(k in f for f in shape['frames'] for k in ('off', 'ext', 'chOff', 'chExt'))
            if shape['id'] and (whole or not placed):
                shape['placed'] = whole
                found.append(shape)
        elif local == 'grpSp' and groups and groups[-1]['depth'] == len(stack):
            groups.pop()
        stack.pop()

    parser.StartElementHandler, parser.EndElementHandler, parser.CharacterDataHandler = start, end, chars
    parser.Parse(data, True)
    for shape in found:
        shape['text'] = shape['text'].strip()
        if not shape['placed']:
            continue
        x, y = shape['off']
        w, h = shape['ext']
        sx = sy = 1.0
        for frame in reversed(shape['frames']):
            fx = frame['ext'][0] / frame['chExt'][0] if frame['chExt'][0] else 1.0
            fy = frame['ext'][1] / frame['chExt'][1] if frame['chExt'][1] else 1.0
            x, y = frame['off'][0] + (x - frame['chOff'][0]) * fx, frame['off'][1] + (y - frame['chOff'][1]) * fy
            w, h, sx, sy = w * fx, h * fy, sx * fx, sy * fy
        shape.update(x=x / PT, y=y / PT, w=w / PT, h=h / PT, sx=sx, sy=sy,
                     filled=shape['kind'] == 'pic' or (shape['fill'] if shape['fill'] is not None else shape['style_fill']))
        shape['first'] = dict(x=shape['x'], y=shape['y'], w=shape['w'], h=shape['h'], flip=shape['flip'])
    return found


def similar(a, b, tolerance=0.06):
    return (a['kind'] == b['kind'] and abs(a['w'] - b['w']) <= tolerance * max(a['w'], b['w']) + 1
            and abs(a['h'] - b['h']) <= tolerance * max(a['h'], b['h']) + 1)


def peer_groups(items, axis):
    key, order = ('y', 'x') if axis == 'row' else ('x', 'y')
    seen, result = set(), []
    for a in sorted(items, key=lambda s: -s['w'] * s['h']):
        if a['id'] in seen:
            continue
        group = [b for b in items if b['id'] not in seen and similar(a, b) and abs(a[key] - b[key]) <= 10]
        if len(group) >= 2:
            group.sort(key=lambda s: s[order])
            result.append(group)
            seen.update(s['id'] for s in group)
    return result


def common(values, others):
    """The value most members already have; on a tie, the one other shapes on the slide also use."""
    rounded = [round(v, 1) for v in values]
    counts = collections.Counter(rounded).most_common()
    if len(counts) > 1 and counts[0][1] == counts[1][1]:
        return max(set(rounded), key=lambda v: (sum(1 for o in others if abs(o - v) < 0.25), -rounded.index(v)))
    return counts[0][0]


def inside(child, holder):
    return (child is not holder and child['w'] * child['h'] < holder['w'] * holder['h']
            and child['x'] >= holder['x'] - 1 and child['y'] >= holder['y'] - 1
            and child['x'] + child['w'] <= holder['x'] + holder['w'] + 1 and child['y'] + child['h'] <= holder['y'] + holder['h'] + 1)


def label(s):
    return repr(s['text'][:32]) if s['text'] and s['kind'] == 'sp' else s['what'] + ' ' + s['id']


def overlap(a, b):
    """The shared area of two shapes; a touch of half a point is none."""
    w, h = (min(a[p] + a[d], b[p] + b[d]) - max(a[p], b[p]) for p, d in (('x', 'w'), ('y', 'h')))
    return w * h if w > 0.5 and h > 0.5 else 0


def reattach(items):
    """Keep the attached ends of connectors on the shapes that moved or grew; a free end stays where its slide has it."""
    by_id = {s['id']: s for s in items if s['kind'] != 'cxnSp'}
    for s in items:
        holders = [by_id.get(s['ends'].get(k)) for k in ('stCxn', 'endCxn')]
        if s['kind'] != 'cxnSp' or not any(holders):
            continue
        # Both ends in the space the file writes them in: the corners of the box, flipped, then turned about its centre.
        first, (w, h), angle = s['first'], s['ext'], math.radians(s['rot'] / 60000)
        cos, sin = math.cos(angle), math.sin(angle)
        centre, sign = (s['off'][0] + w / 2, s['off'][1] + h / 2), [-1 if f else 1 for f in s['flip']]
        half = (w / 2 * sign[0], h / 2 * sign[1])
        turned = (half[0] * cos - half[1] * sin, half[0] * sin + half[1] * cos)
        ends = []
        for holder, side in zip(holders, (-1, 1)):
            point = []
            for i, (place, size, scale) in enumerate((('x', 'w', s['sx']), ('y', 'h', s['sy']))):
                was = centre[i] + side * turned[i]
                at = first[place] + (was - s['off'][i]) * scale / PT
                if holder:
                    old = holder['first']
                    now = holder[place] + (at - old[place]) * (holder[size] / old[size] if old[size] else 1)
                else:
                    now = at + s[place] - first[place]
                point.append(was + (now - at) * PT / scale)
            ends.append(point)
        moved = [ends[1][i] - ends[0][i] for i in (0, 1)]
        local = (moved[0] * cos + moved[1] * sin, moved[1] * cos - moved[0] * sin)
        size = [abs(v) if abs(v) > 1 else 0 for v in local]
        place = [(ends[0][i] + ends[1][i]) / 2 - size[i] / 2 for i in (0, 1)]
        s['flip'] = tuple(v < 0 if size[i] else s['flip'][i] for i, v in enumerate(local))
        s.update(x=first['x'] + (place[0] - s['off'][0]) * s['sx'] / PT, y=first['y'] + (place[1] - s['off'][1]) * s['sy'] / PT,
                 w=first['w'] + (size[0] - w) * s['sx'] / PT, h=first['h'] + (size[1] - h) * s['sy'] / PT)


def spread(group, key):
    return max(s[key] for s in group) - min(s[key] for s in group)


def settle(items, width, height):
    """Move and size shapes in place (points, slide space). Returns the fixes made and what is left to a reviewer."""
    k = 960 / width  # thresholds were tuned on a 960 pt wide canvas
    fixes, review, held = [], [], {}

    def header(s):
        return s['kind'] == 'sp' and bool(s['text']) and s['y'] * k < 112 and s['w'] * k > 450 and max(s['sizes'] or [0]) * k >= 1700

    def peer(s):
        # Smaller shapes are icon parts and badges: they only move with what holds them. So do tables, charts and connectors.
        return (s['kind'] in ('sp', 'pic') and not header(s) and s['rot'] % 21600000 == 0 and s['y'] < 0.935 * height and min(s['w'], s['h']) * k >= 30
                and 0 <= s['x'] <= width)

    def blocked(s, why, settled=(), **place):
        """A shape this change would push onto another, or further onto one of its own size: deliberate until a person says otherwise."""
        for o in items:
            if o is s or o in settled or not (peer(o) or o['kind'] == 'graphicFrame') or inside(o, s) or inside(s, o):
                continue
            was, now = overlap(s, o), overlap({**s, **place}, o)
            if now > was + 0.5 and (not was or similar(s, o)):
                held.setdefault((s['id'], o['id']), dict(objects=[s['id'], o['id']], note=(
                    f'{label(s)} was left where it is: with its {why} it would cover {"more of " if was else ""}{label(o)}. Move it by hand if the offset is not deliberate.')))
                return True
        return False

    def move(s, dx, dy, why, settled=()):
        if blocked(s, why, settled, x=s['x'] + dx, y=s['y'] + dy):
            return
        carried = [c for c in items if inside(c, s)]
        for c in [s] + carried:
            c['x'] += dx
            c['y'] += dy
        fixes.append(dict(object=s['id'], text=s['text'][:40], change=why, carried=len(carried), dx=round(dx, 1), dy=round(dy, 1)))

    for _ in range(4):
        before = len(fixes)
        held.clear()
        peers = [s for s in items if peer(s)]
        for axis in ('row', 'col'):
            key, size, order, across = ('y', 'h', 'x', 'w') if axis == 'row' else ('x', 'w', 'y', 'h')
            for group in peer_groups(peers, axis):
                if group[0]['kind'] == 'pic' and (spread(group, 'w') > 0.3 or spread(group, 'h') > 0.3):
                    continue  # different artwork is centred by eye
                # Unfilled text is seen where its words sit, not where its box is. Top-anchored boxes with the same
                # insets start their first line at the box top; centred or bottom-anchored text depends on its lines.
                loose = [s for s in group if s['kind'] == 'sp' and s['text'] and not s['filled']]
                if loose and (any(s['anchor'] != 't' for s in loose) or len({s['insets'] for s in loose}) > 1):
                    continue
                goal = common([s[key] for s in group], [o[key] for o in peers if o not in group])
                twins = spread(group, 'w') <= 0.5 and spread(group, 'h') <= 0.5
                for s in group:
                    d = goal - s[key]
                    if 0.25 < abs(d) <= 10 / k and (twins or min(s['w'], s['h']) * k >= 80):
                        move(s, d if axis == 'col' else 0, d if axis == 'row' else 0,
                             ('top' if axis == 'row' else 'left') + ' edge matched to its ' + ('row' if axis == 'row' else 'column'))
                # Only visible plain panels are resized, and only by a hair: text boxes and artwork keep their size.
                if all(s['kind'] == 'sp' and s['plain'] and s['filled'] and s[size] * k >= 80 for s in group):
                    goal = common([s[size] for s in group], [o[size] for o in peers if o not in group])
                    for s in group:
                        d = goal - s[size]
                        change = ('height' if axis == 'row' else 'width') + ' matched to its ' + ('row' if axis == 'row' else 'column')
                        if 0.25 < abs(d) <= 0.03 * s[size] and not blocked(s, change, **{size: s[size] + d}):
                            s[size] += d
                            fixes.append(dict(object=s['id'], text=s['text'][:40], change=change, d=round(d, 1)))
                gaps = [b[order] - (a[order] + a[across]) for a, b in zip(group, group[1:])]
                holders = [frozenset(c['id'] for c in peers if inside(s, c)) for s in group]  # shapes in different panels follow their panels
                if len(group) >= 3 and len(set(holders)) == 1 and min(gaps) > 0 and 0.4 < max(gaps) - min(gaps) <= 8 / k and spread(group, across) < 0.5:
                    gap = (group[-1][order] - group[0][order] - sum(s[across] for s in group[:-1])) / (len(group) - 1)
                    position = group[0][order]
                    for s in group[:-1]:
                        d = position - s[order]
                        if abs(d) > 0.25:
                            move(s, d if axis == 'row' else 0, d if axis == 'col' else 0, 'spacing along its ' + ('row' if axis == 'row' else 'column') + ' made even', group)
                        position = s[order] + s[across] + gap
        if len(fixes) == before:
            break
    reattach(items)
    # What geometry alone cannot decide: say it, so the reviewer looks.
    review += held.values()
    peers = [s for s in items if peer(s)]
    for group in peer_groups(peers, 'row'):
        ids = [s['id'] for s in group]
        anchors = {s['anchor'] for s in group if s['text']}
        if len(anchors) > 1 and all(s['filled'] for s in group):
            review.append(dict(objects=ids, note='Cards in a row anchor their text differently (' + '/'.join(sorted(anchors)) + '), so their headings sit at different heights.'))
        if all(s['filled'] and s['kind'] == 'sp' for s in group) and 0.5 < spread(group, 'w') <= 0.06 * group[0]['w']:
            review.append(dict(objects=ids, note=f"Cards in a row differ in width by {spread(group, 'w'):.1f} pt; equalising them changes the gaps."))
    blocks = [s for s in peers if s['filled'] and s['w'] * k >= 120]
    heads = [s for s in items if header(s)]
    if blocks and heads:
        left, right = min(s['x'] for s in blocks), max(s['x'] + s['w'] for s in blocks)
        head_left, head_right = min(s['x'] for s in heads), max(s['x'] + s['w'] for s in heads)
        if (right - left) * k > 600 and abs(left - head_left) <= 3 / k and 12 / k < head_right - right < 80 / k:
            review.append(dict(objects=[s['id'] for s in blocks], note=f'Content block starts at the title margin but ends {head_right - right:.0f} pt short of the right margin; widen it or centre it.'))
    return fixes, review


def rewrite(data, items):
    """Rewrite only the offset and size tags of shapes whose place changed, and the direction of a connector that turned over."""
    edits = []
    for s in items:
        first = s['first']
        dx, dy, dw, dh = s['x'] - first['x'], s['y'] - first['y'], s['w'] - first['w'], s['h'] - first['h']
        if max(abs(dx), abs(dy)) > 0.01:
            values = dict(x=round(s['off'][0] + dx * PT / s['sx']), y=round(s['off'][1] + dy * PT / s['sy']))
            edits.append((s['off_span'], values))
        if max(abs(dw), abs(dh)) > 0.01:
            values = dict(cx=round(s['ext'][0] + dw * PT / s['sx']), cy=round(s['ext'][1] + dh * PT / s['sy']))
            edits.append((s['ext_span'], values))
        if s['flip'] != first['flip']:
            edits.append((s['xfrm_span'], dict(zip(('flipH', 'flipV'), map(int, s['flip'])))))
    for (begin, finish), values in sorted(edits, key=lambda e: -e[0][0]):
        tag = data[begin:finish]
        for name, value in values.items():
            if name.startswith('flip'):
                tag = re.sub(rb'\s' + name.encode() + rb'\s*=\s*(["\x27])\w*\1', b'', tag)
                tag = re.sub(rb'^<[^\s/>]+', lambda m: m.group(0) + b' ' + name.encode() + b'="1"', tag) if value else tag
                continue
            tag, count = re.subn(rb'(\s' + name.encode() + rb'=)(["\x27])-?\d+\2', lambda m: m.group(1) + m.group(2) + str(value).encode() + m.group(2), tag, count=1)
            if count != 1:
                raise ValueError('Unsupported geometry tag')
        data = data[:begin] + tag + data[finish:]
    return data


def canvas(pkg):
    size = pkg.xml('ppt/presentation.xml').find('p:sldSz', tools.NS).attrib
    return int(size['cx']) / PT, int(size['cy']) / PT


def align(file, output=None, only=None):
    pkg, source = tools.load(file)
    width, height = canvas(pkg)
    report, changed = [], {}
    for number, ident, part in tools.slides(pkg):
        if only and number != only:
            continue
        data = pkg.zip.read(part)
        items = shapes(data)
        fixes, review = settle(items, width, height)
        if fixes or review:
            report.append(dict(number=number, id=ident, fixes=fixes, review=review))
        if fixes:
            changed[part] = rewrite(data, items)
    result = dict(sourceSha256=hashlib.sha256(source).hexdigest(), slides=report,
                  fixes=sum(len(s['fixes']) for s in report), review=sum(len(s['review']) for s in report))
    if output:
        if Path(output).resolve() == Path(file).resolve():
            raise ValueError('Refusing to settle the source in place; choose a new output file')
        if Path(output).exists():
            raise ValueError('Output exists; choose a new file')
        with zipfile.ZipFile(file) as archive, zipfile.ZipFile(output, 'w') as target:
            for item in archive.infolist():
                target.writestr(item, changed.get(item.filename, archive.read(item.filename)), compress_type=zipfile.ZIP_DEFLATED)
        # The same wording, objects and order, or nothing is published.
        before, after = content(file), content(output)
        if before != after:
            Path(output).unlink()
            raise ValueError('Settle changed content; no output written')
        result.update(output=str(output), changedParts=sorted(changed), applied=True)
    else:
        result.update(applied=False)
    return result


def content(file):
    pkg, _ = tools.load(file)
    return [[(s['kind'], s['id'], s['text']) for s in shapes(pkg.zip.read(part), False)] for _, _, part in tools.slides(pkg)]


SHARED = dict(slideMaster='master', slideLayout='layout', notesMaster='notes master', notesSlide='notes', slide='slide')


class Deck:
    """One version of a deck, with parts compared by what they hold: not by name, number, relationship ID or XML spelling."""

    def __init__(self, file):
        self.pkg, _ = tools.load(file)
        self.slides = tools.slides(self.pkg)
        self.ids = {part: ident for _, ident, part in self.slides}
        self.seen = {}

    def used(self):
        """The parts a reader of the file can reach; a package may hold others, left behind by the tool that wrote it."""
        found, queue = set(), ['']
        while queue:
            for target, external, _ in self.pkg.rels(queue.pop()).values():
                if not external and target in self.pkg.names and target not in found:
                    found.add(target)
                    queue.append(target)
        return found

    def target(self, part, rid):
        target, external, kind = self.pkg.rels(part).get(rid, (rid, True, ''))
        if external:
            return target
        return f'slide {self.ids.get(target)}' if kind == 'slide' else SHARED.get(kind) or self.print(target)

    def print(self, part):
        """A fingerprint of a part and of everything it uses."""
        if part not in self.seen:
            self.seen[part] = part  # A part that leads back to itself.
            if part not in self.pkg.names:
                return part
            if part.endswith('.xml'):
                held = self.tree(part, self.pkg.xml(part)) + ''.join(sorted(self.target(part, rid) for rid in self.pkg.rels(part)))
            elif part.endswith('.xlsx'):
                # A workbook saved again differs in its time stamps only.
                with zipfile.ZipFile(io.BytesIO(self.pkg.zip.read(part))) as book:
                    held = repr([(n, hashlib.sha256(book.read(n)).hexdigest()) for n in sorted(book.namelist()) if not n.startswith('docProps/')])
            else:
                held = self.pkg.zip.read(part)
            self.seen[part] = hashlib.sha256(held if isinstance(held, bytes) else held.encode()).hexdigest()
        return self.seen[part]

    def tree(self, part, node):
        """XML in one spelling, with relationship IDs replaced by what they point at, and slide numbers left out."""
        node = E.fromstring(E.tostring(node))
        for item in node.iter():
            for key in [k for k in item.attrib if k.startswith('{' + RID_SPACE + '}')]:
                item.set(key, self.target(part, item.get(key)))
            run = item.find('a:rPr', tools.NS)
            if run is not None:
                for mark in EDITOR_MARKS:
                    run.attrib.pop(mark, None)
                if not run.attrib and not len(run):
                    item.remove(run)
            if item.tag == '{' + tools.NS['a'] + '}fld' and item.get('type') == 'slidenum':
                for text in item.findall('a:t', tools.NS):
                    text.text = ''
            item.tail = None
            if len(item):
                item.text = None  # Only a leaf holds words; the rest is indentation.
        return E.canonicalize(E.tostring(node, encoding='unicode'))

    def refs(self, part, shape, kind):
        return [[self.target(part, v) if n < len(values) - 1 or kind != 'link' else v for n, v in enumerate(values)]
                for found, values in shape['refs'] if found == kind]

    def values(self, part, shape):
        """The words and numbers a chart plots."""
        charts = [self.pkg.rels(part).get(v, ('', True, ''))[0] for found, values in shape['refs'] if found == 'chart' for v in values]
        return [[(v.tag, v.text) for v in self.pkg.xml(c).iter() if v.tag.rsplit('}', 1)[-1] in ('v', 't')] for c in charts if c in self.pkg.names and c.endswith('.xml')]

    def rest(self, part):
        """A slide without its shapes, in named pieces: what a comparison shape by shape does not see."""
        root, pieces = E.fromstring(E.tostring(self.pkg.xml(part))), {}
        root.attrib.pop('show', None)
        for parent in list(root.iter()):
            for child in list(parent):
                name = child.tag.rsplit('}', 1)[-1]
                inner = {n.tag.rsplit('}', 1)[-1] for n in child.iter()}
                piece = ('Background' if name == 'bg' else 'Animation' if name == 'timing' else
                         'Transition' if name == 'transition' or (name == 'AlternateContent' and 'transition' in inner) else None)
                if piece:
                    pieces[piece] = self.tree(part, child)
                # Group geometry shows in the places of the shapes in it.
                if piece or name in KINDS or (parent.tag.endswith('}xfrm') and name in ('off', 'ext', 'chOff', 'chExt')):
                    parent.remove(child)
        pieces['other'] = self.tree(part, root) + ''.join(sorted(self.print(t) for t, external, kind in self.pkg.rels(part).values()
                                                                 if not external and kind in ('comments', 'tags')))
        return pieces

    def notes(self, part):
        """The words of the speaker notes, and the notes page as a whole."""
        page = self.pkg.related_path(part, 'notesSlide')
        if page not in self.pkg.names:
            return '', ''
        body = [s for s in self.pkg.xml(page).iter('{' + tools.NS['p'] + '}sp') if (s.find('.//p:nvPr/p:ph', tools.NS) is not None and s.find('.//p:nvPr/p:ph', tools.NS).get('type') == 'body')]
        words = ['\n'.join(''.join('\v' if n.tag.endswith('}br') else n.text or '' for n in p.iter() if n.tag.endswith(('}t', '}br'))) for p in s.iter('{' + tools.NS['a'] + '}p')) for s in body]
        return '\n'.join(words).strip(), self.print(page)

    def layout(self, part):
        page = self.pkg.related_path(part, 'slideLayout')
        return self.pkg.xml(page).find('p:cSld', tools.NS).get('name', '') if page in self.pkg.names else ''

    def parts(self, folder):
        """Every part of one kind: its name in the editor, and its fingerprint."""
        result = []
        for part in sorted(self.pkg.names):
            if re.fullmatch(rf'ppt/{folder}/[^/]+\.xml', part):
                root = self.pkg.xml(part)
                held = root.find('p:cSld', tools.NS)
                result.append(((held.get('name') if held is not None else root.get('name')) or '', self.print(part)))
        return result


def names(entries, limit=3):
    shown = ', '.join(entries[:limit])
    return shown + (f' and {len(entries) - limit} more' if len(entries) > limit else '')


def deck_changes(before, after):
    """What differs outside the slides, and in what all slides share."""
    notes = []
    sizes = [tuple(round(v, 1) for v in canvas(d.pkg)) for d in (before, after)]
    if sizes[0] != sizes[1]:
        notes.append('Slide size changed from {:g} x {:g} pt to {:g} x {:g} pt.'.format(*sizes[0], *sizes[1]))
    for folder, word in (('slideMasters', 'slide masters'), ('slideLayouts', 'layouts'), ('theme', 'themes'), ('notesMasters', 'notes masters')):
        was, now = (collections.Counter(d.parts(folder)) for d in (before, after))
        if was != now:
            named = sorted({name for name, _ in (was - now) + (now - was) if name})
            notes.append(f'The {word} differ' + (f': {names([repr(n) for n in named])}.' if named else '.'))
    settings = []
    for deck in (before, after):
        root = E.fromstring(E.tostring(deck.pkg.xml('ppt/presentation.xml')))
        for item in list(root):
            if item.tag.rsplit('}', 1)[-1] in ('sldIdLst', 'sldSz', 'sldMasterIdLst', 'notesMasterIdLst', 'handoutMasterIdLst'):
                root.remove(item)
        settings.append(deck.tree('ppt/presentation.xml', root))
    if settings[0] != settings[1]:
        notes.append('Deck settings differ, such as sections, slide shows or default text styles.')
    return notes


def changes(before_file, after_file, output=None):
    """What changed on each slide between two versions of a deck, in plain words, for a person to review."""
    before, after = Deck(before_file), Deck(after_file)
    old = {ident: (number, part) for number, ident, part in before.slides}
    rows, unchanged = [], []
    for number, ident, part in after.slides:
        if ident not in old:
            rows.append(dict(number=number, notes=['New slide.'], counts=dict(added_slide=1)))
            continue
        was_number, was_part = old[ident]
        a, b = {}, {}
        for deck, page, found in ((before, was_part, a), (after, part, b)):
            times = collections.Counter()
            for s in shapes(deck.pkg.zip.read(page), False):
                found[s['id'], times[s['id']]] = s
                times[s['id']] += 1
        notes, counts = [], collections.Counter()
        if was_number != number:
            notes.append(f'Moved from position {was_number}.')
        hidden = [d.pkg.xml(p).get('show') in ('0', 'false') for d, p in ((before, was_part), (after, part))]
        if hidden[0] != hidden[1]:
            notes.append('Now hidden.' if hidden[1] else 'No longer hidden.')
        moved, sized, found = [], [], collections.defaultdict(list)
        for key, s in b.items():
            o = a.get(key)
            if o is None:
                continue
            name = label(s)
            if s['placed'] and o['placed']:
                dx, dy, dw, dh = s['x'] - o['x'], s['y'] - o['y'], s['w'] - o['w'], s['h'] - o['h']
                if max(abs(dx), abs(dy)) > 0.2:
                    moved.append((max(abs(dx), abs(dy)), name, dx, dy))
                if max(abs(dw), abs(dh)) > 0.2:
                    sized.append((max(abs(dw), abs(dh)), name, dw, dh))
            elif s['placed'] != o['placed']:
                found['replaced'].append(name)
            if s['words'].strip() != o['words'].strip():
                found['reworded'].append(name)
            if s['look'] != o['look'] or s['kind'] != o['kind']:
                found['restyled'].append(name)
            if s['alt'] != o['alt']:
                found['described'].append(name)
            for kind, count in (('link', 'relinked'), ('picture', 'repictured'), ('embedded object', 'reembedded')):
                if before.refs(was_part, o, kind) != after.refs(part, s, kind):
                    found[count].append(name)
            if before.values(was_part, o) != after.values(part, s):
                found['replotted'].append(name)
            elif before.refs(was_part, o, 'chart') != after.refs(part, s, 'chart'):
                found['recharted'].append(name)
        added, removed = [label(s) for key, s in b.items() if key not in a], [label(s) for key, s in a.items() if key not in b]
        if moved:
            moved.sort(reverse=True)
            notes.append(f"{len(moved)} moved, by up to {moved[0][0]:.1f} pt: {names([m[1] for m in moved])}.")
        if sized:
            sized.sort(reverse=True)
            notes.append(f"{len(sized)} resized, by up to {sized[0][0]:.1f} pt: {names([m[1] for m in sized])}.")
        for count, words in (('replaced', 'switched between their own place and the place of the layout'), ('restyled', 'restyled (fill, line, font, anchor or spacing)'), ('reworded', 'with changed wording'),
                             ('replotted', 'with changed chart data'), ('recharted', 'with changed chart formatting or workbook'), ('repictured', 'with a changed picture'),
                             ('relinked', 'with changed links'), ('described', 'with changed alt text'), ('reembedded', 'with changed embedded content')):
            if found[count]:
                notes.append(f"{len(found[count])} {words}: {names(found[count])}.")
        if added:
            notes.append(f"{len(added)} added: {names(added)}.")
        if removed:
            notes.append(f"{len(removed)} removed: {names(removed)}.")
        if [k for k in a if k in b] != [k for k in b if k in a]:
            notes.append('Objects changed their order, front to back.')
        said, was_said = after.notes(part), before.notes(was_part)
        if said[0] != was_said[0]:
            notes.append('Speaker notes ' + ('added.' if not was_said[0] else 'removed.' if not said[0] else 'changed.'))
        elif said[1] != was_said[1] and said[0]:
            notes.append('The notes page changed, not its words.')
        layouts = before.layout(was_part), after.layout(part)
        if layouts[0] != layouts[1]:
            notes.append(f'Layout changed from {layouts[0]!r} to {layouts[1]!r}.')
        was_rest, rest = before.rest(was_part), after.rest(part)
        for piece in ('Background', 'Transition', 'Animation'):
            if was_rest.get(piece) != rest.get(piece):
                notes.append(f'{piece} ' + ('added.' if piece not in was_rest else 'removed.' if piece not in rest else 'changed.'))
        if was_rest['other'] != rest['other']:
            notes.append('Other details of the slide changed, such as groups or comments.')
        counts.update(moved=len(moved), resized=len(sized), added=len(added), removed=len(removed), **{k: len(v) for k, v in found.items()})
        if notes:
            rows.append(dict(number=number, notes=notes, counts={k: v for k, v in counts.items() if v}))
        else:
            unchanged.append(number)
    gone = sorted(number for ident, (number, _) in old.items() if ident not in {i for _, i, _ in after.slides})
    shared = deck_changes(before, after)
    if not (rows or gone or shared):
        # Nothing was found, so nothing may differ: anything this comparison has no words for is named by its part.
        was, now = ({n: d.print(n) for n in d.used() if not n.startswith('docProps/') and n != 'ppt/viewProps.xml'} for d in (before, after))
        other = sorted({k for k in {**was, **now} if was.get(k) not in now.values() or now.get(k) not in was.values()})
        if other:
            shared = [f'Other parts of the file differ, with no change found on a slide: {names(other, 5)}.']
    result = dict(slides=rows, unchanged=unchanged, removedSlides=gone, deck=shared)
    if output:
        if Path(output).exists():
            raise ValueError('Output exists; choose a new file')
        lines = ['# What changed, slide by slide', '', '| Slide | Changes |', '| --- | --- |']
        lines += [f"| {row['number']} | " + '<br>'.join(n.replace('|', '/') for n in row['notes']) + ' |' for row in rows]
        if shared:
            lines.append('| All | ' + '<br>'.join(n.replace('|', '/') for n in shared) + ' |')
        if not rows and not shared:
            lines.append('| — | ' + ('No differences found' if not gone else 'No differences found on the slides that remain') + ' |')
        if unchanged:
            lines += ['', 'Unchanged: slides ' + ', '.join(map(str, unchanged)) + '.']
        if gone:
            lines += ['', 'Removed: former slides ' + ', '.join(map(str, gone)) + '.']
        lines += ['', 'Compared: objects with their place, look, words, links, pictures, tables and chart data; speaker notes, hidden slides, '
                  'backgrounds, transitions, animations, layouts and masters. Positions and sizes are compared in slide space. Document properties are not compared.']
        Path(output).write_text('\n'.join(lines) + '\n', encoding='utf-8')
        result['output'] = str(output)
    return result


if __name__ == '__main__':
    try:
        action, *args = sys.argv[1:]
        if action == 'align':
            options = json.loads(args[1]) if len(args) > 1 else {}
            result = align(args[0], options.get('output'), int(options['slide']) if options.get('slide') else None)
        elif action == 'changes':
            result = changes(args[0], args[1], args[2] if len(args) > 2 else None)
        else:
            raise ValueError('Choose align or changes')
        print(json.dumps(result))
    except Exception as error:
        print(str(error), file=sys.stderr)
        sys.exit(2)
