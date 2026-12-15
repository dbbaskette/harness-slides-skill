#!/usr/bin/env python3
"""Finishing steps both new-deck writers share: native slide titles, the deck's own identity and a notes master.

Usage: pptx_finish.py INPUT.pptx OUTPUT.pptx OPTIONS.json

OPTIONS is {titles?: [element ID], style?: {...}, title?: text}. titles turns each named text box into its slide's
title placeholder without changing how it looks; style also gives the layout and master that placeholder; title
replaces the template's document properties with the deck's. Only new decks come here, never an edit of a deck the
user brought. Python standard library only. Parts are edited as text, so every other byte stays as written.
"""
import datetime
import importlib.util
import json
import os
import posixpath
import re
import sys
import zipfile
from xml.sax.saxutils import escape, quoteattr

sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location('harness_pptx_mark', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'pptx_mark.py'))
mark = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mark)
REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
CT = 'application/vnd.openxmlformats-officedocument.presentationml'
NS = ('xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" '
      f'xmlns:r="{REL}" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"')
TREE = ('<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm>'
        '<a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>')


def emu(points):
    return int(round(points * 12700))


def title_shape(style):
    """A title placeholder for a layout or master, set exactly as the deck's title text is."""
    font = quoteattr(style['font'])
    return ('<p:sp><p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr>'
            f'<p:spPr><a:xfrm><a:off x="{emu(style["x"])}" y="{emu(style["y"])}"/><a:ext cx="{emu(style["width"])}" cy="{emu(style["height"])}"/></a:xfrm>'
            '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr>'
            f'<p:txBody><a:bodyPr wrap="square" lIns="45720" tIns="45720" rIns="45720" bIns="45720" anchor="{style.get("anchor", "t")}"><a:noAutofit/></a:bodyPr>'
            f'<a:lstStyle><a:lvl1pPr marL="0" indent="0" algn="{style.get("align", "l")}"><a:lnSpc><a:spcPct val="125000"/></a:lnSpc>'
            '<a:spcBef><a:spcPts val="0"/></a:spcBef><a:spcAft><a:spcPts val="0"/></a:spcAft><a:buNone/>'
            f'<a:defRPr sz="{int(round(style["fontSize"] * 100))}" b="{int(bool(style.get("bold")))}"><a:solidFill><a:srgbClr val="{style["color"].lstrip("#").upper()}"/></a:solidFill>'
            f'<a:latin typeface={font}/><a:cs typeface={font}/></a:defRPr></a:lvl1pPr></a:lstStyle>'
            '<a:p><a:r><a:rPr lang="en-US"/><a:t>Title</a:t></a:r></a:p></p:txBody></p:sp>')


def add_title_placeholder(parts, style):
    """Give a generated package's one layout, and its master, the title placeholder its slides fill."""
    for part in ('ppt/slideLayouts/slideLayout1.xml', 'ppt/slideMasters/slideMaster1.xml'):
        xml = parts[part].decode('utf-8')
        if 'type="title"' not in xml:
            parts[part] = xml.replace('</p:spTree>', title_shape(style) + '</p:spTree>', 1).encode('utf-8')


