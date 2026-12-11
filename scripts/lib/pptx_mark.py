#!/usr/bin/env python3
"""The Harness Slides mark, the one definition every new-deck writer applies.

Usage: pptx_mark.py INPUT.pptx OUTPUT.pptx

Each slide gets a tiny editable "HS" text box in its bottom-right corner, and the
document properties name Harness Slides. Only decks this tool builds are marked;
an edit of a deck the user brought never calls this. Marking twice adds nothing.
Python standard library only. Parts are edited as text, so every other byte stays as written.
"""
import json
import posixpath
import re
import sys
import zipfile
from xml.sax.saxutils import escape

NAME = 'Harness Slides mark'
TEXT = 'HS'
ALT = 'Made with Harness Slides'
PRODUCT = 'Harness Slides'
EMU_PER_INCH = 914400
SIZE = 600  # hundredths of a point: 6 pt
WIDTH, HEIGHT = int(0.3 * EMU_PER_INCH), int(0.2 * EMU_PER_INCH)
MARGIN = int(0.12 * EMU_PER_INCH)  # from the right and bottom slide edges
COLOR = '8C8C8C'  # no alpha: Google Slides import drops it

P = 'http://schemas.openxmlformats.org/presentationml/2006/main'
A = 'http://schemas.openxmlformats.org/drawingml/2006/main'
PKG_REL = 'http://schemas.openxmlformats.org/package/2006/relationships'
CORE_REL = 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties'
APP_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties'
CORE_TYPE = 'application/vnd.openxmlformats-package.core-properties+xml'
APP_TYPE = 'application/vnd.openxmlformats-officedocument.extended-properties+xml'
CP = 'http://schemas.openxmlformats.org/package/2006/metadata/core-properties'
DC = 'http://purl.org/dc/elements/1.1/'
EP = 'http://schemas.openxmlformats.org/officeDocument/2006/extended-properties'
HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
# A part's root start tag, after any declaration and comments. Group 1 ends where another attribute can go.
ROOT = re.compile(r'''(?:﻿|\s|<\?.*?\?>|<!--.*?-->)*(<[^\s/>!?]+(?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*/?>''', re.S)
RELATIONSHIP = re.compile(r'<Relationship\b[^>]*?(?:/>|>\s*</Relationship>)')


def attr(tag, name):
    found = re.search(rf'\s{name}\s*=\s*(?:"([^"]*)"|\'([^\']*)\')', tag)
    return None if not found else found.group(1) if found.group(1) is not None else found.group(2)


def prefix_for(xml, uri):
    """The prefix the root binds to a namespace: '' for the default namespace, None when it is not bound there."""
    root = ROOT.match(xml)
    if not root:
        raise ValueError('A part has no root element the mark can read')
    for name, value in re.findall(r'\sxmlns(?::([\w.-]+))?\s*=\s*["\']([^"\']*)["\']', root.group(1)):
        if value == uri:
            return name
    return None


def bind(xml, prefix, uri):
    """The prefix to write for a namespace, declaring it on the root under that prefix when the root does not bind it."""
    found = prefix_for(xml, uri)
    if found is not None:
        return xml, found
    root = ROOT.match(xml)
    if re.search(rf'\sxmlns:{prefix}\s*=', root.group(1)):
        prefix = prefix + 'hs'
    return f'{xml[:root.end(1)]} xmlns:{prefix}="{uri}"{xml[root.end(1):]}', prefix


def q(prefix, name):
    return f'{prefix}:{name}' if prefix else name


def shape(number, x, y, p, a):
    run = (f'<{a}:rPr lang="en-US" sz="{SIZE}" b="0" i="0" dirty="0"><{a}:solidFill><{a}:srgbClr val="{COLOR}"/></{a}:solidFill>'
           f'<{a}:latin typeface="+mn-lt"/><{a}:ea typeface="+mn-ea"/><{a}:cs typeface="+mn-cs"/></{a}:rPr>')
    return (f'<{p}:sp><{p}:nvSpPr><{p}:cNvPr id="{number}" name="{NAME}" descr="{ALT}"/><{p}:cNvSpPr txBox="1"/><{p}:nvPr/></{p}:nvSpPr>'
            f'<{p}:spPr><{a}:xfrm><{a}:off x="{x}" y="{y}"/><{a}:ext cx="{WIDTH}" cy="{HEIGHT}"/></{a}:xfrm>'
            f'<{a}:prstGeom prst="rect"><{a}:avLst/></{a}:prstGeom><{a}:noFill/><{a}:ln><{a}:noFill/></{a}:ln></{p}:spPr>'
            f'<{p}:txBody><{a}:bodyPr wrap="square" lIns="0" tIns="0" rIns="0" bIns="0" anchor="b" anchorCtr="0"><{a}:noAutofit/></{a}:bodyPr>'
            f'<{a}:lstStyle/><{a}:p><{a}:pPr algn="r"/><{a}:r>{run}<{a}:t>{TEXT}</{a}:t></{a}:r></{a}:p></{p}:txBody></{p}:sp>')


