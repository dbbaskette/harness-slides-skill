#!/usr/bin/env python3
"""Write composed slides directly into a copy of a native template.

Usage: pptx-native.py emit TEMPLATE.pptx PLAN.json OUTPUT.pptx
       pptx-native.py layouts TEMPLATE.pptx DEFAULT_LAYOUT_PART

Each slide becomes an instance of one template layout. The title goes into the
layout's title placeholder, shape text lives inside its shape, edges become
connectors attached to their shapes, and recorded groups become native groups.
The template's own sample slides are removed; its masters, layouts, theme and
media are copied byte for byte.
"""
import functools
import hashlib
import importlib.util
import io
import json
import posixpath
import re
import sys
import zipfile
import os
import html
import unicodedata
import xml.etree.ElementTree as ET
from xml.sax.saxutils import escape, quoteattr as _quoteattr

EMU = 12700
NS = ('xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" '
      'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" '
      'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"')
REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
CT = 'application/vnd.openxmlformats-officedocument.presentationml'
HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
PRESETS = {'rect', 'ellipse', 'roundRect', 'diamond', 'hexagon', 'chevron', 'can'}
# Connection-site index for each side, for presets whose site order is known.
SITES = {
    'rect': {'top': 0, 'left': 1, 'bottom': 2, 'right': 3},
    'roundRect': {'top': 0, 'left': 1, 'bottom': 2, 'right': 3},
    'diamond': {'top': 0, 'left': 1, 'bottom': 2, 'right': 3},
    'ellipse': {'top': 0, 'left': 2, 'bottom': 4, 'right': 6},
    # A hexagon has no site at the middle of its top or bottom edge, so only its sides attach.
    'hexagon': {'right': 0, 'left': 3},
    'chevron': {'top': 0, 'left': 1, 'bottom': 2, 'right': 3},
    'can': {'top': 1, 'left': 2, 'bottom': 3, 'right': 4},
}
ROUTES = {'elbow': 'bentConnector', 'curve': 'curvedConnector'}
IMAGE_TYPES = {'png': 'image/png', 'jpg': 'image/jpeg', 'jpeg': 'image/jpeg', 'gif': 'image/gif'}
CHART_NS = 'http://schemas.openxmlformats.org/drawingml/2006/chart'
CHART_TYPE = 'application/vnd.openxmlformats-officedocument.drawingml.chart+xml'
XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
SHEET_NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
SHEET_CT = 'application/vnd.openxmlformats-officedocument.spreadsheetml'


def TAG(name):
    """Match one element written either self-closed or as an empty pair."""
    return rf'<{name}\b[^>]*?(?:/>|>\s*</{name}>)'


# A part's root start tag, after any declaration and comments. Group 1 ends where another attribute can go.
ROOT = re.compile(r'''(?:\ufeff|\s|<\?.*?\?>|<!--.*?-->)*(<[^\s/>!?]+(?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*/?>''', re.S)


def declare(part, xml, prefix, uri):
    """Bind a prefix on a part's root element, unless the root already binds it.

    A producer may bind a prefix on each element that uses it and not on the root.
    Anything written elsewhere in that part with the prefix would then be unbound.
    """
    root = ROOT.match(xml)
    if not root:
        raise ValueError(f'{part} has no root element the native emitter can read')
    if re.search(rf'\sxmlns:{prefix}\s*=', root.group(1)):
        return xml
    return f'{xml[:root.end(1)]} xmlns:{prefix}="{uri}"{xml[root.end(1):]}'


def before(part, xml, anchor, addition):
    """Insert text before an anchor. A part without the anchor is refused, so an addition is never dropped unnoticed."""
    if anchor not in xml:
        raise ValueError(f'{part} has no {anchor}, where the native emitter adds its entries; the template writes this part in a form the emitter does not read')
    return xml.replace(anchor, addition + anchor, 1)


TREE = ('<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm>'
        '<a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>')


def emu(points):
    return int(round(points * EMU))


def clean(value):
    # XML 1.0 forbids most control characters; drop them rather than write a broken part.
    return re.sub(r'[\x00-\x08\x0b\x0c\x0e-\x1f]', '', value)


def text(value):
    return escape(clean(value))


def quoteattr(value):
    return _quoteattr(clean(value))


def image_type(data):
    """File extension from the image's own header, so a mislabelled file still gets the right content type."""
    if data[:8] == b'\x89PNG\r\n\x1a\n':
        return 'png'
    if data[:3] == b'\xff\xd8\xff':
        return 'jpeg'
    if data[:6] in (b'GIF87a', b'GIF89a'):
        return 'gif'
    return None


def xfrm(e, flip=''):
    return (f'<a:xfrm{flip}><a:off x="{emu(e["x"])}" y="{emu(e["y"])}"/>'
            f'<a:ext cx="{emu(e["width"])}" cy="{emu(e["height"])}"/></a:xfrm>')


def fill(value):
    return f'<a:solidFill><a:srgbClr val="{value.lstrip("#").upper()}"/></a:solidFill>' if value else '<a:noFill/>'


def outline(e):
    """A shape's own line: none unless the scene gives it a stroke."""
    if not e.get('stroke'):
        return '<a:ln><a:noFill/></a:ln>'
    return f'<a:ln w="{emu(e.get("strokeWeight", 1.5))}">{fill(e["stroke"])}{dash(e)}</a:ln>'


def dash(e):
    """A dashed or dotted line; solid lines write nothing, as before."""
    return {'dash': '<a:prstDash val="dash"/>', 'dot': '<a:prstDash val="sysDot"/>'}.get(e.get('dash'), '')


def face(font, code=False):
    """A run's typeface. A code run says it is fixed pitch, so an editor without the font substitutes a monospace one."""
    pitch = ' pitchFamily="49" charset="0"' if code else ''
    return f'<a:latin typeface={quoteattr(font)}{pitch}/><a:cs typeface={quoteattr(font)}{pitch}/>'


def lines_of(e):
    """The text as lines of (words, is_code) runs. Text without code is one plain run per line, as before."""
    lines = [[]]
    for run in e.get('runs') or [{'text': e['text'], 'code': False}]:
        for index, part in enumerate(run['text'].split('\n')):
            if index:
                lines.append([])
            if part:
                lines[-1].append((part, bool(run['code'])))
    return [line or [('', False)] for line in lines]


def right_to_left(words):
    """Whether the first letter belongs to a script written right to left, as rightToLeft in text-metrics.mjs."""
    return next((unicodedata.bidirectional(c) in ('R', 'AL') for c in words if unicodedata.category(c).startswith('L')), False)


def direction(words, align=None):
    """A paragraph's alignment and reading direction. Without an alignment it starts where its script starts."""
    rtl = right_to_left(words)
    side = {'left': 'l', 'center': 'ctr', 'right': 'r'}[align or ('right' if rtl else 'left')]
    return f' algn="{side}"' + (' rtl="1"' if rtl else '')


def inherited(words, align):
    """Paragraph properties for text that takes a placeholder's style: only right-to-left text says anything, and it keeps a centred style centred."""
    if not right_to_left(words):
        return ''
    return '<a:pPr rtl="1"/>' if align == 'ctr' else '<a:pPr algn="r" rtl="1"/>'


def bullet(words, size):
    """A line typed with a leading bullet, as (its words, its indent, its bullet). text-metrics.mjs measures the same hanging indent."""
    if not re.match(r'\u2022 \S', words):
        return words, ' marL="0" indent="0"', '<a:buNone/>'
    hang = emu(int(size * 0.9 + 0.5))
    return words[2:], f' marL="{hang}" indent="-{hang}"', '<a:buFont typeface="Arial"/><a:buChar char="\u2022"/>'


def paragraphs(e, font, code_font=None):
    strike = ' strike="sngStrike"' if e.get('strike') else ''

    def run(code):
        return (f'<a:rPr lang="en-US" sz="{int(round(e["fontSize"] * 100))}" b="{1 if e.get("bold") else 0}"{strike} dirty="0">'
                f'{fill(e["color"])}{face(code_font or font, True) if code else face(font)}</a:rPr>')

    def paragraph(line):
        indent, mark_ = ' marL="0" indent="0"', '<a:buNone/>'
        if not line[0][1]:
            first, indent, mark_ = bullet(line[0][0] + ''.join(words for words, _ in line[1:]), e['fontSize'])
            if 'buChar' in mark_:
                line = [(words, code) for words, code in [(line[0][0][2:], False)] + line[1:] if words]
        props = (f'<a:pPr{indent}{direction("".join(words for words, _ in line), e.get("align"))}><a:lnSpc><a:spcPct val="125000"/></a:lnSpc>'
                 f'<a:spcBef><a:spcPts val="0"/></a:spcBef><a:spcAft><a:spcPts val="0"/></a:spcAft>{mark_}</a:pPr>')
        return f'<a:p>{props}' + ''.join(f'<a:r>{run(code)}<a:t>{text(words)}</a:t></a:r>' for words, code in line) + '</a:p>'
    return ''.join(paragraph(line) for line in lines_of(e))