def claim_titles(parts, names):
    """Turn each named text box into its slide's title placeholder. Whatever it left unsaid is now said, so nothing changes to the template's title style."""
    left, says = set(names), (('b', '0'), ('i', '0'), ('u', 'none'), ('cap', 'none'), ('spc', '0'))

    def plain(tag):
        return f'<a:{tag.group(1)}' + ''.join(f' {name}="{value}"' for name, value in says if f' {name}="' not in tag.group(2)) + tag.group(2)
    for part in [n for n in parts if re.fullmatch(r'ppt/slides/slide\d+\.xml', n)]:
        def claim(match):
            shape, name = match.group(0), re.search(r'<p:cNvPr\b[^>]*\sname="([^"]*)"', match.group(0))
            if not name or name.group(1) not in left:
                return shape
            left.discard(name.group(1))
            shape = re.sub(r'<p:nvPr>\s*</p:nvPr>|<p:nvPr/>', '<p:nvPr><p:ph type="title"/></p:nvPr>', shape, count=1)
            shape = re.sub(r'<a:ln>\s*</a:ln>|<a:ln/>', '<a:ln><a:noFill/></a:ln>', shape, count=1)
            shape = re.sub(r'(<a:bodyPr\b[^>]*?)(?:/>|>\s*</a:bodyPr>)', r'\1><a:noAutofit/></a:bodyPr>', shape, count=1)
            if '<a:effectLst' not in shape:
                shape = shape.replace('</a:solidFill><a:latin', '</a:solidFill><a:effectLst/><a:latin').replace('</a:ln></p:spPr>', '</a:ln><a:effectLst/></p:spPr>')
            if '<a:spcBef>' not in shape:
                shape = shape.replace('</a:lnSpc>', '</a:lnSpc><a:spcBef><a:spcPts val="0"/></a:spcBef><a:spcAft><a:spcPts val="0"/></a:spcAft>')
            return re.sub(r'<a:(rPr|endParaRPr)\b([^>]*)', plain, shape)
        parts[part] = re.sub(r'<p:sp>.*?</p:sp>', claim, parts[part].decode('utf-8'), flags=re.S).encode('utf-8')
    if left:
        raise ValueError(f'No text box to make a title of: {", ".join(sorted(left))}')


def identify(parts, title, slides, notes):
    """The document properties of this deck, not of the template it was built on. The template's cover thumbnail goes too."""
    relations = parts['_rels/.rels'].decode('utf-8')
    for tag in mark.RELATIONSHIP.findall(relations):
        if (mark.attr(tag, 'Type') or '').endswith('/metadata/thumbnail'):
            parts.pop(mark.resolve_target('', mark.attr(tag, 'Target')), None)
            relations = relations.replace(tag, '')
    parts['_rels/.rels'] = relations.encode('utf-8')
    title = re.sub(r'[\x00-\x08\x0b\x0c\x0e-\x1f]', '', title)
    now = datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')
    core = mark.properties_part(parts, mark.CORE_REL, 'docProps/core.xml', mark.CORE_TYPE, '')
    parts[core] = (f'{mark.HEAD}<cp:coreProperties xmlns:cp="{mark.CP}" xmlns:dc="{mark.DC}" xmlns:dcterms="http://purl.org/dc/terms/" '
                   'xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">'
                   f'<dc:title>{escape(title)}</dc:title><dc:creator>{mark.PRODUCT}</dc:creator>'
                   f'<cp:lastModifiedBy>{mark.PRODUCT}</cp:lastModifiedBy><cp:revision>1</cp:revision>'
                   f'<dcterms:created xsi:type="dcterms:W3CDTF">{now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">{now}</dcterms:modified>'
                   '</cp:coreProperties>').encode('utf-8')
    app = mark.properties_part(parts, mark.APP_REL, 'docProps/app.xml', mark.APP_TYPE, '')
    parts[app] = (f'{mark.HEAD}<Properties xmlns="{mark.EP}"><Application>{mark.PRODUCT}</Application><Slides>{slides}</Slides>'
                  f'<Notes>{notes}</Notes><HiddenSlides>0</HiddenSlides></Properties>').encode('utf-8')


def notes_master_xml():
    def holder(number, name, kind, y, height, locks='', look='', words=''):
        return (f'<p:sp><p:nvSpPr><p:cNvPr id="{number}" name="{name}"/><p:cNvSpPr><a:spLocks noGrp="1"{locks}/></p:cNvSpPr>'
                f'<p:nvPr><p:ph type="{kind}" idx="{number - 1}"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="685800" y="{y}"/><a:ext cx="5486400" cy="{height}"/></a:xfrm>'
                f'<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>{look}</p:spPr>{words}</p:sp>')
    image = holder(2, 'Slide Image', 'sldImg', 1143000, 3086100, ' noRot="1" noChangeAspect="1"',
                   '<a:noFill/><a:ln w="12700"><a:solidFill><a:prstClr val="black"/></a:solidFill></a:ln>')
    text = holder(3, 'Notes', 'body', 4400550, 3600450,
                  words='<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:pPr lvl="0"/><a:r><a:rPr lang="en-US"/><a:t>Notes</a:t></a:r></a:p></p:txBody>')
    level = ('<a:lvl1pPr marL="0" algn="l" defTabSz="914400" rtl="0" eaLnBrk="1" latinLnBrk="0" hangingPunct="1"><a:defRPr sz="1200" kern="1200">'
             '<a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/><a:ea typeface="+mn-ea"/><a:cs typeface="+mn-cs"/></a:defRPr></a:lvl1pPr>')
    return (f'{mark.HEAD}<p:notesMaster {NS}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg><p:spTree>{TREE}'
            f'{image}{text}'
            '</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" '
            f'accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:notesStyle>{level}</p:notesStyle></p:notesMaster>')