def has_mark(xml):
    return any(attr(tag, 'name') == NAME for tag in re.findall(r'<(?:[\w.-]+:)?cNvPr\b[^>]*>', xml))


def mark_slide(part, xml, width, height):
    """The slide with the mark added last in its shape tree, or None when it already has one."""
    if has_mark(xml):
        return None
    xml, p = bind(xml, 'p', P)
    xml, a = bind(xml, 'a', A)
    if not p or not a:
        raise ValueError(f'{part} binds the drawing namespaces only as a default namespace; the mark cannot be added')
    close = list(re.finditer(rf'</{re.escape(q(p, "spTree"))}\s*>', xml))
    if len(close) != 1:
        raise ValueError(f'{part} has no single shape tree the mark can add to')
    at = close[0].start()
    # A shape tree may end with its own extension list; shapes go before it.
    ext = q(p, 'extLst')
    if xml[:at].rstrip().endswith(f'</{ext}>'):
        at = xml.rfind(f'<{ext}', 0, at)
    used = [int(n) for tag in re.findall(r'<(?:[\w.-]+:)?cNvPr\b[^>]*>', xml) for n in [attr(tag, 'id')] if n and n.isdigit()]
    return xml[:at] + shape(max(used + [1]) + 1, width - MARGIN - WIDTH, height - MARGIN - HEIGHT, p, a) + xml[at:]


def resolve_target(owner, target):
    return target[1:] if target.startswith('/') else posixpath.normpath(posixpath.join(posixpath.dirname(owner), target))


def rels_path(part):
    folder, name = posixpath.split(part)
    return posixpath.join(folder, '_rels', name + '.rels')


def add_override(parts, part, kind):
    types = parts['[Content_Types].xml'].decode('utf-8')
    if re.search(rf'<Override\b[^>]*PartName="/{re.escape(part)}"', types, flags=re.I):
        return
    if '</Types>' not in types:
        raise ValueError('[Content_Types].xml has no </Types>')
    parts['[Content_Types].xml'] = types.replace('</Types>', f'<Override PartName="/{part}" ContentType="{kind}"/></Types>', 1).encode('utf-8')


def properties_part(parts, kind, default, content_type, empty):
    """The package's part for one relationship type, created with its relationship and content type when missing."""
    rels = parts['_rels/.rels'].decode('utf-8')
    for tag in RELATIONSHIP.findall(rels):
        if attr(tag, 'Type') == kind and attr(tag, 'TargetMode') != 'External':
            name = resolve_target('', attr(tag, 'Target'))
            if name not in parts:
                parts[name] = empty.encode('utf-8')
            add_override(parts, name, content_type)
            return name
    used = {attr(tag, 'Id') for tag in RELATIONSHIP.findall(rels)}
    number = 1
    while f'rId{number}' in used:
        number += 1
    if '</Relationships>' not in rels:
        raise ValueError('_rels/.rels has no </Relationships>')
    parts['_rels/.rels'] = rels.replace('</Relationships>', f'<Relationship Id="rId{number}" Type="{kind}" Target="{default}"/></Relationships>', 1).encode('utf-8')
    if default not in parts:
        parts[default] = empty.encode('utf-8')
    add_override(parts, default, content_type)
    return default


def element(xml, qname):
    """The first element with this qualified name. Group 2 is its text, None when it is self-closed."""
    return re.search(rf'<{re.escape(qname)}(\s[^>]*)?(?:/>|>(.*?)</{re.escape(qname)}\s*>)', xml, flags=re.S)


def after_root(xml, addition):
    root = ROOT.match(xml)
    end = xml.index('>', root.end(1)) + 1
    if xml[end - 2] == '/':
        raise ValueError('A document properties part has an empty root')
    return xml[:end] + addition + xml[end:]