def body(e, font, inset, anchor, code_font=None):
    pad = emu(inset)
    return (f'<p:txBody><a:bodyPr wrap="square" lIns="{pad}" tIns="{pad}" rIns="{pad}" bIns="{pad}" anchor="{anchor}">'
            f'<a:noAutofit/></a:bodyPr><a:lstStyle/>{paragraphs(e, font, code_font)}</p:txBody>')


def non_visual(tag, number, name, extra='', inner='', descr=''):
    alt = f' descr={quoteattr(descr)}' if descr else ''
    return (f'<p:nv{tag}Pr><p:cNvPr id="{number}" name={quoteattr(name)}{alt}/>'
            f'<p:cNv{tag}Pr{extra}>{inner}</p:cNv{tag}Pr><p:nvPr/></p:nv{tag}Pr>')


def column(index):
    """Spreadsheet column letters for a zero-based index: 0 is A, 26 is AA."""
    letters, index = '', index + 1
    while index:
        index, rest = divmod(index - 1, 26)
        letters = chr(65 + rest) + letters
    return letters


def number(value):
    """A chart or cell value as text: whole numbers without a decimal point, others in their shortest exact form."""
    if isinstance(value, bool) or not isinstance(value, (int, float)) or value != value or value in (float('inf'), float('-inf')):
        raise ValueError(f'chart values are numbers, not {value!r}')
    return str(int(value)) if float(value).is_integer() and abs(value) < 1e15 else repr(float(value))


def workbook(categories, series):
    """A minimal workbook holding a chart's data: categories down column A, one column per series, names in row 1.

    PowerPoint opens it when the chart's data is edited. It is written with the standard library only.
    """
    strings, index, uses = [], {}, 0

    def shared(value):
        nonlocal uses
        uses += 1
        if value not in index:
            index[value] = len(strings)
            strings.append(value)
        return index[value]

    rows = ['<row r="1">' + ''.join(f'<c r="{column(i + 1)}1" t="s"><v>{shared(s["name"])}</v></c>' for i, s in enumerate(series)) + '</row>']
    for r, category in enumerate(categories, 2):
        cells = f'<c r="A{r}" t="s"><v>{shared(category)}</v></c>'
        cells += ''.join(f'<c r="{column(i + 1)}{r}"><v>{number(s["values"][r - 2])}</v></c>' for i, s in enumerate(series))
        rows.append(f'<row r="{r}">{cells}</row>')
    parts = {
        '[Content_Types].xml': (f'{HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
                                '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
                                '<Default Extension="xml" ContentType="application/xml"/>'
                                f'<Override PartName="/xl/workbook.xml" ContentType="{SHEET_CT}.sheet.main+xml"/>'
                                f'<Override PartName="/xl/worksheets/sheet1.xml" ContentType="{SHEET_CT}.worksheet+xml"/>'
                                f'<Override PartName="/xl/styles.xml" ContentType="{SHEET_CT}.styles+xml"/>'
                                f'<Override PartName="/xl/sharedStrings.xml" ContentType="{SHEET_CT}.sharedStrings+xml"/></Types>'),
        '_rels/.rels': rels_xml([('rId1', f'{REL}/officeDocument', 'xl/workbook.xml')]),
        'xl/workbook.xml': (f'{HEAD}<workbook xmlns="{SHEET_NS}" xmlns:r="{REL}"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>'),
        'xl/_rels/workbook.xml.rels': rels_xml([('rId1', f'{REL}/worksheet', 'worksheets/sheet1.xml'), ('rId2', f'{REL}/styles', 'styles.xml'),
                                                ('rId3', f'{REL}/sharedStrings', 'sharedStrings.xml')]),
        'xl/worksheets/sheet1.xml': (f'{HEAD}<worksheet xmlns="{SHEET_NS}"><dimension ref="A1:{column(len(series))}{len(categories) + 1}"/>'
                                     f'<sheetData>{"".join(rows)}</sheetData></worksheet>'),
        'xl/sharedStrings.xml': (f'{HEAD}<sst xmlns="{SHEET_NS}" count="{uses}" uniqueCount="{len(strings)}">'
                                 + ''.join(f'<si><t xml:space="preserve">{text(value)}</t></si>' for value in strings) + '</sst>'),
        'xl/styles.xml': (f'{HEAD}<styleSheet xmlns="{SHEET_NS}"><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>'
                          '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>'
                          '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>'
                          '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
                          '<cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs>'
                          '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>'),
    }
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, 'w', zipfile.ZIP_DEFLATED) as book:
        for name, value in parts.items():
            # A fixed date keeps the workbook's bytes the same for the same data.
            book.writestr(zipfile.ZipInfo(name, (1980, 1, 1, 0, 0, 0)), value.encode('utf-8'), zipfile.ZIP_DEFLATED)
    return buffer.getvalue()


