import assert from 'node:assert/strict';
import { test } from 'node:test';
import { productLink, mediaUrl } from '../extension/links.js';
import { normalizeProduct } from '../extension/product.js';
import { readLiveState, readPage } from '../extension/page.js';
import { scarfTemplate, workbook } from '../extension/excel.js';
import { readZip } from '../extension/zip.js';
import { attributeDocument, makeGuideTitle, safeName, saveBundle } from '../extension/save.js';

const url = 'https://mobile.yangkeduo.com/goods2.html?goods_id=999999999999';
const link = productLink(url);
const cdn = 'https://img.pddpic.com/goods/';
const data = {
  store: {
    initDataObj: {
      goods: {
        goods_id: '999999999999',
        goods_name: '两色披肩 & 秋冬款',
        goods_desc: '成分说明',
        topGallery: [{url: cdn + 'primary.jpg'}, {url: cdn + 'primary.jpg?x=1'},
          {url: cdn + 'cover.jpg', video_url: cdn + 'clip.mp4'}],
        detailGallery: [{img_url: cdn + 'detail.jpg'}],
        goods_property: [{key: '材质', values: ['混纺']}],
      },
      skus: [
        {sku_id: '1234567890123456789', group_price: 1050, quantity: 0,
          specs: [{spec_key: '颜色', spec_value: '米白'}], thumb_url: cdn + 'cream.jpg'},
        {sku_id: '1234567890123456788', group_price: 2050, quantity: 9,
          specs: [{spec_key: '颜色', spec_value: '黑色'}], thumb_url: cdn + 'black.jpg'},
      ],
    },
  },
};
const page = {pages: ['window.rawData = ' + JSON.stringify(data) + '; window.other = true;']};
const shareLogo = 'https://funimg.pddpic.com/base/share_logo.jpg';

test('share links retain fetch parameters and produce a clean export URL', () => {
  const input = '【分享】[' + url + '\\&private_share=demo]';
  assert.equal(productLink(input).canonical, url);
  assert.equal(productLink(input).url.searchParams.get('private_share'), 'demo');
  assert.equal(productLink('https://p.pinduoduo.com/A87yxv').id, '');
  assert.throws(() => productLink('https://mobile.yangkeduo.com.evil.invalid/goods2.html?goods_id=999999999999'));
  assert.equal(mediaUrl('https://evil.invalid/goods.jpg', url), '');
  assert.equal(mediaUrl(shareLogo + '?size=640', url), '');
  assert.equal(safeName('CON'), '_CON');
  assert.equal(safeName('披肩:/'), '披肩');
});

test('product state separates photos, videos, details and SKU data', () => {
  const product = normalizeProduct(page, link, 'current-tab');
  assert.deepEqual(product.mainImages, [cdn + 'primary.jpg', cdn + 'cover.jpg']);
  assert.deepEqual(product.detailImages, [cdn + 'detail.jpg']);
  assert.deepEqual(product.videos, [cdn + 'clip.mp4']);
  assert.deepEqual(product.attributes, [['材质', '混纺']]);
  assert.equal(product.skus.length, 2);
  assert.equal(product.skus[0].id, '1234567890123456789');
  assert.equal(product.skus[0].stock, '0');
  assert.equal(product.skus[1].properties['颜色'], '黑色');
  assert.throws(() => normalizeProduct({pages: ['window.rawData = {"initDataObj":{"needLogin":true}};'],
    pageTitle: '拼多多'}, link, 'background'), /要求登录/);
});

test('inert documents expose inline scripts without a document.scripts collection', () => {
  const fragment = {querySelector: () => null, querySelectorAll: selector =>
    selector.startsWith('script') ? [{textContent: page.pages[0]}] : []};
  const previous = globalThis.document;
  globalThis.document = {};
  try {
    const captured = readPage(fragment);
    assert.equal(captured.pages.length, 1);
    assert.equal(normalizeProduct(captured, link, 'background').title, data.store.initDataObj.goods.goods_name);
  } finally {
    globalThis.document = previous;
  }
});

