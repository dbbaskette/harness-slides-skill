"""Native OOXML inspection and guarded text/alt patches. No document rebuild."""
import copy
import hashlib
import json
import sys
import re
import html
import xml.parsers.expat
import xml.etree.ElementTree as E
from pathlib import Path
import importlib.util

sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location('pptx_tools', Path(__file__).with_name('pptx_tools.py'))
tools = importlib.util.module_from_spec(spec)
spec.loader.exec_module(tools)
NS, EMU = tools.NS, tools.EMU


A = '{' + NS['a'] + '}'


def split_lines(value):
    return re.split(r'\r\n|[\r\n\v]', value)


def op_runs(op):
    return op.get('runs', [{'index': 0, 'text': op['text']}] if 'text' in op else [])


def break_run(shape, text, value):
    """What a run becomes when its new text has line breaks: one run per line, in the same style, with a:br between them."""
    parents = {child: parent for parent in shape.iter() for child in parent}
    run = parents[text]
    if run.tag != A + 'r':
        raise ValueError('This text is a field, such as a slide number or date; it holds one line')
    holder, (first, *rest) = parents[run], split_lines(value)
    text.text, at, after, run.tail = first, list(holder).index(run) + 1, run.tail, None
    for line in rest:
        mark, following = E.Element(A + 'br'), copy.deepcopy(run)
        props = run.find(A + 'rPr')
        if props is not None:
            mark.append(copy.deepcopy(props))
        mark.tail, following.tail, following.find(A + 't').text = None, None, line
        holder.insert(at, mark)
        holder.insert(at + 1, following)
        at += 2
    list(holder)[at - 1].tail = after


def rewrite_slide(data, operations):
    """Replace scoped XML text/attributes without reserializing namespaces or runs."""
    data.decode('utf-8')  # Reject unsupported encodings before publishing output.
    parser = xml.parsers.expat.ParserCreate(namespace_separator='}')
    stack, shapes = [], {}
    active = None
    spans = []
    tag_pattern = re.compile(rb'<(?:"[^"]*"|\x27[^\x27]*\x27|[^\x27">])*>')

    def start(name, attrs):
        nonlocal active
        local = name.rsplit('}', 1)[-1]
        stack.append(local)
        index = parser.CurrentByteIndex
        match = tag_pattern.match(data, index)
        if match is None:
            raise ValueError('Invalid native XML tag')
        if len(stack) >= 2 and stack[-2] == 'spTree':
            active = dict(id=None, texts=[], props=None, run=None)
        if active is not None and local == 'cNvPr' and active['id'] is None:
            active['id'] = attrs.get('id')
            active['props'] = (index, match.end())
        if active is not None and local == 'r':
            active['run'] = dict(raw=data[index:match.end()], props=b'')
        if active is not None and local == 'rPr' and stack[-2] == 'r':
            active['run'].update(start=index, props=data[index:match.end()])
        if active is not None and local == 't':
            raw = data[index:match.end()]
            span = dict(start=index, body=match.end(), end=None, empty=raw.rstrip().endswith(b'/>'), raw=raw, run=active['run'])
            active['texts'].append(span)
            spans.append(span)

    def end(name):
        nonlocal active
        local = name.rsplit('}', 1)[-1]
        if active is not None and local == 'rPr' and stack[-2] == 'r' and not active['run']['props'].rstrip().endswith(b'/>'):
            active['run']['props'] = data[active['run']['start']:tag_pattern.match(data, parser.CurrentByteIndex).end()]
        if local == 't' and spans:
            spans.pop()['end'] = parser.CurrentByteIndex
        if len(stack) >= 2 and stack[-2] == 'spTree' and active is not None:
            if active['id']:
                shapes[active['id']] = active
            active = None
        stack.pop()

    parser.StartElementHandler, parser.EndElementHandler = start, end
    parser.Parse(data, True)
    changes = []
    for op in operations:
        shape = shapes[str(op['object'])]
        for run in op_runs(op):
            span = shape['texts'][run['index']]
            lines = [html.escape(line, quote=False).encode('utf-8') for line in split_lines(run['text'])]
            value = lines[0]
            if len(lines) > 1:
                # A line break ends the run, writes a:br in the run's own style and opens the same run again.
                text_, run_ = re.sub(rb'/\s*>$', b'>', span['raw']), span['run']
                close = lambda tag: b'</' + re.match(rb'<([^\s/>]+)', tag)[1] + b'>'
                mark = re.sub(rb'^<((?:[^\s:/>]+:)?)r\b.*$', rb'<\1br>', run_['raw'], flags=re.S)
                value = (close(text_) + close(run_['raw']) + mark + run_['props'] + close(mark) + run_['raw'] + run_['props'] + text_).join(lines)
            if span['empty']:
                prefix = re.match(rb'<([^\s/>]+)', span['raw'])[1]
                replacement = re.sub(rb'/\s*>$', b'>', span['raw']) + value + b'</' + prefix + b'>'
                changes.append((span['start'], span['body'], replacement))
            else:
                changes.append((span['body'], span['end'], value))
        if any(field in op for field in ('alt', 'title')):
            begin, finish = shape['props']
            raw = data[begin:finish]
            for field, attr in [('alt', 'descr'), ('title', 'title')]:
                if field not in op:
                    continue
                value = html.escape(op[field], quote=True).replace('\n', '&#10;').replace('\r', '&#13;').replace('\t', '&#9;').encode('utf-8')
                attribute = attr.encode() + b'="' + value + b'"'
                pattern = re.compile(rb'\s' + attr.encode() + rb'\s*=\s*(?:"[^"]*"|\x27[^\x27]*\x27)')
                if pattern.search(raw):
                    raw = pattern.sub(lambda _: b' ' + attribute, raw)
                else:
                    raw = re.sub(rb'(/?>)$', lambda m: b' ' + attribute + m[1], raw)
            changes.append((begin, finish, raw))
    for begin, finish, value in sorted(changes, reverse=True):
        data = data[:begin] + value + data[finish:]
    return data