def chart_xml(e, font):
    """A DrawingML chart part: a bar, line or pie chart whose cached values match its workbook, in the given colors and font."""
    kind, series = e['chartType'], e['series']
    categories = series[0]['labels']
    if any(s['labels'] != categories for s in series):
        raise ValueError(f'{e["id"]}: every series of a chart must share its category labels')
    if kind not in ('bar', 'line', 'pie'):
        raise ValueError(f'{e["id"]}: unsupported chart type {kind}')
    colors = [c.lstrip('#').upper() for c in e.get('colors') or ['000000']]
    size, ink, last = int(round(e.get('labelSize', 14) * 100)), e.get('ink', '#000000'), len(categories) + 1
    # Number format codes derived from the data by chart-preview.mjs, so the studio and the deck show the same numbers.
    formats = {'value': 'General', 'axis': 'General', 'percent': '0%', **e.get('formats', {})}
    face = f'<a:latin typeface={quoteattr(font)}/><a:cs typeface={quoteattr(font)}/>'

    def look(sz, bold=False):
        return f'sz="{sz}" b="{1 if bold else 0}">{fill(ink)}{face}'

    def props(sz=size, bold=False):
        return f'<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr {look(sz, bold)}</a:defRPr></a:pPr><a:endParaRPr lang="en-US"/></a:p></c:txPr>'

    def title(value, sz, bold, body='<a:bodyPr/>'):
        return (f'<c:title><c:tx><c:rich>{body}<a:lstStyle/><a:p><a:pPr><a:defRPr {look(sz, bold)}</a:defRPr></a:pPr>'
                f'<a:r><a:rPr lang="en-US" {look(sz, bold)}</a:rPr><a:t>{text(value)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title>')

    def labels(position, value=True, category=False, percent=False):
        leaders = '<c:showLeaderLines val="1"/>' if percent else ''
        shown = quoteattr(formats['percent' if percent else 'value'])
        return (f'<c:dLbls><c:numFmt formatCode={shown} sourceLinked="0"/><c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr>{props()}<c:dLblPos val="{position}"/><c:showLegendKey val="0"/>'
                f'<c:showVal val="{int(value)}"/><c:showCatName val="{int(category)}"/><c:showSerName val="0"/><c:showPercent val="{int(percent)}"/>'
                f'<c:showBubbleSize val="0"/>{leaders}</c:dLbls>')

    def points(values, convert):
        return f'<c:ptCount val="{len(values)}"/>' + ''.join(f'<c:pt idx="{i}"><c:v>{convert(v)}</c:v></c:pt>' for i, v in enumerate(values))

    def data(i, s):
        col = column(i + 1)
        if len(s['values']) != len(categories):
            raise ValueError(f'{e["id"]}: series {s["name"]} needs one value per category')
        name = (f'<c:tx><c:strRef><c:f>Sheet1!${col}$1</c:f><c:strCache><c:ptCount val="1"/><c:pt idx="0"><c:v>{text(s["name"])}</c:v></c:pt>'
                '</c:strCache></c:strRef></c:tx>')
        cats = f'<c:cat><c:strRef><c:f>Sheet1!$A$2:$A${last}</c:f><c:strCache>{points(categories, text)}</c:strCache></c:strRef></c:cat>'
        vals = (f'<c:val><c:numRef><c:f>Sheet1!${col}$2:${col}${last}</c:f><c:numCache><c:formatCode>General</c:formatCode>'
                f'{points(s["values"], number)}</c:numCache></c:numRef></c:val>')
        return name, cats, vals

    color = lambda i: colors[i % len(colors)]
    many = len(series) > 1
    sers = []
    for i, s in enumerate(series):
        name, cats, vals = data(i, s)
        head = f'<c:idx val="{i}"/><c:order val="{i}"/>{name}'
        if kind == 'bar':
            sers.append(f'<c:ser>{head}<c:spPr>{fill("#" + color(i))}<a:ln><a:noFill/></a:ln></c:spPr><c:invertIfNegative val="0"/>{labels("outEnd")}{cats}{vals}</c:ser>')
        elif kind == 'line':
            line = f'<a:ln w="{emu(2.25)}" cap="rnd">{fill("#" + color(i))}<a:round/></a:ln>'
            marker = f'<c:marker><c:symbol val="circle"/><c:size val="6"/><c:spPr>{fill("#" + color(i))}<a:ln><a:noFill/></a:ln></c:spPr></c:marker>'
            sers.append(f'<c:ser>{head}<c:spPr>{line}</c:spPr>{marker}{"" if many else labels("t")}{cats}{vals}<c:smooth val="0"/></c:ser>')
        else:
            # Each slice takes its own color, with a hairline of the background between slices.
            edge = f'<a:ln w="19050">{fill(e.get("bodyFill", "#FFFFFF"))}</a:ln>'
            slices = ''.join(f'<c:dPt><c:idx val="{k}"/><c:bubble3D val="0"/><c:spPr>{fill("#" + color(k))}{edge}</c:spPr></c:dPt>' for k in range(len(categories)))
            sers.append(f'<c:ser>{head}<c:spPr>{edge}</c:spPr>{slices}{labels("outEnd", value=False, category=True, percent=True)}{cats}{vals}</c:ser>')
    axes = '<c:axId val="500001"/><c:axId val="500002"/>'
    if kind == 'bar':
        body = f'<c:barChart><c:barDir val="col"/><c:grouping val="clustered"/><c:varyColors val="0"/>{"".join(sers)}<c:gapWidth val="60"/>{axes}</c:barChart>'
    elif kind == 'line':
        body = f'<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>{"".join(sers)}<c:marker val="1"/>{axes}</c:lineChart>'
    else:
        body = f'<c:pieChart><c:varyColors val="1"/>{"".join(sers)}<c:firstSliceAng val="0"/></c:pieChart>'
    rule = fill(e.get('ruleColor', '#BBBBBB'))
    if kind != 'pie':
        units = title(e['units'], size, False, '<a:bodyPr rot="-5400000" vert="horz"/>') if e.get('units') else ''
        body += ('<c:catAx><c:axId val="500001"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="b"/>'
                 '<c:numFmt formatCode="General" sourceLinked="1"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="low"/>'
                 f'<c:spPr><a:ln w="9525">{rule}</a:ln></c:spPr>{props()}<c:crossAx val="500002"/><c:crosses val="autoZero"/><c:auto val="1"/>'
                 '<c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="0"/></c:catAx>'
                 '<c:valAx><c:axId val="500002"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="l"/>'
                 f'<c:majorGridlines><c:spPr><a:ln w="6350">{rule}</a:ln></c:spPr></c:majorGridlines>{units}'
                 f'<c:numFmt formatCode={quoteattr(formats["axis"])} sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/>'
                 f'<c:spPr><a:ln><a:noFill/></a:ln></c:spPr>{props()}<c:crossAx val="500001"/><c:crosses val="autoZero"/><c:crossBetween val="between"/></c:valAx>')
    heading = title(e['title'], int(round(size * 1.15)), True) if e.get('title') else ''
    legend = f'<c:legend><c:legendPos val="b"/><c:overlay val="0"/>{props()}</c:legend>' if many and kind != 'pie' else ''
    none = '<c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr>'
    return (f'{HEAD}<c:chartSpace xmlns:c="{CHART_NS}" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="{REL}">'
            f'<c:date1904 val="0"/><c:lang val="en-US"/><c:roundedCorners val="0"/><c:chart>{heading}<c:autoTitleDeleted val="{0 if heading else 1}"/>'
            f'<c:plotArea><c:layout/>{body}{none}</c:plotArea>{legend}<c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart>{none}{props()}'
            '<c:externalData r:id="rId1"><c:autoUpdate val="0"/></c:externalData></c:chartSpace>')


class IconLibrary:
    """The brand's icon deck and index, opened once per emit and checked against its recorded hash."""

    def __init__(self, path, index):
        location = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'pptx_tools.py')
        spec = importlib.util.spec_from_file_location('harness_pptx_tools', location)
        self.tools = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.tools)
        with open(index, encoding='utf-8') as stream:
            listing = json.load(stream)
        self.package, data = self.tools.load(path)
        if hashlib.sha256(data).hexdigest() != listing['sourceSha256']:
            raise ValueError('Icon source changed; rebuild the index')
        self.entries = {entry['id']: entry for entry in listing['entries']}

    def group(self, ident):
        entry = self.entries.get(ident)
        if entry is None:
            raise ValueError(f'unknown icon {ident}')
        return entry, self.tools.native_group(self.package, entry)


