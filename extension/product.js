import { isGenericProductTitle, mediaKey, mediaUrl, productLink } from './links.js';
import { readLiveState, readPage } from './page.js';

const value = (object, ...keys) => keys.map(key => object?.[key])
  .find(item => item != null && item !== '');
const str = item => typeof item === 'string' || typeof item === 'number' ? String(item).trim() : '';
const list = item => Array.isArray(item) ? item : item == null ? [] : [item];
const unique = items => [...new Set(items.filter(Boolean))];
const aliases = {
  id: ['goodsID', 'goodsId', 'goods_id', 'productID', 'productId'],
  title: ['goodsName', 'goods_name', 'goodsTitle', 'goods_title', 'name', 'title'],
  main: ['topGallery', 'top_gallery', 'goodsGallery', 'goods_gallery', 'goodsImageList', 'image'],
  detail: ['detailGallery', 'detail_gallery', 'goodsDetails', 'descImages', 'detailImages', 'detail_images'],
  sku: ['skus', 'sku', 'goodsSkus', 'goods_skus', 'skuList', 'sku_list'],
  attributes: ['goodsProperty', 'goods_property', 'goodsPropertyList', 'goods_property_list',
    'goodsProperties', 'goods_properties', 'properties', 'attributes', 'property', 'additionalProperty'],
};

function readJson(source) {
  const input = source.trim().replace(/;\s*$/, '');
  try {
    return JSON.parse(input);
  } catch {
    return null;
  }
}

