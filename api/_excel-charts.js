import JSZip from 'jszip';

function xmlEsc(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildStrRef(formula, labels) {
  const pts = labels
    .map((val, i) => `<c:pt idx="${i}"><c:v>${xmlEsc(val)}</c:v></c:pt>`)
    .join('');
  return `<c:strRef><c:f>${xmlEsc(formula)}</c:f><c:strCache><c:ptCount val="${labels.length}"/>${pts}</c:strCache></c:strRef>`;
}

function buildNumRef(formula, values, fmt = '"HK$"#,##0.00') {
  const pts = values
    .map((val, i) => `<c:pt idx="${i}"><c:v>${Number(val) || 0}</c:v></c:pt>`)
    .join('');
  return `<c:numRef><c:f>${xmlEsc(formula)}</c:f><c:numCache><c:formatCode>${xmlEsc(fmt)}</c:formatCode><c:ptCount val="${values.length}"/>${pts}</c:numCache></c:numRef>`;
}

function buildTitleXml(text) {
  return (
    `<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p>` +
    `<a:pPr><a:defRPr sz="1250" b="1"><a:solidFill><a:srgbClr val="3A3438"/></a:solidFill><a:ea typeface="Microsoft JhengHei"/></a:defRPr></a:pPr>` +
    `<a:r><a:rPr lang="zh-HK" sz="1250" b="1"><a:solidFill><a:srgbClr val="3A3438"/></a:solidFill><a:ea typeface="Microsoft JhengHei"/></a:rPr><a:t>${xmlEsc(text)}</a:t></a:r>` +
    `</a:p></c:rich></c:tx><c:overlay val="0"/></c:title>`
  );
}

function buildChartShell(title, plotAreaInner, legendXml = '') {
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<c:date1904 val="0"/>` +
    `<c:lang val="zh-HK"/>` +
    `<c:roundedCorners val="1"/>` +
    `<c:chart>` +
    buildTitleXml(title) +
    `<c:autoTitleDeleted val="0"/>` +
    `<c:plotArea><c:layout/>${plotAreaInner}</c:plotArea>` +
    legendXml +
    `<c:plotVisOnly val="1"/>` +
    `<c:dispBlanksAs val="gap"/>` +
    `<c:showDLblsOverMax val="0"/>` +
    `</c:chart>` +
    `<c:spPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:ln w="12700"><a:solidFill><a:srgbClr val="EEDCE3"/></a:solidFill></a:ln></c:spPr>` +
    `</c:chartSpace>`
  );
}

function buildTextProps(sz = 950, color = '5E5056') {
  return `<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="${sz}"><a:solidFill><a:srgbClr val="${color}"/></a:solidFill><a:ea typeface="Microsoft JhengHei"/></a:defRPr></a:pPr><a:endParaRPr lang="zh-HK"/></a:p></c:txPr>`;
}

export function buildPieChartXml({ title, catFormula, valFormula, labels, values, colors }) {
  const dPts = colors
    .map(
      (hex, i) =>
        `<c:dPt><c:idx val="${i}"/><c:bubble3D val="0"/><c:spPr><a:solidFill><a:srgbClr val="${hex.replace('#', '')}"/></a:solidFill><a:ln w="12700"><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></a:ln></c:spPr></c:dPt>`
    )
    .join('');

  const plot =
    `<c:pieChart>` +
    `<c:varyColors val="1"/>` +
    `<c:ser>` +
    `<c:idx val="0"/><c:order val="0"/>` +
    dPts +
    `<c:dLbls>` +
    `<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="900" b="1"><a:solidFill><a:srgbClr val="3A3438"/></a:solidFill><a:ea typeface="Microsoft JhengHei"/></a:defRPr></a:pPr><a:endParaRPr lang="zh-HK"/></a:p></c:txPr>` +
    `<c:showLegendKey val="0"/><c:showVal val="0"/><c:showCatName val="1"/><c:showSerName val="0"/><c:showPercent val="1"/><c:showBubbleSize val="0"/><c:separator> / </c:separator><c:showLeaderLines val="1"/>` +
    `</c:dLbls>` +
    `<c:cat>${buildStrRef(catFormula, labels)}</c:cat>` +
    `<c:val>${buildNumRef(valFormula, values)}</c:val>` +
    `</c:ser>` +
    `<c:firstSliceAng val="0"/>` +
    `</c:pieChart>`;

  const legend = `<c:legend><c:legendPos val="b"/><c:overlay val="0"/>${buildTextProps(950, '3A3438')}</c:legend>`;
  return buildChartShell(title, plot, legend);
}

export function buildStackedColumnChartXml({ title, catFormula, labels, seriesList }) {
  const serXml = seriesList
    .map((s, idx) => {
      const hex = s.color.replace('#', '');
      return (
        `<c:ser>` +
        `<c:idx val="${idx}"/><c:order val="${idx}"/>` +
        `<c:tx><c:strRef><c:f>${xmlEsc(s.nameFormula)}</c:f><c:strCache><c:ptCount val="1"/><c:pt idx="0"><c:v>${xmlEsc(s.name)}</c:v></c:pt></c:strCache></c:strRef></c:tx>` +
        `<c:spPr><a:solidFill><a:srgbClr val="${hex}"/></a:solidFill><a:ln><a:noFill/></a:ln></c:spPr>` +
        `<c:invertIfNegative val="0"/>` +
        `<c:cat>${buildStrRef(catFormula, labels)}</c:cat>` +
        `<c:val>${buildNumRef(s.valFormula, s.values)}</c:val>` +
        `</c:ser>`
      );
    })
    .join('');

  const catAxId = 200101;
  const valAxId = 200102;

  const plot =
    `<c:barChart>` +
    `<c:barDir val="col"/><c:grouping val="stacked"/><c:varyColors val="0"/>` +
    serXml +
    `<c:gapWidth val="75"/><c:overlap val="100"/>` +
    `<c:axId val="${catAxId}"/><c:axId val="${valAxId}"/>` +
    `</c:barChart>` +
    `<c:catAx>` +
    `<c:axId val="${catAxId}"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="b"/>` +
    `<c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/>` +
    `<c:spPr><a:ln w="9525"><a:solidFill><a:srgbClr val="EEDCE3"/></a:solidFill></a:ln></c:spPr>` +
    buildTextProps(900, '5E5056') +
    `<c:crossAx val="${valAxId}"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/>` +
    `</c:catAx>` +
    `<c:valAx>` +
    `<c:axId val="${valAxId}"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="l"/>` +
    `<c:majorGridlines><c:spPr><a:ln w="6350"><a:solidFill><a:srgbClr val="F2E6EC"/></a:solidFill></a:ln></c:spPr></c:majorGridlines>` +
    `<c:numFmt formatCode="&quot;HK$&quot;#,##0" sourceLinked="0"/>` +
    `<c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/>` +
    `<c:spPr><a:ln><a:noFill/></a:ln></c:spPr>` +
    buildTextProps(900, '7A6870') +
    `<c:crossAx val="${catAxId}"/><c:crosses val="autoZero"/><c:crossBetween val="between"/>` +
    `</c:valAx>`;

  const legend = `<c:legend><c:legendPos val="b"/><c:overlay val="0"/>${buildTextProps(950, '3A3438')}</c:legend>`;
  return buildChartShell(title, plot, legend);
}

export function buildHorizontalBarChartXml({ title, catFormula, valFormula, labels, values, color = 'EE6B94' }) {
  const hex = color.replace('#', '');
  const catAxId = 300101;
  const valAxId = 300102;

  const plot =
    `<c:barChart>` +
    `<c:barDir val="bar"/><c:grouping val="clustered"/><c:varyColors val="0"/>` +
    `<c:ser>` +
    `<c:idx val="0"/><c:order val="0"/>` +
    `<c:spPr><a:solidFill><a:srgbClr val="${hex}"/></a:solidFill><a:ln><a:noFill/></a:ln></c:spPr>` +
    `<c:invertIfNegative val="0"/>` +
    `<c:dLbls>` +
    `<c:numFmt formatCode="&quot;HK$&quot;#,##0.00" sourceLinked="0"/>` +
    `<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="850" b="1"><a:solidFill><a:srgbClr val="3A3438"/></a:solidFill><a:ea typeface="Microsoft JhengHei"/></a:defRPr></a:pPr><a:endParaRPr lang="zh-HK"/></a:p></c:txPr>` +
    `<c:dLblPos val="outEnd"/>` +
    `<c:showLegendKey val="0"/><c:showVal val="1"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="0"/><c:showBubbleSize val="0"/>` +
    `</c:dLbls>` +
    `<c:cat>${buildStrRef(catFormula, labels)}</c:cat>` +
    `<c:val>${buildNumRef(valFormula, values)}</c:val>` +
    `</c:ser>` +
    `<c:gapWidth val="70"/>` +
    `<c:axId val="${catAxId}"/><c:axId val="${valAxId}"/>` +
    `</c:barChart>` +
    `<c:catAx>` +
    `<c:axId val="${catAxId}"/><c:scaling><c:orientation val="maxMin"/></c:scaling><c:delete val="0"/><c:axPos val="l"/>` +
    `<c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/>` +
    `<c:spPr><a:ln w="9525"><a:solidFill><a:srgbClr val="EEDCE3"/></a:solidFill></a:ln></c:spPr>` +
    buildTextProps(900, '3A3438') +
    `<c:crossAx val="${valAxId}"/><c:crosses val="max"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/>` +
    `</c:catAx>` +
    `<c:valAx>` +
    `<c:axId val="${valAxId}"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="b"/>` +
    `<c:majorGridlines><c:spPr><a:ln w="6350"><a:solidFill><a:srgbClr val="F2E6EC"/></a:solidFill></a:ln></c:spPr></c:majorGridlines>` +
    `<c:numFmt formatCode="&quot;HK$&quot;#,##0" sourceLinked="0"/>` +
    `<c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/>` +
    `<c:spPr><a:ln><a:noFill/></a:ln></c:spPr>` +
    buildTextProps(850, '7A6870') +
    `<c:crossAx val="${catAxId}"/><c:crosses val="autoZero"/><c:crossBetween val="between"/>` +
    `</c:valAx>`;

  return buildChartShell(title, plot, '');
}

export function buildColoredColumnChartXml({ title, catFormula, valFormula, labels, values, colors }) {
  const catAxId = 400101;
  const valAxId = 400102;
  const dPts = colors
    .map(
      (hex, i) =>
        `<c:dPt><c:idx val="${i}"/><c:bubble3D val="0"/><c:spPr><a:solidFill><a:srgbClr val="${hex.replace('#', '')}"/></a:solidFill><a:ln><a:noFill/></a:ln></c:spPr></c:dPt>`
    )
    .join('');

  const plot =
    `<c:barChart>` +
    `<c:barDir val="col"/><c:grouping val="clustered"/><c:varyColors val="1"/>` +
    `<c:ser>` +
    `<c:idx val="0"/><c:order val="0"/>` +
    `<c:invertIfNegative val="0"/>` +
    dPts +
    `<c:dLbls>` +
    `<c:numFmt formatCode="&quot;HK$&quot;#,##0.00" sourceLinked="0"/>` +
    `<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="950" b="1"><a:solidFill><a:srgbClr val="3A3438"/></a:solidFill><a:ea typeface="Microsoft JhengHei"/></a:defRPr></a:pPr><a:endParaRPr lang="zh-HK"/></a:p></c:txPr>` +
    `<c:dLblPos val="outEnd"/>` +
    `<c:showLegendKey val="0"/><c:showVal val="1"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="0"/><c:showBubbleSize val="0"/>` +
    `</c:dLbls>` +
    `<c:cat>${buildStrRef(catFormula, labels)}</c:cat>` +
    `<c:val>${buildNumRef(valFormula, values)}</c:val>` +
    `</c:ser>` +
    `<c:gapWidth val="90"/>` +
    `<c:axId val="${catAxId}"/><c:axId val="${valAxId}"/>` +
    `</c:barChart>` +
    `<c:catAx>` +
    `<c:axId val="${catAxId}"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="b"/>` +
    `<c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/>` +
    `<c:spPr><a:ln w="9525"><a:solidFill><a:srgbClr val="EEDCE3"/></a:solidFill></a:ln></c:spPr>` +
    buildTextProps(950, '3A3438') +
    `<c:crossAx val="${valAxId}"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/>` +
    `</c:catAx>` +
    `<c:valAx>` +
    `<c:axId val="${valAxId}"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="l"/>` +
    `<c:majorGridlines><c:spPr><a:ln w="6350"><a:solidFill><a:srgbClr val="F2E6EC"/></a:solidFill></a:ln></c:spPr></c:majorGridlines>` +
    `<c:numFmt formatCode="&quot;HK$&quot;#,##0" sourceLinked="0"/>` +
    `<c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/>` +
    `<c:spPr><a:ln><a:noFill/></a:ln></c:spPr>` +
    buildTextProps(900, '7A6870') +
    `<c:crossAx val="${catAxId}"/><c:crosses val="autoZero"/><c:crossBetween val="between"/>` +
    `</c:valAx>`;

  return buildChartShell(title, plot, '');
}

/**
 * Injects native OOXML charts onto a specific worksheet (1-based sheetIndex) of an ExcelJS XLSX buffer.
 * Each chart entry: { xml: string, fromCol, fromRow, toCol, toRow } (0-based cell anchors).
 */
export async function injectChartsIntoXlsx(xlsxBuffer, sheetIndex, charts) {
  if (!charts || charts.length === 0) return xlsxBuffer;
  const zip = await JSZip.loadAsync(xlsxBuffer);

  const sheetPath = `xl/worksheets/sheet${sheetIndex}.xml`;
  const sheetRelsPath = `xl/worksheets/_rels/sheet${sheetIndex}.xml.rels`;
  const drawingPath = 'xl/drawings/drawing1.xml';
  const drawingRelsPath = 'xl/drawings/_rels/drawing1.xml.rels';

  let sheetXml = await zip.file(sheetPath).async('string');
  if (!/xmlns:r=/.test(sheetXml)) {
    sheetXml = sheetXml.replace(
      '<worksheet ',
      '<worksheet xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" '
    );
  }

  // Determine next rId for sheet rels
  let nextRelId = 1;
  let existingSheetRels = zip.file(sheetRelsPath) ? await zip.file(sheetRelsPath).async('string') : '';
  if (existingSheetRels) {
    const matches = [...existingSheetRels.matchAll(/Id="rId(\d+)"/g)];
    for (const m of matches) {
      const n = parseInt(m[1], 10);
      if (n >= nextRelId) nextRelId = n + 1;
    }
  }
  const drawingRelId = `rId${nextRelId}`;
  const drawingRelXml = `<Relationship Id="${drawingRelId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing1.xml"/>`;

  if (existingSheetRels) {
    existingSheetRels = existingSheetRels.replace('</Relationships>', `${drawingRelXml}</Relationships>`);
  } else {
    existingSheetRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${drawingRelXml}</Relationships>`;
  }
  zip.file(sheetRelsPath, existingSheetRels);

  // Insert <drawing r:id="..."/> right before </worksheet>
  sheetXml = sheetXml.replace('</worksheet>', `<drawing r:id="${drawingRelId}"/></worksheet>`);
  zip.file(sheetPath, sheetXml);

  // Build drawing1.xml, drawing1.xml.rels, and xl/charts/chartN.xml
  const anchors = [];
  const drawingRels = [];
  const contentOverrides = [
    '<Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>',
  ];

  charts.forEach((ch, i) => {
    const idx = i + 1;
    const rId = `rId${idx}`;
    zip.file(`xl/charts/chart${idx}.xml`, ch.xml);
    drawingRels.push(
      `<Relationship Id="${rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart${idx}.xml"/>`
    );
    contentOverrides.push(
      `<Override PartName="/xl/charts/chart${idx}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>`
    );
    anchors.push(
      `<xdr:twoCellAnchor>` +
        `<xdr:from><xdr:col>${ch.fromCol}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${ch.fromRow}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from>` +
        `<xdr:to><xdr:col>${ch.toCol}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${ch.toRow}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to>` +
        `<xdr:graphicFrame macro="">` +
          `<xdr:nvGraphicFramePr><xdr:cNvPr id="${idx + 1}" name="Chart ${idx}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr>` +
          `<xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm>` +
          `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart">` +
            `<c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="${rId}"/>` +
          `</a:graphicData></a:graphic>` +
        `</xdr:graphicFrame>` +
        `<xdr:clientData/>` +
      `</xdr:twoCellAnchor>`
    );
  });

  const drawingXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    anchors.join('') +
    `</xdr:wsDr>`;
  zip.file(drawingPath, drawingXml);

  const drawingRelsXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    drawingRels.join('') +
    `</Relationships>`;
  zip.file(drawingRelsPath, drawingRelsXml);

  // Register overrides in [Content_Types].xml
  let ctXml = await zip.file('[Content_Types].xml').async('string');
  ctXml = ctXml.replace('</Types>', `${contentOverrides.join('')}</Types>`);
  zip.file('[Content_Types].xml', ctXml);

  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}