class Slide:
    def __init__(self, spec, plan, chosen, library=None, charts=None):
        self.spec, self.plan, self.title_type, self.library = spec, plan, chosen['title'], library
        # Chart parts written for the whole deck, shared between slides so each gets its own number.
        self.charts = charts if charts is not None else []
        # Element IDs that fill the layout's subtitle placeholders, paired with each placeholder's idx.
        self.placeholders = dict(zip(spec.get('placeholders', []), chosen['subtitles']))
        # How each of them aligns its text, which right-to-left words turn around.
        self.aligned = dict(zip(spec.get('placeholders', []), (box and box['align'] for box in chosen['subtitleBoxes'])))
        self.title_align = chosen['titleBox'] and chosen['titleBox']['align']
        # Image IDs that fill the layout's picture placeholders, paired with each slot's idx and size.
        self.slots = dict(zip(spec.get('pictures', []), chosen['slots']))
        self.numbers, self.next = {}, 2
        self.rels, self.media = [], {}
        self.report = {'id': spec['id'], 'titlePlaceholder': False, 'attached': [], 'unattached': [], 'groups': [], 'icons': [], 'charts': []}
        self.elements = {e['id']: e for e in spec['elements']}
        for e in spec['elements']:
            self.number(e['id'])

    def number(self, key):
        if key not in self.numbers:
            self.numbers[key] = self.next
            self.next += 1
        return self.numbers[key]

    def relate(self, kind, target):
        self.rels.append((f'rId{len(self.rels) + 1}', kind, target))
        return self.rels[-1][0]

    def title(self, e):
        if not self.title_type:
            # A chosen layout without a title placeholder (a closing or logo slide) shows no title; the slide keeps it as its name.
            if not self.spec.get('layout'):
                return self.textbox(e)
            self.name = e['text']
            return ''
        self.report['titlePlaceholder'] = True
        style, place, look = self.plan.get('titleStyle'), '<p:spPr/>', None
        if style:
            # The generated layout holds the brand's title box and style. A title that differs says so itself.
            if any(emu(e[k]) != emu(style[k]) for k in ('x', 'y', 'width', 'height')):
                place = f'<p:spPr>{xfrm(e)}</p:spPr>'
            same = all(e.get(k) == style[k] for k in ('fontSize', 'bold', 'color')) and not any(e.get(k) for k in ('fill', 'strike', 'runs')) and e.get('align', 'left') == 'left'
            if not same:
                place = f'<p:spPr>{xfrm(e)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>{fill(e.get("fill"))}</p:spPr>'
                look = body(e, self.plan['font'], 3.6, 't', self.plan.get('codeFont'))
        lines = ''.join(f'<a:p>{inherited(line, self.title_align)}<a:r><a:rPr lang="en-US" dirty="0"/><a:t>{text(line)}</a:t></a:r></a:p>' for line in e['text'].split('\n'))
        look = look or f'<p:txBody><a:bodyPr/><a:lstStyle/>{lines}</p:txBody>'
        return (f'<p:sp><p:nvSpPr><p:cNvPr id="{self.numbers[e["id"]]}" name={quoteattr(e["id"])}/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr>'
                f'<p:nvPr><p:ph type="{self.title_type}"/></p:nvPr></p:nvSpPr>{place}{look}</p:sp>')

    def placeholder(self, e):
        """Text written into one of the layout's own subtitle placeholders, inheriting its position and style; code keeps its font."""
        def run(code):
            return f'<a:rPr lang="en-US" dirty="0">{face(self.plan.get("codeFont", "Courier New"), True)}</a:rPr>' if code else '<a:rPr lang="en-US" dirty="0"/>'
        lines = ''.join(f'<a:p>{inherited("".join(words for words, _ in line), self.aligned[e["id"]])}' + ''.join(f'<a:r>{run(code)}<a:t>{text(words)}</a:t></a:r>' for words, code in line) + '</a:p>'
                        for line in lines_of(e))
        return (f'<p:sp><p:nvSpPr><p:cNvPr id="{self.numbers[e["id"]]}" name={quoteattr(e["id"])}/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr>'
                f'<p:nvPr><p:ph type="subTitle" idx="{self.placeholders[e["id"]]}"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/>{lines}</p:txBody></p:sp>')

    def textbox(self, e):
        names = non_visual('Sp', self.numbers[e['id']], e['id'], ' txBox="1"')
        return (f'<p:sp>{names}<p:spPr>{xfrm(e)}'
                f'<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>{fill(e.get("fill"))}</p:spPr>{body(e, self.plan["font"], 3.6, "t", self.plan.get("codeFont"))}</p:sp>')

    def shape(self, e):
        preset = e.get('shape', 'rect')
        if preset not in PRESETS:
            raise ValueError(f'{e["id"]}: unsupported shape {preset}')
        # Rectangles pad text by the brand inset; other presets already confine text to an inner area.
        inset = self.plan.get('shapeInset', 3.6) if preset in ('rect', 'roundRect') else 3.6
        inner = body(e, self.plan['font'], inset, 'ctr', self.plan.get('codeFont')) if e.get('text') else ''
        # A chevron's point depth follows its shorter side by default; pin it to a fifth of the width so text has room.
        guides = ''
        if preset == 'chevron':
            depth = int(round(20000 * e['width'] / min(e['width'], e['height'])))
            guides = f'<a:gd name="adj" fmla="val {depth}"/>'
        return (f'<p:sp>{non_visual("Sp", self.numbers[e["id"]], e["id"])}<p:spPr>{xfrm(e)}<a:prstGeom prst="{preset}"><a:avLst>{guides}</a:avLst></a:prstGeom>'
                f'{fill(e.get("fill"))}{outline(e)}</p:spPr>{inner}</p:sp>')

    def side(self, target, point):
        """Which side of the target shape a line end touches, if any."""
        edges = {'left': (target['x'], None), 'right': (target['x'] + target['width'], None),
                 'top': (None, target['y']), 'bottom': (None, target['y'] + target['height'])}
        for name, (x, y) in edges.items():
            on_x = x is not None and abs(point[0] - x) <= 1 and target['y'] - 1 <= point[1] <= target['y'] + target['height'] + 1
            on_y = y is not None and abs(point[1] - y) <= 1 and target['x'] - 1 <= point[0] <= target['x'] + target['width'] + 1
            if on_x or on_y:
                return name
        return None

    def line(self, e):
        # The compiler pads a flat line to one point; a connector is exactly flat.
        width = 0 if e['width'] <= 1 < e['height'] else e['width']
        height = 0 if e['height'] <= 1 < e['width'] else e['height']
        flat = dict(e, width=width, height=height)
        start = (e['x'] + (width if e.get('flipH') else 0), e['y'] + (height if e.get('flipV') else 0))
        end = (e['x'] + (0 if e.get('flipH') else width), e['y'] + (0 if e.get('flipV') else height))
        link, joined = self.plan_connectors.get(e['id']), ''
        if link:
            for tag, node, point in (('stCxn', link['from'], start), ('endCxn', link['to'], end)):
                target = self.elements.get(node)
                site, number = None, self.numbers.get(node)
                if target and target['type'] == 'shape':
                    site = SITES.get(target.get('shape', 'rect'), {}).get(self.side(target, point))
                elif target and target['type'] == 'text':
                    # A text box is a rectangle with the usual four sites; the compiler sizes it to its words.
                    site = SITES['rect'].get(self.side(target, point))
                elif target and target['type'] == 'icon' and target.get('style') != 'plain':
                    # A group has no connection sites, but the disc or ring inside an icon does.
                    site, number = SITES['ellipse'].get(self.side(target, point)), self.number(f'{node}#1')
                if site is None:
                    joined = ''
                    break
                joined += f'<a:{tag} id="{number}" idx="{site}"/>'
            self.report['attached' if joined else 'unattached'].append(e['id'])
        arrow = '<a:tailEnd type="triangle"/>' if e.get('arrow') else ''
        preset = ROUTES.get(e.get('route')) if width and height else None
        if preset:
            # Connector 3 runs across, down, across; connector 2 turns once, across then down.
            preset += '2' if e.get('turns') == 1 else '3'
        if preset and e.get('lead') == 'vertical':
            # Both presets lead off across. To lead off down, the connector is turned a quarter turn about its
            # middle: the frame is written unturned, with its width and height swapped.
            dx, dy = end[0] - start[0], end[1] - start[1]
            box = {'x': e['x'] + (width - height) / 2, 'y': e['y'] + (height - width) / 2, 'width': height, 'height': width}
            frame = xfrm(box, ' rot="5400000"' + (' flipH="1"' if dy < 0 else '') + (' flipV="1"' if dx > 0 else ''))
        else:
            frame = xfrm(flat, (' flipH="1"' if e.get('flipH') else '') + (' flipV="1"' if e.get('flipV') else ''))
        return (f'<p:cxnSp>{non_visual("CxnSp", self.numbers[e["id"]], e["id"], inner=joined)}<p:spPr>{frame}'
                f'<a:prstGeom prst="{preset or "straightConnector1"}"><a:avLst/></a:prstGeom><a:ln w="{emu(e.get("weight", 2))}">'
                f'{fill(e.get("color", "#000000"))}{dash(e)}{arrow}</a:ln></p:spPr></p:cxnSp>')

    def table(self, e):
        """A native table: one graphic frame, a grid of editable cells, a filled header row and hairlines between rows."""
        rows, font = e['rows'], self.plan['font']
        widths = e.get('columnWidths') or [e['width'] / len(rows[0])] * len(rows[0])
        heights = e.get('rowHeights') or [e['height'] / len(rows)] * len(rows)
        pad, size, rule = emu(e.get('padding', 3.6)), int(round(e.get('fontSize', 18) * 100)), fill(e.get('ruleColor', '#BBBBBB'))

        def cell(value, row):
            head = row == 0
            ink = e.get('headerColor' if head else 'color', '#000000')
            back = e.get('headerFill') if head else e.get('bodyFill')

            def paragraph(line):
                line, indent, mark_ = bullet(line, size / 100)
                # An ordinary line says nothing, as before: a table cell starts at the left and has no bullet.
                props = f'<a:pPr{indent if "buChar" in mark_ else ""}{direction(line)}>{mark_ if "buChar" in mark_ else ""}</a:pPr>' if 'buChar' in mark_ or right_to_left(line) else ''
                return (f'<a:p>{props}<a:r><a:rPr lang="en-US" sz="{size}" b="{1 if head else 0}" dirty="0">{fill(ink)}<a:latin typeface={quoteattr(font)}/>'
                        f'<a:cs typeface={quoteattr(font)}/></a:rPr><a:t>{text(line)}</a:t></a:r></a:p>')
            lines = ''.join(paragraph(line) for line in value.split('\n'))
            # A border between two rows belongs to both cells, so the line under a row is also written as the top of the next.
            none, hair = '<a:{0} w="0"><a:noFill/></a:{0}>', '<a:{0} w="9525">' + rule + '</a:{0}>'
            edge = ''.join((hair if side == 'lnB' and not head or side == 'lnT' and row > 1 else none).format(side) for side in ('lnL', 'lnR', 'lnT', 'lnB'))
            return (f'<a:tc><a:txBody><a:bodyPr/><a:lstStyle/>{lines}</a:txBody><a:tcPr marL="{pad}" marR="{pad}" marT="{pad}" marB="{pad}" anchor="ctr">'
                    f'{edge}{fill(back)}</a:tcPr></a:tc>')

        grid = ''.join(f'<a:gridCol w="{emu(w)}"/>' for w in widths)
        body = ''.join(f'<a:tr h="{emu(heights[r])}">{"".join(cell(value, r) for value in row)}</a:tr>' for r, row in enumerate(rows))
        return (f'<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="{self.numbers[e["id"]]}" name={quoteattr(e["id"])}/>'
                '<p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>'
                f'<p:xfrm><a:off x="{emu(e["x"])}" y="{emu(e["y"])}"/><a:ext cx="{emu(e["width"])}" cy="{emu(e["height"])}"/></p:xfrm>'
                '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table">'
                f'<a:tbl><a:tblPr firstRow="1"/><a:tblGrid>{grid}</a:tblGrid>{body}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>')

    def chart(self, e):
        """A native chart: a graphic frame pointing at a chart part, which keeps its data in an embedded workbook."""
        series = e['series']
        xml = chart_xml(e, self.plan['font'])
        number_ = len(self.charts) + 1
        part, book = f'ppt/charts/harnessChart{number_}.xml', f'ppt/embeddings/harnessChart{number_}.xlsx'
        self.charts.append({'part': part, 'xml': xml, 'workbook': book, 'data': workbook(series[0]['labels'], series)})
        rel = self.relate(f'{REL}/chart', f'../charts/harnessChart{number_}.xml')
        kind = e['chartType'].capitalize()
        about = f'{kind} chart: {e["title"]}' if e.get('title') else f'{kind} chart of {", ".join(s["name"] for s in series)}'
        self.report['charts'].append({'id': e['id'], 'kind': e['chartType'], 'part': part, 'workbook': book, 'series': len(series), 'categories': len(series[0]['labels'])})
        return (f'<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="{self.numbers[e["id"]]}" name={quoteattr(e["id"])} descr={quoteattr(about)}/>'
                '<p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>'
                f'<p:xfrm><a:off x="{emu(e["x"])}" y="{emu(e["y"])}"/><a:ext cx="{emu(e["width"])}" cy="{emu(e["height"])}"/></p:xfrm>'
                f'<a:graphic><a:graphicData uri="{CHART_NS}"><c:chart xmlns:c="{CHART_NS}" r:id="{rel}"/></a:graphicData></a:graphic></p:graphicFrame>')

    def embed(self, e):
        with open(e['path'], 'rb') as stream:
            data = stream.read()
        extension = image_type(data)
        if not extension:
            raise ValueError(f'{e["id"]}: use a PNG, JPEG or GIF image')
        name = f'harness-{hashlib.sha256(data).hexdigest()[:16]}.{extension}'
        self.media[name] = data
        return self.relate(f'{REL}/image', f'../media/{name}')

    def slot_picture(self, e):
        """A picture in the layout's own picture placeholder: it takes the slot's place and shape, cropped to fill it."""
        idx, width, height = self.slots[e['id']]
        rel, crop = self.embed(e), ''
        if width and height:
            ratio, slot = e['pixelWidth'] / e['pixelHeight'], width / height
            trim = int(round((1 - (slot / ratio if ratio > slot else ratio / slot)) / 2 * 100000))
            crop = f'<a:srcRect l="{trim}" r="{trim}"/>' if ratio > slot else f'<a:srcRect t="{trim}" b="{trim}"/>'
        return (f'<p:pic><p:nvPicPr><p:cNvPr id="{self.numbers[e["id"]]}" name={quoteattr(e["id"])} descr={quoteattr(e["alt"])}/>'
                f'<p:cNvPicPr><a:picLocks noGrp="1" noChangeAspect="1"/></p:cNvPicPr><p:nvPr><p:ph type="pic" idx="{idx}"/></p:nvPr></p:nvPicPr>'
                f'<p:blipFill><a:blip r:embed="{rel}"/>{crop}<a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr/></p:pic>')

    def picture(self, e):
        rel = self.embed(e)
        box, crop = dict(e), ''
        ratio, slot = e['pixelWidth'] / e['pixelHeight'], e['width'] / e['height']
        if e.get('fit', 'contain') == 'contain':
            if ratio > slot:
                box['height'] = e['width'] / ratio
                box['y'] = e['y'] + (e['height'] - box['height']) / 2
            else:
                box['width'] = e['height'] * ratio
                box['x'] = e['x'] + (e['width'] - box['width']) / 2
        elif ratio > slot:
            trim = int(round((1 - slot / ratio) / 2 * 100000))
            crop = f'<a:srcRect l="{trim}" r="{trim}"/>'
        else:
            trim = int(round((1 - ratio / slot) / 2 * 100000))
            crop = f'<a:srcRect t="{trim}" b="{trim}"/>'
        locks = '<a:picLocks noChangeAspect="1"/>'
        return (f'<p:pic>{non_visual("Pic", self.numbers[e["id"]], e["id"], inner=locks, descr=e["alt"])}'
                f'<p:blipFill><a:blip r:embed="{rel}"/>{crop}<a:stretch><a:fillRect/></a:stretch></p:blipFill>'
                f'<p:spPr>{xfrm(box)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>')

    def restyle(self, group, e):
        """Recolor a library icon, and redraw its disc as a ring or drop it. Returns a new width/height ratio when the bounds change.

        Library icons are a filled disc with light geometry on top. Parts in the disc's color that are not the disc are cut-outs.
        """
        style, color = e.get('style'), e.get('color')
        if not style and not color:
            return None
        tools = self.library.tools
        A, P = '{' + tools.NS['a'] + '}', '{' + tools.NS['p'] + '}'
        shapes, frame = group.findall('p:sp', tools.NS), group.find('p:grpSpPr/a:xfrm', tools.NS)
        extent, disc = frame.find('a:chExt', tools.NS), None
        if shapes:
            first = shapes[0]
            preset, size = first.find('p:spPr/a:prstGeom', tools.NS), first.find('p:spPr/a:xfrm/a:ext', tools.NS)
            fill = first.find('p:spPr/a:solidFill/a:srgbClr', tools.NS)
            if preset is not None and preset.get('prst') == 'ellipse' and size is not None and fill is not None and int(size.get('cx')) >= .9 * int(extent.get('cx')) and int(size.get('cy')) >= .9 * int(extent.get('cy')):
                disc = first
        style = (style or 'solid') if disc is not None else 'bare'
        old = disc.find('p:spPr/a:solidFill/a:srgbClr', tools.NS).get('val').upper() if disc is not None else None
        tint = (color or '#' + (old or '000000')).lstrip('#').upper()
        if style == 'bare':
            # No disc to work with: the icon is already bare geometry, so only its color changes.
            for node in group.iter(A + 'srgbClr'):
                node.set('val', tint)
            return None
        if style == 'solid':
            glyph = e.get('glyph', '#FFFFFF').lstrip('#').upper()
            for node in group.iter(A + 'srgbClr'):
                value = node.get('val', '').upper()
                node.set('val', tint if value == old else glyph if value == 'FFFFFF' else value)
            return None
        surface = e.get('surface', '#FFFFFF').lstrip('#').upper()
        for node in group.iter(A + 'srgbClr'):
            value = node.get('val', '').upper()
            node.set('val', surface if value == old else tint if value == 'FFFFFF' else value)
        if style == 'outline':
            properties = disc.find('p:spPr', tools.NS)
            for name in ('solidFill', 'ln'):
                for node in properties.findall('a:' + name, tools.NS):
                    properties.remove(node)
            tools.E.SubElement(properties, A + 'noFill')
            line = tools.E.SubElement(properties, A + 'ln', w='25400')
            tools.E.SubElement(tools.E.SubElement(line, A + 'solidFill'), A + 'srgbClr', val=tint)
            return None
        # Plain: drop the disc and enlarge the geometry by the same factor for every icon, so a set of icons stays one size.
        group.remove(disc)
        offset, keep = frame.find('a:chOff', tools.NS), .7
        width, height = int(extent.get('cx')), int(extent.get('cy'))
        offset.attrib.update(x=str(round(int(offset.get('x')) + width * (1 - keep) / 2)), y=str(round(int(offset.get('y')) + height * (1 - keep) / 2)))
        extent.attrib.update(cx=str(round(width * keep)), cy=str(round(height * keep)))
        return None

    def icon(self, e):
        """Native library geometry as one group, fitted inside its slot without changing its proportions."""
        if self.library is None:
            raise ValueError(f'{e["id"]}: the plan names no icon library')
        entry, group = self.library.group(e['icon'])
        tools, ratio = self.library.tools, entry['bounds'][2] / entry['bounds'][3]
        ratio = self.restyle(group, e) or ratio
        width = e['width'] if ratio >= 1 else e['height'] * ratio
        height = width / ratio
        frame = group.find('p:grpSpPr/a:xfrm', tools.NS)
        frame.find('a:off', tools.NS).attrib.update(x=str(emu(e['x'] + (e['width'] - width) / 2)), y=str(emu(e['y'] + (e['height'] - height) / 2)))
        frame.find('a:ext', tools.NS).attrib.update(cx=str(emu(width)), cy=str(emu(height)))
        tools.scale_text(group)
        remap = {}
        for index, node in enumerate(group.iter('{' + tools.NS['p'] + '}cNvPr')):
            fresh = self.numbers[e['id']] if index == 0 else self.number(f'{e["id"]}#{index}')
            remap[node.get('id')] = str(fresh)
            node.set('id', str(fresh))
            if index == 0:
                node.set('name', e['id'])
            else:
                node.set('name', f'{e["id"]}_part{index}')
        for node in group.iter():
            if node.tag in ('{' + tools.NS['a'] + '}stCxn', '{' + tools.NS['a'] + '}endCxn'):
                if node.get('id') not in remap:
                    raise ValueError(f'{e["id"]}: icon connector points outside the icon')
                node.set('id', remap[node.get('id')])
        fills = {node.get('val').upper() for node in group.iter('{' + tools.NS['a'] + '}srgbClr') if node.get('val')}
        if e.get('style') in ('outline', 'plain'):
            # Cut-outs are drawn in the surface color on purpose, so they are not reported as part of the icon.
            fills.discard(e.get('surface', '#FFFFFF').lstrip('#').upper())
        fills = sorted(fills)
        self.report['icons'].append({'id': e['id'], 'icon': e['icon'], 'label': entry['label'], 'colors': fills})
        return tools.E.tostring(group, encoding='unicode')

    def element(self, e):
        if e['type'] == 'text':
            if e['id'] in self.placeholders:
                return self.placeholder(e)
            return self.title(e) if e.get('role') == 'title' else self.textbox(e)
        if e['type'] == 'shape':
            return self.shape(e)
        if e['type'] == 'line':
            return self.line(e)
        if e['type'] == 'image':
            return self.slot_picture(e) if e['id'] in self.slots else self.picture(e)
        if e['type'] == 'icon':
            return self.icon(e)
        if e['type'] == 'table':
            return self.table(e)
        if e['type'] == 'chart':
            return self.chart(e)
        raise ValueError(f'{e["id"]}: the native emitter does not write {e["type"]} objects yet; use pptx render')

    def grouped(self):
        """Return the slide's drawing order as a tree: element IDs and (group, children) pairs."""
        order = [e['id'] for e in self.spec['elements']]
        groups = sorted(self.spec.get('groups', []), key=lambda g: len(g['members']))
        tree = list(order)
        for group in groups:
            members = set(group['members'])
            if len(members) < 2 or not members <= set(order):
                raise ValueError(f'{group["id"]}: a group needs two or more elements of its slide')
            if group['id'] in self.elements:
                raise ValueError(f'group ID {group["id"]} repeats an element ID')
            if any(self.elements[m].get('role') == 'title' for m in members):
                raise ValueError(f'{group["id"]}: the title cannot be grouped; it belongs to the layout placeholder')

            def covered(node):
                return node in members if isinstance(node, str) else set(flatten(node)) <= members

            picked = [node for node in tree if covered(node)]
            if set(flatten(picked)) != members:
                raise ValueError(f'{group["id"]}: groups may nest but not partly overlap')
            position = tree.index(picked[0])
            if tree[position:position + len(picked)] != picked:
                raise ValueError(f'{group["id"]}: members must be consecutive in drawing order, or grouping would restack them')
            tree = [node for node in tree if not covered(node)]
            tree.insert(position, (group['id'], picked))
        return tree

    def draw(self, node):
        if isinstance(node, str):
            return self.draw_element(node)
        name, children = node
        boxes = [self.elements[i] for i in flatten(children)]
        left, top = min(b['x'] for b in boxes), min(b['y'] for b in boxes)
        right, bottom = max(b['x'] + b['width'] for b in boxes), max(b['y'] + b['height'] for b in boxes)
        frame = f'x="{emu(left)}" y="{emu(top)}"', f'cx="{emu(right - left)}" cy="{emu(bottom - top)}"'
        self.report['groups'].append(name)
        return (f'<p:grpSp>{non_visual("GrpSp", self.number(name), name)}<p:grpSpPr><a:xfrm><a:off {frame[0]}/><a:ext {frame[1]}/>'
                f'<a:chOff {frame[0]}/><a:chExt {frame[1]}/></a:xfrm></p:grpSpPr>{"".join(self.draw(child) for child in children)}</p:grpSp>')

    def draw_element(self, key):
        return self.element(self.elements[key])

    def xml(self):
        self.plan_connectors = {c['id']: c for c in self.spec.get('connectors', [])}
        self.name = None
        shapes = ''.join(self.draw(node) for node in self.grouped())
        name = f' name={quoteattr(" ".join(self.name.split()))}' if self.name else ''
        background = f'<p:bg><p:bgPr>{fill(self.plan["canvasBackground"])}<a:effectLst/></p:bgPr></p:bg>' if self.plan.get('canvasBackground') else ''
        return (f'{HEAD}<p:sld {NS}><p:cSld{name}>{background}<p:spTree>{TREE}{shapes}</p:spTree></p:cSld>'
                '<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>')