def add_notes_master(parts, master):
    """A plain notes master on its own copy of the slide master's theme, for a template that has none. Returns its part and content types."""
    relations = parts[mark.rels_path(master)].decode('utf-8')
    theme = next((mark.resolve_target(master, mark.attr(tag, 'Target')) for tag in mark.RELATIONSHIP.findall(relations) if mark.attr(tag, 'Type').endswith('/theme')), None)
    if theme not in parts:
        raise ValueError('The template\'s slide master has no theme, so speaker notes cannot be added; remove the notes or use a template that has a notes master')
    part, copy, number = 'ppt/notesMasters/notesMaster1.xml', None, 1
    while copy is None or copy in parts:
        copy, number = f'ppt/theme/theme{number}.xml', number + 1
    parts[copy] = parts[theme]
    if mark.rels_path(theme) in parts:
        parts[mark.rels_path(copy)] = parts[mark.rels_path(theme)]
    parts[part] = notes_master_xml().encode('utf-8')
    parts[mark.rels_path(part)] = (f'{mark.HEAD}<Relationships xmlns="{mark.PKG_REL}"><Relationship Id="rId1" Type="{REL}/theme" '
                                   f'Target="{posixpath.relpath(copy, "ppt/notesMasters")}"/></Relationships>').encode('utf-8')
    return part, [(part, f'{CT}.notesMaster+xml'), (copy, 'application/vnd.openxmlformats-officedocument.theme+xml')]


def finish_file(source, output, options):
    with zipfile.ZipFile(source) as archive:
        parts = {i.filename: archive.read(i) for i in archive.infolist() if not i.is_dir()}
    if options.get('style'):
        add_title_placeholder(parts, options['style'])
    if options.get('titles'):
        claim_titles(parts, options['titles'])
    if options.get('title'):
        # Counted from the slide list: a package built on a template may still hold the template's own slides, unlisted.
        related = mark.RELATIONSHIP.findall(parts['ppt/_rels/presentation.xml.rels'].decode('utf-8'))
        listed = set(re.findall(r'<p:sldId\b[^>]*\sr:id="([^"]+)"', parts['ppt/presentation.xml'].decode('utf-8')))
        slides = [mark.resolve_target('ppt/presentation.xml', mark.attr(tag, 'Target')) for tag in related if mark.attr(tag, 'Id') in listed]
        identify(parts, options['title'], len(slides), sum(b'/relationships/notesSlide"' in parts.get(mark.rels_path(part), b'') for part in slides))
        mark.mark_parts(parts)
    # PptxGenJS declares one slide master per slide, whether or not it wrote them. A package should name each part once.
    named = set()

    def declared(match):
        part = mark.attr(match.group(0), 'PartName').lstrip('/')
        keep = part in parts and part not in named
        named.add(part)
        return match.group(0) if keep else ''
    parts['[Content_Types].xml'] = re.sub(r'<Override\b[^>]*/>', declared, parts['[Content_Types].xml'].decode('utf-8')).encode('utf-8')
    with open(output, 'xb') as stream, zipfile.ZipFile(stream, 'w', zipfile.ZIP_DEFLATED) as target:
        for name in ['[Content_Types].xml'] + [n for n in parts if n != '[Content_Types].xml']:
            target.writestr(name, parts[name])


if __name__ == '__main__':
    if len(sys.argv) != 4:
        raise SystemExit(__doc__)
    try:
        with open(sys.argv[3], encoding='utf-8') as stream:
            finish_file(sys.argv[1], sys.argv[2], json.load(stream))
    except (ValueError, KeyError, OSError, zipfile.BadZipFile) as error:
        raise SystemExit(f'{type(error).__name__}: {error}')