test('the marketplace share shell cannot generate a product or pollute real product media', () => {
  const shell = {
    metaTitle: '拼多多商城',
    pageTitle: '拼多多',
    shareImage: shareLogo,
    shareDescription: '拼多多商城介绍',
    images: [shareLogo],
    pages: [],
  };
  assert.throws(() => normalizeProduct(shell, link, 'current-tab'), /没有读到实际商品资料/);
  const product = normalizeProduct({...shell, title: '白色针织披肩', images: [shareLogo, cdn + 'real.jpg']},
    link, 'current-tab');
  assert.equal(product.title, '白色针织披肩');
  assert.equal(product.description, '');
  assert.deepEqual(product.mainImages, [cdn + 'real.jpg']);
});

test('the active product component supplies the gallery, detail pictures, video and SKU after hydration', () => {
  const expected = {
    goodsID: link.id,
    goodsName: '白色针织披肩',
    gallery: [
      {type: 1, url: cdn + 'first.jpg'},
      {type: '2', url: cdn + 'detail.jpg'},
      {type: 6, url: cdn + 'cover.mp4'},
      {type: 8, url: cdn + 'live.mp4'},
      {type: 9, url: cdn + 'poster.jpg', video_url: cdn + 'detail.mp4'},
      {type: 13, url: cdn + 'portrait.jpg'},
    ],
    skus: [{skuID: '1234', specs: [{key: '颜色', value: '白色'}]}],
  };
  const fixture = {
    '__reactFiber$test': {
      return: {memoizedProps: {goods: expected}},
    },
  };
  const oldWindow = globalThis.window;
  const oldDocument = globalThis.document;
  globalThis.window = {rawData: {store: {initDataObj: {needLogin: true}}}};
  globalThis.document = {querySelectorAll: selector => selector.includes('.tLYIg_Ju') ? [fixture] : []};
  try {
    const product = normalizeProduct({pages: readLiveState(link.id), metaTitle: '拼多多商城',
      shareImage: shareLogo}, link, 'current-tab');
    assert.equal(product.title, expected.goodsName);
    assert.deepEqual(product.mainImages, [cdn + 'first.jpg', cdn + 'portrait.jpg']);
    assert.deepEqual(product.detailImages, [cdn + 'detail.jpg']);
    assert.deepEqual(product.videos, [cdn + 'cover.mp4', cdn + 'detail.mp4']);
    assert.equal(product.skus[0].properties.颜色, '白色');
    assert.throws(() => normalizeProduct({pages: readLiveState('888888888888'), metaTitle: '拼多多商城'},
      link, 'current-tab'), /要求登录/);
  } finally {
    globalThis.window = oldWindow;
    globalThis.document = oldDocument;
  }
});

test('attributes combine product and page parameter rows without duplicating names', () => {
  const fixture = structuredClone(data);
  const root = fixture.store.initDataObj;
  root.goods.goodsProperty = [{key: '适用季节', values: [{name: '秋季'}, '冬季']}];
  root.goods_property_list = [{property_name: '风格', property_value: '简约'}];
  const product = normalizeProduct({
    pages: [JSON.stringify(fixture)],
    attributes: [['材质', '混纺'], ['产地', '浙江']],
  }, link, 'current-tab');
  const document = attributeDocument(product);
  assert.equal(document.商品编号, product.id);
  assert.equal(document.采集状态, '已采集');
  assert.deepEqual(document.商品属性, [
    {名称: '适用季节', 值: '秋季、冬季'},
    {名称: '材质', 值: '混纺'},
    {名称: '风格', 值: '简约'},
    {名称: '产地', 值: '浙江'},
  ]);
  assert.deepEqual(attributeDocument({...product, guideTitle: product.title, attributes: [['品牌', '无品牌']]}), {
    商品编号: product.id, 宝贝标题: product.title, 导购标题: product.title,
    商品属性: [{名称: '品牌', 值: '无品牌'}], 采集状态: '未识别到其他商品属性',
  });
});