def digest(node):
    return hashlib.sha256(E.tostring(node)).hexdigest() if node is not None else None


def shape_record(shape):
    if shape.tag.rsplit('}', 1)[-1] not in ('sp','pic','graphicFrame','grpSp','cxnSp'):
        return None
    props = shape.find('.//p:cNvPr', NS)
    if props is None:
        return None
    texts = shape.findall('.//a:t', NS)
    normalized = copy.deepcopy(shape)
    for t in normalized.findall('.//a:t', NS):
        t.text = ''
    nv = normalized.find('.//p:cNvPr', NS)
    nv.attrib.pop('descr', None)
    nv.attrib.pop('title', None)
    kind = shape.tag.rsplit('}', 1)[-1]
    return dict(id=props.get('id'), name=props.get('name'), type=kind,
                text=''.join(t.text or '' for t in texts), runs=[t.text or '' for t in texts],
                alt=props.get('descr', ''), title=props.get('title', ''),
                box=tools.box(shape), structureHash=digest(normalized), contentHash=digest(shape))


def inspect(file):
    pkg, data = tools.load(file)
    result = tools.inventory(file)
    for slide in result['slides']:
        root = pkg.xml(slide['part'])
        tree = root.find('p:cSld/p:spTree', NS)
        slide['objects'] = [record for shape in tree if (record := shape_record(shape))]
        slide['notesPart'] = pkg.related_path(slide['part'], 'notesSlide')
        slide['layoutPart'] = pkg.related_path(slide['part'], 'slideLayout')
    result['parts'] = {name: hashlib.sha256(pkg.zip.read(name)).hexdigest() for name in sorted(pkg.names)}
    result['layouts'] = []
    for name in sorted(pkg.names):
        if name.startswith('ppt/slideLayouts/slideLayout') and name.endswith('.xml'):
            root = pkg.xml(name)
            result['layouts'].append(dict(part=name, name=root.find('p:cSld', NS).get('name', ''),
                                          type=root.get('type'), objects=[r for s in root.find('p:cSld/p:spTree', NS) if (r := shape_record(s))]))
    # Observed tokens are evidence, not an inferred brand policy.
    fonts, colors = set(), set()
    for name in pkg.names:
        if name.startswith('ppt/') and name.endswith('.xml'):
            root = pkg.xml(name)
            fonts.update(n.get('typeface') for n in root.findall('.//a:latin', NS) if n.get('typeface'))
            colors.update(n.get('val') for n in root.findall('.//a:srgbClr', NS) if n.get('val'))
    result['observedTokens'] = dict(fonts=sorted(fonts), colors=sorted(colors))
    return result