def flatten(nodes):
    for node in nodes if isinstance(nodes, list) else [nodes]:
        if isinstance(node, str):
            yield node
        else:
            yield from flatten(node[1])


def notes_xml(value):
    lines = ''.join(f'<a:p>{inherited(line, None)}<a:r><a:rPr lang="en-US" dirty="0"/><a:t>{text(line)}</a:t></a:r></a:p>' for line in value.split('\n'))
    return (f'{HEAD}<p:notes {NS}><p:cSld><p:spTree>{TREE}'
            '<p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide Image"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr>'
            '<p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr/></p:sp>'
            '<p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr>'
            f'<p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/>{lines}</p:txBody></p:sp>'
            '</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>')


def rels_xml(items):
    rows = ''.join(f'<Relationship Id="{i}" Type="{kind}" Target={quoteattr(target)}/>' for i, kind, target in items)
    return f'{HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">{rows}</Relationships>'


def rels_path(part):
    folder, name = posixpath.split(part)
    return posixpath.join(folder, '_rels', name + '.rels')


def reachable(parts):
    """Every part reachable from the package root through internal relationships."""
    seen, queue = set(), ['']
    while queue:
        part = queue.pop()
        rels = rels_path(part) if part else '_rels/.rels'
        if rels not in parts:
            continue
        seen.add(rels)
        for tag in re.findall(TAG('Relationship'), parts[rels].decode('utf-8')):
            target = re.search(r'Target="([^"]*)"', tag)
            if not target or 'TargetMode="External"' in tag:
                continue
            path = target.group(1)
            path = path[1:] if path.startswith('/') else posixpath.normpath(posixpath.join(posixpath.dirname(part), path))
            if path in parts and path not in seen:
                seen.add(path)
                queue.append(path)
    return seen