test('Excel has a header, one row per SKU, and empty Taobao price and stock columns', async () => {
  const product = normalizeProduct(page, link, 'current-tab');
  const files = await readZip(workbook(product, scarfTemplate, scarfTemplate.category));
  assert.equal(files.size, 6);
  const sheet = await files.get('xl/worksheets/sheet1.xml')();
  assert.match(sheet, /A1:L3/);
  assert.match(sheet, /两色披肩 &amp; 秋冬款/);
  assert.match(sheet, /r="H2"[^>]*><is><t [^>]*>米白</);
  assert.match(sheet, /r="H3"[^>]*><is><t [^>]*>黑色</);
  for (const cell of ['G2', 'I2', 'J2', 'G3', 'I3', 'J3']) assert.doesNotMatch(sheet, new RegExp('r="' + cell + '"'));
});

class MemoryFile {
  data = new Blob();
  async getFile() { return this.data; }
  async createWritable() {
    const chunks = [];
    return new WritableStream({
      write: chunk => { chunks.push(chunk); },
      close: () => { this.data = new Blob(chunks); },
    });
  }
}

class MemoryDirectory {
  constructor(name) { this.name = name; }
  items = new Map();
  get kind() { return 'directory'; }
  async *values() { yield* this.items.values(); }
  async getDirectoryHandle(name, {create = false} = {}) {
    return this.handle(name, create, MemoryDirectory);
  }
  async getFileHandle(name, {create = false} = {}) { return this.handle(name, create, MemoryFile); }
  handle(name, create, Type) {
    if (!this.items.has(name) && create) this.items.set(name, new Type(name));
    if (!this.items.has(name)) throw new DOMException('Missing', 'NotFoundError');
    return this.items.get(name);
  }
}

test('guide titles use a 30-character budget with two characters per Han character', () => {
  assert.equal(makeGuideTitle('披肩'.repeat(10)), '披肩'.repeat(7) + '披');
  assert.equal(makeGuideTitle('AB123'.repeat(8)), 'AB123'.repeat(6));
  assert.equal(makeGuideTitle(' ＡB   秋冬 '), 'ＡB 秋冬');
  assert.equal(makeGuideTitle('A'.repeat(29) + '秋冬'), 'A'.repeat(29));
  assert.equal(makeGuideTitle('A'.repeat(28) + '🧣️冬'), 'A'.repeat(28));
});