def compare(before, after, allowed=None):
    """A change allow-list is scoped by slide ID and native object ID."""
    allowed = allowed or []
    exceptions = {(str(x['slide']), str(x['object'])): set(x.get('fields', [])) for x in allowed}
    failures = []
    if before['size'] != after['size']:
        failures.append(dict(code='canvas-changed'))
    if [s['id'] for s in before['slides']] != [s['id'] for s in after['slides']]:
        failures.append(dict(code='slide-order-or-count-changed'))
    after_slides = {s['id']: s for s in after['slides']}
    for slide in before['slides']:
        target = after_slides.get(slide['id'])
        if target is None:
            continue
        by_id = {s['id']: s for s in target['objects']}
        if [s['id'] for s in slide['objects']] != [s['id'] for s in target['objects']]:
            failures.append(dict(slide=slide['id'], code='object-order-or-count-changed'))
        for obj in slide['objects']:
            other = by_id.get(obj['id'])
            if other is None:
                continue
            fields = exceptions.get((slide['id'], obj['id']), set())
            if obj['structureHash'] != other['structureHash'] and 'structure' not in fields:
                failures.append(dict(slide=slide['id'], object=obj['id'], code='geometry-style-or-relationships-changed'))
            for field in ('text', 'alt', 'title'):
                if obj[field] != other[field] and field not in fields:
                    failures.append(dict(slide=slide['id'], object=obj['id'], code=field+'-changed'))
    changed_parts = [part for part in set(before['parts']) | set(after['parts']) if before['parts'].get(part) != after['parts'].get(part)]
    allowed_parts = {s['part'] for s in before['slides'] if any(k[0] == s['id'] for k in exceptions)}
    for part in changed_parts:
        if part not in allowed_parts:
            failures.append(dict(part=part, code='unselected-package-part-changed'))
    return dict(preserved=not failures, failures=failures, changedParts=sorted(changed_parts))


