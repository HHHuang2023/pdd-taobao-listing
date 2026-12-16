import { buildZip, readZip } from './zip.js';

const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const packageRel = 'http://schemas.openxmlformats.org/package/2006/relationships';
const contentType = 'http://schemas.openxmlformats.org/package/2006/content-types';
const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
export const scarfTemplate = {
  name: '披肩',
  headers: ['商品编号', '类目', '宝贝标题', '导购标题', '商品属性', '商家编码', '一口价',
    '销售属性-颜色分类', '价格', '数量', 'SKU商家编码', 'SKU参数'],
  category: '服饰配件/皮带/帽子/围巾>>围巾/丝巾/披肩',
};
const clean = value => String(value ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '');
const escape = value => clean(value).replace(/[<>&"']/g, char => ({
  '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;',
})[char]);
const tags = (doc, name) => [...doc.getElementsByTagNameNS('*', name)];
const query = (doc, name) => tags(doc, name)[0];
const heading = value => value.trim().replace(/[：:－—]/g, '-').replace(/\*+$/, '');
const text = node => tags(node, 't').map(item => item.textContent).join('');

function colName(index) {
  let label = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    label = String.fromCharCode(65 + ((n - 1) % 26)) + label;
  }
  return label;
}

function colIndex(reference) {
  const label = /^[A-Z]+/.exec(reference ?? '')?.[0] ?? 'A';
  return [...label].reduce((number, char) => number * 26 + char.charCodeAt(0) - 64, 0) - 1;
}

export async function importTemplate(file) {
  if (!file.name.toLowerCase().endsWith('.xlsx') || file.size > 10000000) {
    throw new Error('请选择 10 MB 以内的 .xlsx 模板。');
  }
  const entries = await readZip(file);
  async function parse(path) {
    const entry = entries.get(path);
    if (!entry) throw new Error('Excel 模板缺少有效工作表。');
    const doc = new DOMParser().parseFromString(await entry(), 'application/xml');
    if (query(doc, 'parsererror')) throw new Error('Excel 模板中的工作表无法读取。');
    return doc;
  }
  const workbook = await parse('xl/workbook.xml');
  const sheet = query(workbook, 'sheet');
  const relations = await parse('xl/_rels/workbook.xml.rels');
  const target = tags(relations, 'Relationship').find(node =>
    node.getAttribute('Id') === sheet?.getAttributeNS(rel, 'id'))?.getAttribute('Target');
  if (!target) throw new Error('找不到 Excel 模板的第一个工作表。');
  const resolved = new URL(target, 'https://template.invalid/xl/workbook.xml');
  if (resolved.origin !== 'https://template.invalid' || !resolved.pathname.startsWith('/xl/worksheets/')) {
    throw new Error('模板工作表位置无效。');
  }
  const worksheet = await parse(resolved.pathname.slice(1));
  const shared = entries.has('xl/sharedStrings.xml') ?
    tags(await parse('xl/sharedStrings.xml'), 'si').map(text) : [];
  const cellValue = cell => {
    const raw = query(cell, 'v')?.textContent ?? '';
    if (cell.getAttribute('t') === 's') return shared[Number(raw)] ?? '';
    return cell.getAttribute('t') === 'inlineStr' ? text(cell) : raw;
  };
  const rows = tags(worksheet, 'row').slice(0, 12);
  for (const row of rows) {
    const headers = [];
    for (const cell of tags(row, 'c')) {
      const index = colIndex(cell.getAttribute('r'));
      if (index < 128) headers[index] = cellValue(cell).trim();
    }
    if (!headers.some(header => ['宝贝标题', '商品标题'].includes(heading(header)))) continue;
    const name = sheet.getAttribute('name') || '商品';
    const nextRow = rows[rows.indexOf(row) + 1];
    const categoryIndex = headers.findIndex(header => heading(header) === '类目');
    const categoryCell = nextRow && tags(nextRow, 'c')
      .find(cell => colIndex(cell.getAttribute('r')) === categoryIndex);
    return {name, headers: Array.from(headers, header => header || ''), category: categoryCell ? cellValue(categoryCell) : ''};
  }
  throw new Error('请选用包含「宝贝标题」或「商品标题」列的 Excel 工作表。');
}

function columnValue(header, product, sku, category) {
  const key = heading(header);
  const fields = {
    商品编号: product.id,
    商品ID: product.id,
    类目: category,
    宝贝标题: product.title,
    商品标题: product.title,
    导购标题: product.guideTitle,
    商品属性: product.attributes.map(([name, value]) => name + '：' + value).join('；'),
    SKU参数: Object.entries(sku.properties ?? {}).map(([name, value]) => name + '：' + value).join('；') || sku.name,
    商品详情: product.description,
    商品描述: product.description,
  };
  if (Object.hasOwn(fields, key)) return fields[key];
  if (!key.startsWith('销售属性-')) return '';
  const requested = key.slice('销售属性-'.length).trim();
  const properties = sku.properties ?? {};
  if (Object.hasOwn(properties, requested)) return properties[requested];
  const group = requested.includes('颜色') ? /颜色|色系|色号/ : /尺码|尺寸|大小/.test(requested) ? /尺码|尺寸|大小/ : null;
  if (group) return Object.entries(properties).find(([name]) => group.test(name))?.[1] ?? '';
  return '';
}

export function workbook(product, template, category) {
  const body = [template.headers, ...(product.skus.length ? product.skus : [{}])
    .map(sku => template.headers.map(header => columnValue(header, product, sku, category)))];
  const rows = body.map((values, index) => {
    const row = index + 1;
    const cells = values.map((value, col) => !value ? '' :
      '<c r="' + colName(col) + row + '" t="inlineStr"' + (row === 1 ? ' s="1"' : '') +
      '><is><t xml:space="preserve">' + escape(String(value).slice(0, 32760)) + '</t></is></c>');
    return '<row r="' + row + '">' + cells.join('') + '</row>';
  }).join('');
  const end = colName(template.headers.length - 1) + body.length;
  const sheetName = clean(template.name).replace(/[:\\/?*\[\]]/g, '').slice(0, 31) || '商品';
  const files = new Map([
    ['[Content_Types].xml', '<Types xmlns="' + contentType + '"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>'],
    ['_rels/.rels', '<Relationships xmlns="' + packageRel + '"><Relationship Id="rId1" Type="' + rel + '/officeDocument" Target="xl/workbook.xml"/></Relationships>'],
    ['xl/workbook.xml', '<workbook xmlns="' + ns + '" xmlns:r="' + rel + '"><sheets><sheet name="' + escape(sheetName) + '" sheetId="1" r:id="rId1"/></sheets></workbook>'],
    ['xl/_rels/workbook.xml.rels', '<Relationships xmlns="' + packageRel + '"><Relationship Id="rId1" Type="' + rel + '/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="' + rel + '/styles" Target="styles.xml"/></Relationships>'],
    ['xl/styles.xml', '<styleSheet xmlns="' + ns + '"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>'],
    ['xl/worksheets/sheet1.xml', '<worksheet xmlns="' + ns + '"><dimension ref="A1:' + end +
      '"/><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>' +
      template.headers.map((header, index) => '<col min="' + (index + 1) + '" max="' + (index + 1) +
        '" width="' + (/标题|属性|详情/.test(header) ? '34' : '19') + '" customWidth="1"/>').join('') +
      '</cols><sheetData>' + rows + '</sheetData></worksheet>'],
  ]);
  return buildZip([...files].map(([path, contents]) => [path, xml + contents]));
}