test('save writes the folder and workbook, then retries only failed downloads', async () => {
  const expectedGuide = '披肩'.repeat(7) + 'A1';
  const product = {
    ...normalizeProduct(page, link, 'current-tab'),
    title: expectedGuide + '冬季款',
    attributes: [['品牌', '来源品牌'], ['品牌名称', '品牌别名'], ['材质', '混纺']],
  };
  const expectedAttributes = [{名称: '品牌', 值: '无品牌'}, {名称: '材质', 值: '混纺'}];
  const dir = new MemoryDirectory('Export');
  const stale = await dir.getDirectoryHandle(product.id + '_拼多多商城', {create: true});
  const staleReport = await stale.getFileHandle('商品资料.json', {create: true});
  staleReport.data = new Blob([JSON.stringify({id: product.id, title: '拼多多商城', mainImages: [shareLogo]})]);
  const requested = [];
  const originalFetch = globalThis.fetch;
  const locks = globalThis.navigator.locks;
  Object.defineProperty(globalThis.navigator, 'locks', {value: {request: async (_, fn) => fn()}, configurable: true});
  globalThis.fetch = async target => {
    requested.push(target);
    const failure = target.endsWith('detail.jpg') && requested.filter(url => url === target).length === 1;
    const type = target.endsWith('.mp4') ? 'video/mp4' : 'image/jpeg';
    const response = new Response('test-data', {status: failure ? 503 : 200, headers: {'content-type': type}});
    Object.defineProperty(response, 'url', {value: target});
    return response;
  };
  try {
    const exportProduct = () => saveBundle(dir, product, scarfTemplate, scarfTemplate.category, () => {});
    const first = await exportProduct();
    assert.match(first.listing.folderToken, /^[a-f0-9-]{36}$/);
    assert.notEqual(first.listing.folder, stale.name);
    assert.equal(JSON.parse(await staleReport.data.text()).mainImages[0], shareLogo);
    assert.equal(first.listing.counts['主图'], 2);
    assert.equal(first.listing.counts['视频'], 1);
    assert.equal(first.listing.counts['详情图'], 0);
    const saved = await dir.getDirectoryHandle(first.listing.folder);
    const spreadsheet = await saved.getFileHandle(first.listing.excel);
    const attributes = await saved.getFileHandle(first.listing.attributes);
    assert.equal(first.listing.attributes, '商品属性.json');
    const attributeJson = JSON.parse(await attributes.data.text());
    assert.deepEqual(attributeJson.商品属性, expectedAttributes);
    assert.equal(attributeJson.导购标题, expectedGuide);
    assert.equal(attributeJson.宝贝标题, product.title);
    assert.equal(first.guideTitle, expectedGuide);
    assert.deepEqual(first.attributes, [['品牌', '无品牌'], ['材质', '混纺']]);
    const worksheet = await (await readZip(spreadsheet.data)).get('xl/worksheets/sheet1.xml')();
    assert.match(worksheet, new RegExp('r="D2"[^>]*><is><t [^>]*>' + expectedGuide + '</'));
    assert.match(worksheet, /品牌：无品牌；材质：混纺/);
    spreadsheet.data = new Blob(['user edition']);
    const reportFile = await saved.getFileHandle('商品资料.json');
    const freshFile = reportFile.getFile.bind(reportFile);
    let fileReads = 0;
    reportFile.getFile = async () => {
      const snapshot = await freshFile();
      if (++fileReads === 1) {
        return {size: snapshot.size, text: async () => {
          throw new DOMException('Stale file snapshot', 'InvalidStateError');
        }};
      }
      return snapshot;
    };
    const openWriter = reportFile.createWritable.bind(reportFile);
    let writeAttempts = 0;
    reportFile.createWritable = async () => {
      if (++writeAttempts === 1) throw new DOMException('Busy file', 'InvalidStateError');
      return openWriter();
    };
    requested.length = 0;
    // Allow the detail image to succeed on the next attempt.
    const failOnce = globalThis.fetch;
    globalThis.fetch = async target => {
      if (!target.endsWith('detail.jpg')) return failOnce(target);
      requested.push(target);
      const response = new Response('downloaded', {headers: {'content-type': 'image/jpeg'}});
      Object.defineProperty(response, 'url', {value: target});
      return response;
    };
    const second = await saveBundle(dir, {...product, attributes: [['品牌', '来源品牌']]},
      scarfTemplate, scarfTemplate.category, () => {});
    assert.equal(second.listing.folderToken, first.listing.folderToken);
    assert.deepEqual(requested, [cdn + 'detail.jpg']);
    assert.equal(second.listing.counts['详情图'], 1);
    assert.equal(second.listing.reused, 5);
    assert.equal(await spreadsheet.data.text(), 'user edition');
    assert.deepEqual(JSON.parse(await attributes.data.text()).商品属性, expectedAttributes);
    assert.equal(fileReads, 2);
    assert.equal(writeAttempts, 3);
    assert.equal(JSON.parse(await reportFile.data.text()).listing.counts['详情图'], 1);
  } finally {
    globalThis.fetch = originalFetch;
    Object.defineProperty(globalThis.navigator, 'locks', {value: locks, configurable: true});
  }
});