def mark_app(xml):
    xml, ep = bind(xml, 'ep', EP)
    name = q(ep, 'Application')
    found = element(xml, name)
    value = f'<{name}>{PRODUCT}</{name}>'
    return xml[:found.start()] + value + xml[found.end():] if found else after_root(xml, value)


def mark_core(xml):
    xml, cp = bind(xml, 'cp', CP)
    xml, dc = bind(xml, 'dc', DC)
    keywords, creator = q(cp, 'keywords'), q(dc, 'creator')
    found = element(xml, keywords)
    if not found:
        xml = after_root(xml, f'<{keywords}>{PRODUCT}</{keywords}>')
    elif PRODUCT not in (found.group(2) or ''):
        kept = (found.group(2) or '').strip()
        xml = xml[:found.start()] + f'<{keywords}{found.group(1) or ""}>{kept + "; " if kept else ""}{PRODUCT}</{keywords}>' + xml[found.end():]
    found = element(xml, creator)
    if not found:
        xml = after_root(xml, f'<{creator}>{PRODUCT}</{creator}>')
    elif (found.group(2) or '').strip() in ('', 'PptxGenJS'):
        xml = xml[:found.start()] + f'<{creator}{found.group(1) or ""}>{PRODUCT}</{creator}>' + xml[found.end():]
    return xml


def mark_parts(parts):
    """Mark a package held as {part name: bytes} in place. Returns the number of slides that gained a mark."""
    presentation = parts['ppt/presentation.xml'].decode('utf-8')
    size = re.search(r'<(?:[\w.-]+:)?sldSz\b[^>]*>', presentation)
    if not size:
        raise ValueError('ppt/presentation.xml has no slide size')
    width, height = int(attr(size.group(0), 'cx')), int(attr(size.group(0), 'cy'))
    slides = []
    for tag in RELATIONSHIP.findall(parts.get('ppt/_rels/presentation.xml.rels', b'').decode('utf-8')):
        if (attr(tag, 'Type') or '').endswith('/relationships/slide') and attr(tag, 'TargetMode') != 'External':
            slides.append(resolve_target('ppt/presentation.xml', attr(tag, 'Target')))
    added = 0
    for part in slides:
        if part not in parts:
            raise ValueError(f'Missing slide part: {part}')
        xml = mark_slide(part, parts[part].decode('utf-8'), width, height)
        if xml is not None:
            parts[part] = xml.encode('utf-8')
            added += 1
    app = properties_part(parts, APP_REL, 'docProps/app.xml', APP_TYPE,
                          f'{HEAD}<Properties xmlns="{EP}" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"></Properties>')
    parts[app] = mark_app(parts[app].decode('utf-8')).encode('utf-8')
    core = properties_part(parts, CORE_REL, 'docProps/core.xml', CORE_TYPE,
                           f'{HEAD}<cp:coreProperties xmlns:cp="{CP}" xmlns:dc="{DC}" xmlns:dcterms="http://purl.org/dc/terms/" '
                           'xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"></cp:coreProperties>')
    parts[core] = mark_core(parts[core].decode('utf-8')).encode('utf-8')
    return added


def mark_file(source, output):
    """Write a marked copy of a deck to a new file. The entries keep their order and names."""
    with zipfile.ZipFile(source) as archive:
        order = [i.filename for i in archive.infolist() if not i.is_dir()]
        parts = {name: archive.read(name) for name in order}
    added = mark_parts(parts)
    order += [name for name in parts if name not in order]
    with open(output, 'xb') as stream, zipfile.ZipFile(stream, 'w', zipfile.ZIP_DEFLATED) as target:
        for name in ['[Content_Types].xml'] + [n for n in order if n != '[Content_Types].xml']:
            target.writestr(name, parts[name])
    return {'output': output, 'marked': added, 'slides': len([n for n in parts if re.fullmatch(r'ppt/slides/[^/]+\.xml', n)])}


if __name__ == '__main__':
    if len(sys.argv) != 3:
        raise SystemExit(__doc__)
    try:
        print(json.dumps(mark_file(*sys.argv[1:])))
    except (ValueError, KeyError, OSError, zipfile.BadZipFile) as error:
        raise SystemExit(f'{type(error).__name__}: {error}')