A = '{http://schemas.openxmlformats.org/drawingml/2006/main}'
P = '{http://schemas.openxmlformats.org/presentationml/2006/main}'


def holders(root):
    """Every placeholder shape of a layout or master, as (type, idx, shape)."""
    found = []
    for shape in root.iter(f'{P}sp'):
        tag = shape.find(f'{P}nvSpPr/{P}nvPr/{P}ph')
        if tag is not None:
            found.append((tag.get('type', 'obj'), tag.get('idx'), shape))
    return found


def placeholder_box(shape, master, kind):
    """A placeholder's box in points and its first-level type style, following it from the layout to the master and the master's text styles.

    None when the template gives no size anywhere, so nothing is measured against a guess.
    """
    family = {'title': ('title', 'ctrTitle'), 'subTitle': ('subTitle', 'body')}['title' if kind in ('title', 'ctrTitle') else 'subTitle']
    parent = next((s for want in family for t, _, s in holders(master) if t == want), None)
    chain = [s for s in (shape, parent) if s is not None]
    frame = next((x for x in (s.find(f'{P}spPr/{A}xfrm') for s in chain) if x is not None and x.find(f'{A}off') is not None and x.find(f'{A}ext') is not None), None)
    if frame is None:
        return None
    levels = [s.find(f'{P}txBody/{A}lstStyle/{A}lvl1pPr') for s in chain]
    levels.append(master.find(f'{P}txStyles/{P}{"titleStyle" if family[0] == "title" else "bodyStyle"}/{A}lvl1pPr'))
    levels = [x for x in levels if x is not None]
    bodies = [x for x in (s.find(f'{P}txBody/{A}bodyPr') for s in chain) if x is not None]

    def style(name, missing):
        return next((x.get(name) for x in (level.find(f'{A}defRPr') for level in levels) if x is not None and x.get(name) is not None), missing)

    def inset(name, missing):
        return int(next((x.get(name) for x in bodies if x.get(name) is not None), missing)) / EMU
    spacing = next((x for x in (level.find(f'{A}lnSpc/{A}spcPct') for level in levels) if x is not None), None)
    at, size = frame.find(f'{A}off'), frame.find(f'{A}ext')
    return {'x': int(at.get('x')) / EMU, 'y': int(at.get('y')) / EMU, 'width': int(size.get('cx')) / EMU, 'height': int(size.get('cy')) / EMU,
            'left': inset('lIns', 91440), 'right': inset('rIns', 91440), 'top': inset('tIns', 45720), 'bottom': inset('bIns', 45720),
            'size': int(style('sz', 1800)) / 100, 'bold': style('b', '0') in ('1', 'true'), 'caps': style('cap', 'none') == 'all',
            'lineMultiple': float(spacing.get('val').rstrip('%')) / (100 if spacing.get('val').endswith('%') else 100000) if spacing is not None else 1.0,
            'align': next((level.get('algn') for level in levels if level.get('algn')), 'l')}