def patch(source, request, output):
    before = inspect(source)
    if before['sha256'] != request.get('sourceSha256'):
        raise ValueError('Source changed; inspect again before patching')
    if Path(source).resolve() == Path(output).resolve():
        raise ValueError('Never patch the source in place')
    ops = request.get('operations')
    if not isinstance(ops, list) or not ops:
        raise ValueError('Provide scoped patch operations')
    pkg, data = tools.load(source)
    files = {name: pkg.zip.read(name) for name in pkg.names}
    pages = {s['id']: s for s in before['slides']}
    allowed, roots, touched, part_ops, expected = [], {}, set(), {}, []
    for op in ops:
        slide = pages.get(str(op.get('slide')))
        if slide is None:
            raise ValueError('Unknown stable slide ID')
        part = slide['part']
        root = roots.setdefault(part, copy.deepcopy(pkg.xml(part)))
        shape = next((s for s in root.find('p:cSld/p:spTree', NS) if (r := shape_record(s)) and r['id'] == str(op.get('object'))), None)
        if shape is None:
            raise ValueError('Unknown top-level native object ID')
        record = shape_record(shape)
        key = (slide['id'], record['id'])
        if key in touched:
            raise ValueError('Use one operation per object')
        touched.add(key)
        if record['contentHash'] != op.get('expectedHash'):
            raise ValueError('Object changed since inspection')
        fields, broken = [], any(isinstance(run, dict) and isinstance(run.get('text'), str) and len(split_lines(run['text'])) > 1
                                 for run in (op_runs(op) if isinstance(op.get('runs', []), list) else []))
        if ('text' in op or 'runs' in op) and shape.find('.//a:t', NS) is None:
            holder = shape.find('.//p:nvPr/p:ph', NS)
            raise ValueError(f'Object {record["id"]} ({record["name"]}) holds no text to replace: '
                             + (f'it is an empty {holder.get("type", "content")} placeholder. A patch keeps the runs a slide has and adds none; type the words in the editor, or put them in an object that already has text'
                                if holder is not None else 'choose an object that already has text'))
        if 'text' in op:
            texts = shape.findall('.//a:t', NS)
            if len(texts) != 1 or not isinstance(op['text'], str):
                raise ValueError(f"Object {record['id']} ({record['name']}) on slide {slide['number']} has {len(texts)} text runs, and text replaces one: use runs, with the index of each run to change: " + json.dumps([{'index': i, 'text': t.text or ''} for i, t in enumerate(texts)], ensure_ascii=False))
            texts[0].text = op['text']
            if broken:
                break_run(shape, texts[0], op['text'])
            fields.append('text')
        if 'runs' in op:
            if 'text' in op or not isinstance(op['runs'], list) or not op['runs']:
                raise ValueError('Choose whole text or explicit runs')
            texts = shape.findall('.//a:t', NS)
            indices = set()
            for run in op['runs']:
                i = run.get('index')
                if not isinstance(i, int) or i < 0 or i >= len(texts) or i in indices or not isinstance(run.get('text'), str):
                    raise ValueError('Invalid run edit')
                indices.add(i)
                texts[i].text = run['text']
                if len(split_lines(run['text'])) > 1:
                    break_run(shape, texts[i], run['text'])
            fields.append('text')
        if broken:
            # New line breaks add runs. The result must be exactly the shape expected here, checked after the write.
            fields.append('structure')
            expected.append((slide['id'], record['id'], shape))
        props = shape.find('.//p:cNvPr', NS)
        for field, attr in [('alt', 'descr'), ('title', 'title')]:
            if field in op:
                if not isinstance(op[field], str):
                    raise ValueError('Alt text must be a string')
                props.set(attr, op[field])
                fields.append(field)
        if not fields:
            raise ValueError('Patch contains no supported changes')
        allowed.append(dict(slide=slide['id'], object=record['id'], fields=fields))
        part_ops.setdefault(part, []).append(op)
    for part, root in roots.items():
        files[part] = rewrite_slide(files[part], part_ops[part])
    # Build off to the side, compare before publishing, and never overwrite output.
    import tempfile
    with tempfile.TemporaryDirectory(prefix='harness-patch-') as tmp:
        candidate = Path(tmp) / 'candidate.pptx'
        tools.write_new(candidate, files)
        after = inspect(candidate)
        report = compare(before, after, allowed)
        for slide, ident, shape in expected:
            made = next(o for s in after['slides'] if s['id'] == slide for o in s['objects'] if o['id'] == ident)
            if made['contentHash'] != digest(shape):
                raise ValueError(f'Object {ident} did not take the line breaks as expected; no output written')
        if not report['preserved']:
            raise ValueError('Preservation check failed: ' + json.dumps(report['failures']))
        with Path(output).open('xb') as stream:
            stream.write(candidate.read_bytes())
    return dict(output=str(Path(output).resolve()), sha256=after['sha256'], preservation=report,
                status='preservation checked; visual review required')


if __name__ == '__main__':
    try:
        action, *args = sys.argv[1:]
        if action == 'inspect':
            result = inspect(args[0])
        elif action == 'patch':
            result = patch(args[0], json.loads(Path(args[1]).read_text()), args[2])
        elif action == 'compare':
            result = compare(inspect(args[0]), inspect(args[1]), json.loads(Path(args[2]).read_text()) if len(args) > 2 else [])
        else:
            raise ValueError('Choose inspect, patch or compare')
        print(json.dumps(result))
    except Exception as error:
        print(str(error), file=sys.stderr)
        sys.exit(2)