function assignments(script) {
  const roots = [];
  const direct = readJson(script);
  if (direct) roots.push(...list(direct));
  const pattern = /(?:window\s*\.\s*)?(?:rawData|__INITIAL_STATE__|__NEXT_DATA__|__PRELOADED_STATE__)\s*=\s*(?=\{)/g;
  for (const match of [...script.matchAll(pattern)].slice(0, 8)) {
    const start = match.index + match[0].length;
    let depth = 0;
    let quoted = false;
    for (let end = start; end < script.length; end++) {
      const c = script[end];
      if (quoted && c === '\\') {
        end++;
      } else if (c === '"') {
        quoted = !quoted;
      } else if (!quoted && c === '{') {
        depth++;
      } else if (!quoted && c === '}' && --depth === 0) {
        const parsed = readJson(script.slice(start, end + 1));
        if (parsed) roots.push(parsed);
        break;
      }
    }
  }
  return roots;
}

function productStates(roots, id) {
  const found = [];
  const visited = new WeakSet();
  let needsLogin = false;
  const queue = roots.map(root => ({node: root, parent: null, depth: 0}));
  for (let i = 0; i < queue.length && i < 15000; i++) {
    const {node, parent, depth} = queue[i];
    if (!node || typeof node !== 'object' || visited.has(node) || depth > 10) continue;
    visited.add(node);
    if (depth <= 4 && (node.needLogin === true || node.need_login === true)) needsLogin = true;
    const nodeId = str(value(node, ...aliases.id));
    const schemaProduct = list(node['@type']).includes('Product');
    const hasNamedProduct = Boolean(str(value(node, 'goodsName', 'goods_name', 'goodsTitle', 'goods_title')));
    if ((!nodeId || nodeId === id) && str(value(node, ...aliases.title)) &&
        (nodeId === id || schemaProduct || hasNamedProduct)) {
      const score = (nodeId === id ? 10 : 0) + (hasNamedProduct ? 4 : 0) +
        Number(Boolean(value(node, ...aliases.main, 'gallery'))) + Number(Boolean(value(node, ...aliases.detail))) +
        Number(Boolean(value(node, ...aliases.sku) || value(parent, ...aliases.sku)));
      found.push({node, parent, score});
    }
    if (queue.length < 15000) {
      for (const child of Object.values(node).slice(0, 300)) {
        if (child && typeof child === 'object') queue.push({node: child, parent: node, depth: depth + 1});
      }
    }
  }
  return {states: found.sort((a, b) => b.score - a.score).slice(0, 16), needsLogin};
}

function asset(item, base, video = false) {
  if (video && item && typeof item === 'object') {
    return mediaUrl(value(item, 'videoUrl', 'video_url', 'playUrl', 'play_url', 'contentUrl',
      'mp4Url', 'mp4_url', 'url', 'src'), base);
  }
  return mediaUrl(typeof item === 'object' ? value(item, 'url', 'imgUrl', 'img_url', 'imageUrl', 'image_url',
    'hdUrl', 'hd_url', 'thumbUrl', 'thumb_url', 'contentUrl', 'src') : item, base);
}

function assets(items, base, video = false) {
  const map = new Map();
  for (const item of items) {
    const url = asset(item, base, video);
    if (url && !map.has(mediaKey(url))) map.set(mediaKey(url), url);
  }
  return [...map.values()].slice(0, 220);
}

function pairs(input) {
  if (input && !Array.isArray(input) && typeof input === 'object') {
    if (value(input, 'name', 'key', 'spec_key', 'specKey', 'propertyName', 'property_name')) return pairs([input]);
    return Object.entries(input).map(([key, item]) => [key, list(item).map(str).filter(Boolean).join('、')])
      .filter(([, item]) => item);
  }
  return list(input).map(item => {
    if (Array.isArray(item)) return item.slice(0, 2).map(str);
    const key = str(value(item, 'name', 'key', 'pname', 'propName', 'propertyName', 'property_name',
      'spec_key', 'specKey', 'group_name'));
    const itemValue = value(item, 'values', 'value', 'vname', 'propValue', 'propertyValue',
      'property_value', 'spec_value', 'specValue', 'spec_name');
    return [key, list(itemValue).map(entry => str(value(entry, 'text', 'value', 'name') ?? entry))
      .filter(Boolean).join('、')];
  }).filter(([name, item]) => name && item);
}

function productAttributes(states, page) {
  const attributes = new Map();
  function add(items) {
    for (const [name, value] of pairs(items)) {
      if (!attributes.has(name)) attributes.set(name, value);
    }
  }
  for (const {node, parent} of states) {
    for (const key of aliases.attributes) add(node[key]);
    for (const key of aliases.attributes) add(parent?.[key]);
  }
  add(page.attributes);
  return [...attributes.entries()];
}

function normalizeSkus(input, base) {
  const skus = [];
  const seen = new Set();
  for (const item of list(input).slice(0, 1000)) {
    if (!item || typeof item !== 'object') continue;
    const id = str(value(item, 'skuID', 'skuId', 'sku_id', 'id'));
    const name = str(value(item, 'specName', 'spec_name', 'name'));
    const specs = pairs(value(item, 'specs', 'spec', 'properties', 'specList', 'skuSpec', 'sku_spec', 'sku_specs'));
    if (!id && !specs.length) continue;
    const key = id || JSON.stringify(specs);
    if (seen.has(key)) continue;
    seen.add(key);
    skus.push({
      id,
      properties: Object.fromEntries(specs),
      name,
      code: str(value(item, 'skuCode', 'sku_code', 'outSkuSn', 'out_sku_sn')),
      image: mediaUrl(value(item, 'thumbUrl', 'thumb_url', 'image', 'imgUrl', 'img_url', 'skuThumbUrl'), base),
      searchImage: mediaUrl(value(item, 'searchImage', 'search_image'), base),
      price: str(value(item, 'groupPrice', 'group_price', 'normalPrice', 'normal_price', 'price')),
      stock: str(value(item, 'quantity', 'stock', 'stockNum', 'stock_num', 'availableQuantity')),
    });
  }
  return skus;
}

const usableTitle = title => title && title.length <= 250 &&
  !isGenericProductTitle(title) &&
  !/页面不存在|商品已下架|^登录后|^在App打开/.test(title);

export function normalizeProduct(page, link, method) {
  const roots = (page.pages ?? []).flatMap(assignments);
  const {states, needsLogin} = productStates(roots, link.id);
  const goods = states.map(({node}) => node);
  const best = goods[0];
  const fromGoods = (...keys) => goods.flatMap(node => list(value(node, ...keys)));
  const metaTitle = str(page.metaTitle);
  const title = [...goods.map(node => str(value(node, ...aliases.title))), str(page.title), metaTitle, str(page.pageTitle)]
    .find(usableTitle);
  const restricted = needsLogin || /安全验证|访问受限|登录后查看|登录查看|滑块验证|验证码|verify/i
    .test((page.status ?? '') + ' ' + (page.pageTitle ?? ''));
  function noProduct() {
    const error = restricted ? '拼多多要求登录或验证，请在已有商品页完成操作后重试。' :
      '没有读到实际商品资料。请等商品标题和轮播图出现，再用「采集当前商品页」。';
    return new Error(method === 'background' ? '后台读取未取得商品。' + error : error);
  }
  if (!title) throw noProduct();

  const rawGallery = fromGoods('gallery');
  const galleryOf = (...types) => rawGallery.filter(entry => types.includes(str(entry?.type)));
  const mainCandidates = [...fromGoods(...aliases.main), ...galleryOf('', '1', '13'),
    ...goods.flatMap(node => Array.isArray(node.banner) ? node.banner : [])];
  const embeddedVideo = mainCandidates.flatMap(item => {
    if (!item || typeof item !== 'object') return [];
    return [value(item, 'videoUrl', 'video_url', 'playUrl', 'play_url'), item.video,
      ...(/video|mp4|m3u8/i.test(str(value(item, 'type', 'url'))) ? [item] : [])];
  }).filter(Boolean);
  const videos = assets([...fromGoods('video', 'videos', 'videoUrl', 'video_url', 'videoGallery',
    'video_gallery', 'goodsVideo', 'goods_video'), ...fromGoods('descVideoGallery', 'desc_video_gallery'),
    ...galleryOf('6', '9'), ...embeddedVideo, ...(page.videos ?? [])], link.canonical, true);
  const videoKeys = new Set(videos.map(mediaKey));
  const photos = items => assets(items, link.canonical).filter(url => !videoKeys.has(mediaKey(url)));
  const mainImages = photos(mainCandidates);
  if (!mainImages.length) {
    mainImages.push(...photos([...fromGoods('hdThumbUrl', 'hd_thumb_url', 'thumbUrl', 'thumb_url'),
      ...(page.images ?? [])]));
  }
  if (!mainImages.length && title === metaTitle) mainImages.push(...photos([page.shareImage]));
  const detailImages = photos([...fromGoods(...aliases.detail), ...galleryOf('2'), ...(page.details ?? [])]);
  const skuCandidates = states.flatMap(({node, parent}) =>
    [...list(value(node, ...aliases.sku)), ...list(value(parent, ...aliases.sku))]);
  const skus = normalizeSkus(skuCandidates, link.canonical);
  const description = str(value(best, 'goodsDesc', 'goods_desc', 'description', 'desc')) ||
    str(page.description) || (title === metaTitle ? str(page.shareDescription) : '');
  const attributes = productAttributes(states, page);
  if (!mainImages.length && !detailImages.length && !videos.length && !skus.length &&
      !attributes.length && !(best && description)) {
    throw noProduct();
  }

  const product = {
    id: link.id, source: link.canonical, title, description,
    method, collectedAt: new Date().toISOString(),
    shop: str(value(best, 'mallName', 'mall_name', 'shopName', 'shop_name')),
    sourcePrice: str(value(best, 'minGroupPrice', 'min_group_price', 'minOnSaleGroupPrice', 'price')),
    priceNote: '源站价格保留原始数值和单位，部分字段可能以分计。',
    attributes, skus, mainImages, detailImages, videos,
    portraitImages: assets(fromGoods('portraitImages', 'portrait_images', 'gallery3x4'), link.canonical),
    whiteImages: assets(fromGoods('whiteImages', 'white_images', 'whiteImage', 'white_image'), link.canonical),
    issues: [],
  };
  for (const [name, entries] of Object.entries({
    '主图': mainImages, '详情图': detailImages, '视频': videos, 'SKU': skus, '商品属性': attributes,
    '3:4 主图': product.portraitImages, '白底图': product.whiteImages,
    '销售属性图': skus.filter(sku => sku.image), 'SKU 搜索主图': skus.filter(sku => sku.searchImage),
  })) {
    if (!entries.length) product.issues.push('待补：' + name);
  }
  if (videos.some(url => /\.m3u8(?:[?#]|$)/i.test(url))) {
    product.issues.push('页面含流媒体播放清单，使用源站的视频下载方式补齐对应文件。');
  }
  return product;
}

async function activeProduct() {
  const [tab] = await chrome.tabs.query({active: true, currentWindow: true});
  if (!tab?.id || !tab.url) throw new Error('当前标签页不是可读取的拼多多商品页。');
  const link = productLink(tab.url);
  if (!link.id) throw new Error('当前页面尚未定位到商品详情。');
  return {tabId: tab.id, link};
}

export async function currentLink() {
  return (await activeProduct()).link.canonical;
}

async function fromActive({tabId, link}) {
  const [html] = await chrome.scripting.executeScript({target: {tabId}, func: readPage});
  const page = html?.result;
  if (!page || productLink(page.href).id !== link.id) throw new Error('采集时当前商品页发生切换，请重试。');
  const [state] = await chrome.scripting.executeScript({target: {tabId}, world: 'MAIN', func: readLiveState, args: [link.id]});
  const product = normalizeProduct({...page, pages: [...page.pages, ...(state?.result ?? [])]}, link, 'current-tab');
  const latest = await chrome.tabs.get(tabId);
  if (productLink(latest.url).id !== link.id) throw new Error('采集时当前商品页发生切换，请重试。');
  return product;
}

export async function collectCurrent() {
  return fromActive(await activeProduct());
}

export async function collectPasted(input) {
  const link = productLink(input);
  let active;
  try { active = await activeProduct(); } catch { /* The current tab is optional. */ }
  if (active && active.link.id === link.id) {
    try { return await fromActive(active); } catch { /* Try the supplied link as well. */ }
  }
  let response;
  try {
    response = await fetch(link.url, {credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(25000)});
  } catch {
    throw new Error('后台无法访问这个链接。可在当前已打开的商品页使用「采集当前商品页」。');
  }
  if (!response.ok) throw new Error('拼多多返回 HTTP ' + response.status + '。请确认商品链接可用。');
  let resolved;
  try { resolved = productLink(response.url); } catch {
    throw new Error('链接跳转到了商品页以外的页面，可能需要登录、验证或重新分享。');
  }
  if (!resolved.id || (link.id && resolved.id !== link.id)) {
    throw new Error('该链接未解析到对应的商品详情，请使用含 goods_id 的完整分享链接。');
  }
  if (!/html/i.test(response.headers.get('content-type') ?? '')) throw new Error('该链接未返回 HTML 商品页。');
  const html = await response.text();
  if (html.length > 12000000) throw new Error('商品页面内容过大，请改用当前商品页入口。');
  // Parse in an inert template to avoid loading media or executing scripts.
  const parent = document.implementation.createHTMLDocument('');
  const template = parent.createElement('template');
  template.innerHTML = html;
  const page = readPage(template.content);
  page.pageTitle = template.content.querySelector('title')?.textContent?.trim() ?? '';
  page.status = [...template.content.querySelectorAll('h1,h2,[role="alert"],title')]
    .map(node => node.textContent.trim()).join(' ').slice(0, 800);
  return normalizeProduct(page, resolved, 'background');
}