def helper(name):
    """A module shared by the new-deck writers, from beside this file."""
    spec = importlib.util.spec_from_file_location(f'harness_{name}', os.path.join(os.path.dirname(os.path.abspath(__file__)), f'{name}.py'))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def emit(template, plan_path, output, layout_part=None):
    """Write the deck, or with no plan list the template's layouts."""
    if plan_path is None:
        plan = {'layoutPart': layout_part}
    else:
        with open(plan_path, encoding='utf-8') as stream:
            plan = json.load(stream)
    with zipfile.ZipFile(template) as source:
        parts = {i.filename: source.read(i) for i in source.infolist() if not i.is_dir()}
    layout, finish = plan['layoutPart'], helper('pptx_finish')
    if layout not in parts:
        raise ValueError(f'Template has no {layout}')
    if plan.get('titleStyle'):
        finish.add_title_placeholder(parts, plan['titleStyle'])
    presentation = parts['ppt/presentation.xml'].decode('utf-8')
    for stale in ('p14:sectionLst', 'p:custShowLst'):
        presentation = re.sub(rf'<{stale}\b.*?</{stale}>', '', presentation, flags=re.S)
    pres_rels = parts['ppt/_rels/presentation.xml.rels'].decode('utf-8')
    pres_rels = re.sub(TAG('Relationship'), lambda m: '' if re.search(r'Type="[^"]*/relationships/slide"', m.group(0)) else m.group(0), pres_rels)
    used = {int(n) for n in re.findall(r'Id="rId(\d+)"', pres_rels)}
    for name in [n for n in parts if re.match(r'ppt/slides/(_rels/)?slide\d+\.xml', n)]:
        del parts[name]

    def tidy(name):
        return re.sub(r'\s+', ' ', name).strip()

    def describe(part):
        """A layout's name, its title placeholder type and the idx of each subtitle placeholder, in order."""
        xml = parts[part].decode('utf-8')
        name = re.search(r'<p:cSld\b[^>]*name="([^"]*)"', xml)
        title = re.search(r'<p:ph\b[^>]*type="(title|ctrTitle)"', xml)
        subtitles = sorted(int(re.search(r'idx="(\d+)"', tag).group(1)) for tag in re.findall(r'<p:ph\b[^>]*>', xml) if 'type="subTitle"' in tag and 'idx=' in tag)
        # Each picture placeholder's idx and size, in the order the layout lists them.
        slots = []
        for shape in re.findall(r'<p:sp>.*?</p:sp>', xml, flags=re.S):
            tag = re.search(r'<p:ph\b[^>]*>', shape)
            if tag and 'type="pic"' in tag.group(0) and 'idx=' in tag.group(0):
                size = re.search(r'<a:ext cx="(\d+)" cy="(\d+)"', shape)
                slots.append((int(re.search(r'idx="(\d+)"', tag.group(0)).group(1)), int(size.group(1)) if size else 0, int(size.group(2)) if size else 0))
        pictures = len([tag for tag in re.findall(r'<p:ph\b[^>]*>', xml) if 'type="pic"' in tag])
        # Any other content placeholder (a body, table or chart area) would sit empty under a composed canvas.
        chrome = ('title', 'ctrTitle', 'subTitle', 'pic', 'ftr', 'sldNum', 'dt')
        bodies = len([tag for tag in re.findall(r'<p:ph\b[^>]*>', xml) if not any(f'type="{kind}"' in tag for kind in chrome)])
        # Where the title sits, so a layout can be matched to the default one. None means it is inherited from the master.
        frame = None
        for shape in re.findall(r'<p:sp>.*?</p:sp>', xml, flags=re.S):
            if re.search(r'<p:ph\b[^>]*type="(title|ctrTitle)"', shape):
                at, size = re.search(r'<a:off x="(-?\d+)" y="(-?\d+)"', shape), re.search(r'<a:ext cx="(\d+)" cy="(\d+)"', shape)
                frame = (at.groups() + size.groups()) if at and size else None
                break
        # Each text placeholder's box and type style, so words can be measured where the template puts them.
        held, over = holders(ET.fromstring(parts[part])), master_root()
        boxes = [next((placeholder_box(s, over, 'subTitle') for t, i, s in held if t == 'subTitle' and i == str(idx)), None) for idx in subtitles]
        heading = next((placeholder_box(s, over, 'title') for t, _, s in held if t in ('title', 'ctrTitle')), None)
        return {'titleBox': heading, 'subtitleBoxes': boxes, 'part': part, 'name': tidy(html.unescape(name.group(1))) if name else part, 'title': title.group(1) if title else None, 'subtitles': subtitles, 'pictures': pictures, 'slots': slots, 'bodies': bodies, 'frame': frame}

    # A template can carry several masters that reuse layout names. Only the default layout's master is offered,
    # so a cover cannot land on a different master's artwork.
    def master_of(part):
        rels = parts.get(rels_path(part), b'').decode('utf-8')
        for tag in re.findall(TAG('Relationship'), rels):
            if '/slideMaster"' in tag:
                return posixpath.normpath(posixpath.join(posixpath.dirname(part), re.search(r'Target="([^"]*)"', tag).group(1)))
        return None

    family = master_of(layout)

    @functools.lru_cache(maxsize=None)
    def master_root():
        return ET.fromstring(parts[family]) if family in parts else ET.Element('none')

    candidates = [n for n in sorted(parts, key=lambda n: (len(n), n)) if re.fullmatch(r'ppt/slideLayouts/slideLayout\d+\.xml', n) and master_of(n) == family]
    layouts = [describe(n) for n in candidates]
    for item in layouts:
        item['default'] = item['part'] == layout
    if not any(item['default'] for item in layouts):
        raise ValueError(f'{layout} is not one of the template\'s slide layouts')
    by_name = {}
    for item in layouts:
        by_name.setdefault(item['name'], []).append(item)
    # The layout a content slide moves to when it carries a subtitle: a title, a subtitle line and otherwise an open canvas.
    # Its title must sit exactly where the default layout's does, so the slide still looks like a content slide.
    home = next(i for i in layouts if i['default'])
    open_with_subtitle = sorted((i for i in layouts if not i['default'] and i['title'] == home['title'] and i['frame'] == home['frame'] and i['subtitles'] and not i['pictures'] and not i['bodies']), key=lambda i: len(i['subtitles']))
    subtitled = open_with_subtitle[0] if open_with_subtitle else None
    for item in layouts:
        item['subtitled'] = item is subtitled
    if plan_path is None:
        unique = [items[0] for items in by_name.values() if len(items) == 1 or any(i['default'] for i in items)]
        return {'layouts': [{k: v for k, v in item.items() if k not in ('part', 'frame', 'bodies', 'slots')} for item in unique], 'default': next(i['name'] for i in layouts if i['default'])}
    notes_master = next((n for n in sorted(parts) if re.fullmatch(r'ppt/notesMasters/notesMaster\d+\.xml', n)), None)
    ids, new_rels, overrides, report, charts = [], [], [], [], []
    if not notes_master and any(spec.get('notes') for spec in plan['slides']):
        # A template that has never held notes has no notes master. The deck gets a plain one on the template's own theme.
        notes_master, added = finish.add_notes_master(parts, family)
        overrides += added
        number = max(used | {0}) + 1
        used.add(number)
        new_rels.append(f'<Relationship Id="rId{number}" Type="{REL}/notesMaster" Target="{posixpath.relpath(notes_master, "ppt")}"/>')
        presentation = re.sub(r'<p:notesMasterIdLst\s*/>|<p:notesMasterIdLst\b.*?</p:notesMasterIdLst>', '', presentation, flags=re.S)
        if '</p:sldMasterIdLst>' not in presentation:
            raise ValueError('ppt/presentation.xml has no slide master list, so speaker notes cannot be added; remove the notes')
        presentation = presentation.replace('</p:sldMasterIdLst>', f'</p:sldMasterIdLst><p:notesMasterIdLst><p:notesMasterId r:id="rId{number}"/></p:notesMasterIdLst>', 1)
    library = IconLibrary(plan['iconLibrary']['path'], plan['iconLibrary']['index']) if plan.get('iconLibrary') else None
    for index, spec in enumerate(plan['slides'], 1):
        if spec.get('layout') == '@subtitled':
            if subtitled is None:
                raise ValueError(f'{spec["id"]}: the template has no layout with a title, a subtitle line and an open canvas; remove the subtitle')
            chosen = subtitled
        elif spec.get('layout'):
            named = by_name.get(tidy(spec['layout']))
            if not named:
                raise ValueError(f'{spec["id"]}: the template has no layout named {spec["layout"]}. Available: {", ".join(sorted(by_name))}')
            if len(named) > 1:
                raise ValueError(f'{spec["id"]}: the template has {len(named)} layouts named {spec["layout"]}; choose one with a unique name')
            chosen = named[0]
        else:
            chosen = next(i for i in layouts if i['default'])
        if len(spec.get('placeholders', [])) > len(chosen['subtitles']):
            raise ValueError(f'{spec["id"]}: layout {chosen["name"]} has {len(chosen["subtitles"])} subtitle placeholders; remove the extra text')
        if len(spec.get('pictures', [])) > len(chosen['slots']):
            raise ValueError(f'{spec["id"]}: layout {chosen["name"]} has no picture slot; remove the picture')
        slide = Slide(spec, plan, chosen, library, charts)
        written = len(charts)
        slide.relate(f'{REL}/slideLayout', posixpath.relpath(chosen['part'], 'ppt/slides'))
        slide.report['layout'] = chosen['name']
        xml = slide.xml()
        # A name no template uses, so nothing left in the template can point at a new slide by accident.
        part = f'ppt/slides/harnessSlide{index}.xml'
        if spec.get('notes'):
            notes = f'ppt/notesSlides/harnessNotes{index}.xml'
            parts[notes] = notes_xml(spec['notes']).encode('utf-8')
            parts[rels_path(notes)] = rels_xml([('rId1', f'{REL}/notesMaster', posixpath.relpath(notes_master, 'ppt/notesSlides')),
                                                ('rId2', f'{REL}/slide', f'../slides/harnessSlide{index}.xml')]).encode('utf-8')
            slide.relate(f'{REL}/notesSlide', f'../notesSlides/harnessNotes{index}.xml')
            overrides.append((notes, f'{CT}.notesSlide+xml'))
        parts[part] = xml.encode('utf-8')
        parts[rels_path(part)] = rels_xml(slide.rels).encode('utf-8')
        for name, data in slide.media.items():
            parts[f'ppt/media/{name}'] = data
        # Each chart part, its relationship to its workbook, and the workbook itself.
        for chart in charts[written:]:
            parts[chart['part']] = chart['xml'].encode('utf-8')
            parts[rels_path(chart['part'])] = rels_xml([('rId1', f'{REL}/package', posixpath.relpath(chart['workbook'], 'ppt/charts'))]).encode('utf-8')
            parts[chart['workbook']] = chart['data']
            overrides.append((chart['part'], CHART_TYPE))
        number = max(used | {0}) + 1
        used.add(number)
        ids.append(f'<p:sldId id="{255 + index}" r:id="rId{number}"/>')
        new_rels.append(f'<Relationship Id="rId{number}" Type="{REL}/slide" Target="slides/harnessSlide{index}.xml"/>')
        overrides.append((part, f'{CT}.slide+xml'))
        report.append(slide.report)

    listing = f'<p:sldIdLst>{"".join(ids)}</p:sldIdLst>'
    if re.search(r'<p:sldIdLst\b', presentation):
        presentation = re.sub(r'<p:sldIdLst\s*/>|<p:sldIdLst\b.*?</p:sldIdLst>', listing, presentation, count=1, flags=re.S)
    else:
        presentation = before('ppt/presentation.xml', presentation, '<p:sldSz', listing)
    # The new slide list uses r:id. The list it replaced may have bound r on each of its own entries, not on the root.
    presentation = declare('ppt/presentation.xml', presentation, 'r', REL)
    parts['ppt/presentation.xml'] = presentation.encode('utf-8')
    parts['ppt/_rels/presentation.xml.rels'] = before('ppt/_rels/presentation.xml.rels', pres_rels, '</Relationships>', ''.join(new_rels)).encode('utf-8')

    # The template's own title, author, company and thumbnail describe the template, not this deck.
    finish.identify(parts, plan.get('title') or 'Presentation', len(report), sum(bool(spec.get('notes')) for spec in plan['slides']))
    keep = reachable(parts) | {'[Content_Types].xml'}
    removed = sorted(n for n in parts if n not in keep)
    for name in removed:
        del parts[name]
    # Relationships that now point at a dropped part would make a strict reader reject the package.
    for name in [n for n in parts if n.endswith('.rels')]:
        owner = posixpath.dirname(posixpath.dirname(name))

        def alive(match):
            tag = match.group(0)
            target = re.search(r'Target="([^"]*)"', tag)
            if not target or 'TargetMode="External"' in tag:
                return tag
            path = target.group(1)
            path = path[1:] if path.startswith('/') else posixpath.normpath(posixpath.join(owner, path))
            return tag if path in parts else ''

        parts[name] = re.sub(TAG('Relationship'), alive, parts[name].decode('utf-8')).encode('utf-8')

    def declared(match):
        name = re.search(r'PartName="/([^"]*)"', match.group(0))
        return match.group(0) if not name or name.group(1) in parts else ''

    types = re.sub(TAG('Override'), declared, parts['[Content_Types].xml'].decode('utf-8'))
    # A template file (.potx) declares itself a template; the output is a presentation.
    types = types.replace(f'{CT}.template.main+xml', f'{CT}.presentation.main+xml')
    extensions = {n.rsplit('.', 1)[-1].lower() for n in parts if n.startswith('ppt/media/harness-')}
    defaults = ''.join(f'<Default Extension="{x}" ContentType="{IMAGE_TYPES[x]}"/>' for x in sorted(extensions)
                       if not re.search(rf'<Default\b[^>]*Extension="{x}"', types, flags=re.I))
    if charts and not re.search(r'<Default\b[^>]*Extension="xlsx"', types, flags=re.I):
        defaults += f'<Default Extension="xlsx" ContentType="{XLSX_TYPE}"/>'
    added = ''.join(f'<Override PartName="/{name}" ContentType="{kind}"/>' for name, kind in overrides)
    parts['[Content_Types].xml'] = before('[Content_Types].xml', types, '</Types>', defaults + added).encode('utf-8')
    # Every deck this writer builds carries the Harness Slides mark, defined once in pptx_mark.py.
    finish.mark.mark_parts(parts)

    with open(output, 'xb') as stream:
        try:
            with zipfile.ZipFile(stream, 'w', zipfile.ZIP_DEFLATED) as target:
                for name in ['[Content_Types].xml'] + sorted(n for n in parts if n != '[Content_Types].xml'):
                    target.writestr(name, parts[name])
        except BaseException:
            os.unlink(output)
            raise
    return {'output': output, 'slides': len(report), 'layoutPart': layout, 'titlePlaceholder': next(i['title'] for i in layouts if i['default']),
            'removedTemplateParts': len(removed), 'report': report}


if __name__ == '__main__':
    listing = len(sys.argv) == 4 and sys.argv[1] == 'layouts'
    if not listing and (len(sys.argv) != 5 or sys.argv[1] != 'emit'):
        raise SystemExit(__doc__)
    try:
        print(json.dumps(emit(sys.argv[2], None, None, sys.argv[3]) if listing else emit(*sys.argv[2:])))
    except (ValueError, KeyError, OSError, zipfile.BadZipFile) as error:
        raise SystemExit(f'{type(error).__name__}: {error}')
