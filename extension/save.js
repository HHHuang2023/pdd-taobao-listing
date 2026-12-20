import { isGenericProductTitle, mediaKey, mediaUrl } from './links.js';
import { workbook } from './excel.js';

const groups = ['主图', '3比4主图', '白底图', '详情图', '销售属性图', 'SKU搜索主图', '视频'];
const extensions = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif',
  'image/avif': 'avif', 'image/bmp': 'bmp', 'image/heic': 'heic',
  'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov', 'video/x-m4v': 'm4v',
};
const mediaLimit = 250 * 1024 * 1024;
const titleSegments = new Intl.Segmenter('zh-CN', {granularity: 'grapheme'});
const brandName = /^(?:品牌(?:名称|名)?|商品品牌|brand)$/iu;

export function isFileStateError(error) {
  return ['InvalidStateError', 'NotReadableError', 'NoModificationAllowedError'].includes(error?.name);
}

async function retryFileOperation(operation) {
  try {
    return await operation();
  } catch (error) {
    if (!isFileStateError(error)) throw error;
    await new Promise(resolve => setTimeout(resolve, 120));
    return operation();
  }
}

export function safeName(name, limit = 72) {
  const result = [...String(name ?? '').replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim()]
    .slice(0, limit).join('').replace(/^[. ]+|[. ]+$/g, '');
  if (/^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(result)) return '_' + result;
  return result || '未命名';
}

async function readFile(dir, name, read = file => file) {
  try {
    return await retryFileOperation(async () => {
      const file = await (await dir.getFileHandle(name)).getFile();
      return read(file);
    });
  } catch (error) {
    if (error.name === 'NotFoundError') return null;
    throw error;
  }
}

async function writeFile(dir, name, contents) {
  try {
    await retryFileOperation(async () => {
      const handle = await dir.getFileHandle(name, {create: true});
      const writer = (await handle.createWritable({mode: 'exclusive'})).getWriter();
      try {
        await writer.write(contents);
        await writer.close();
      } catch (error) {
        await writer.abort().catch(() => {});
        throw error;
      }
    });
  } catch (error) {
    if (isFileStateError(error) || error.name === 'NotAllowedError') {
      throw new DOMException('无法写入「' + name + '」。', error.name);
    }
    throw error;
  }
}

export function attributeDocument(product) {
  return {
    商品编号: product.id,
    宝贝标题: product.title,
    导购标题: product.guideTitle,
    商品属性: product.attributes.map(([name, value]) => ({名称: name, 值: value})),
    采集状态: product.attributes.some(([name]) => name !== '品牌') ? '已采集' : '未识别到其他商品属性',
  };
}

export function makeGuideTitle(title) {
  const clean = title.trim().replace(/\s+/gu, ' ');
  let guideTitle = '';
  let width = 0;
  for (const {segment} of titleSegments.segment(clean)) {
    let segmentWidth = 0;
    for (const character of segment) segmentWidth += character.codePointAt(0) <= 0x7f ? 1 : 2;
    if (width + segmentWidth > 30) break;
    guideTitle += segment;
    width += segmentWidth;
  }
  return guideTitle.trimEnd();
}

function listingProduct(product) {
  const guideTitle = makeGuideTitle(product.title);
  const attributes = [['品牌', '无品牌'],
    ...product.attributes.filter(([name]) => !brandName.test(name.trim()))];
  return {...product, guideTitle, attributes};
}

async function getProductDir(root, product) {
  const prefix = product.id + '_';
  const name = prefix + safeName(product.title, 44);
  const matches = [];
  for await (const entry of root.values()) {
    if (entry.kind === 'directory' && entry.name.startsWith(prefix) &&
        !isGenericProductTitle(entry.name.slice(prefix.length))) matches.push(entry);
  }
  return matches.find(entry => entry.name === name) || matches.sort((a, b) => a.name.localeCompare(b.name))[0] ||
    root.getDirectoryHandle(name, {create: true});
}

function jobsFor(product) {
  const categoryLists = [
    product.mainImages, product.portraitImages, product.whiteImages, product.detailImages,
    product.skus.map(sku => ({url: sku.image, label: Object.values(sku.properties).join('_') || sku.name || sku.id})),
    product.skus.map(sku => ({url: sku.searchImage, label: Object.values(sku.properties).join('_') || sku.name || sku.id})),
    product.videos,
  ];
  return groups.flatMap((group, index) => {
    const seen = new Set();
    const entries = [];
    for (const item of categoryLists[index]) {
      const url = mediaUrl(typeof item === 'string' ? item : item.url, product.source);
      if (!url || seen.has(mediaKey(url))) continue;
      seen.add(mediaKey(url));
      const ext = item.label ? '_' + safeName(item.label, 24) : '';
      entries.push({group, url, stem: String(entries.length + 1).padStart(2, '0') + ext});
    }
    return entries;
  });
}

async function unusedFilename(dir, stem, ext) {
  for (let index = 0; index < 10000; index++) {
    const name = stem + (index ? '_' + (index + 1) : '') + '.' + ext;
    const file = await readFile(dir, name);
    if (!file || !file.size) return name;
  }
  throw new Error('素材目录内已有太多重名文件。');
}

async function saveAsset(dir, job) {
  if (/\.m3u8(?:[?#]|$)/i.test(job.url)) throw new Error('流媒体清单，需补原始视频文件。');
  const response = await fetch(job.url, {
    credentials: 'omit', signal: AbortSignal.timeout(120000), cache: 'no-store',
  });
  try {
    if (!response.ok || !response.body) throw new Error('源站返回 HTTP ' + response.status);
    if (!mediaUrl(response.url)) throw new Error('素材被重定向到未知站点。');
    const type = (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
    let ext = extensions[type];
    if (type === 'application/octet-stream' || !type) {
      ext = new URL(response.url).pathname.match(/\.(jpe?g|png|webp|gif|avif|bmp|heic|mp4|webm|mov|m4v)$/i)?.[1].toLowerCase();
    }
    const video = ext && ['mp4', 'webm', 'mov', 'm4v'].includes(ext);
    if (!ext || (job.group === '视频') !== Boolean(video)) throw new Error('源站响应的文件类型与素材不符。');
    if (Number(response.headers.get('content-length')) > mediaLimit) throw new Error('文件超过 250 MB。');
    const name = await unusedFilename(dir, job.stem, ext);
    const target = await retryFileOperation(async () => {
      const file = await dir.getFileHandle(name, {create: true});
      return file.createWritable({mode: 'exclusive'});
    });
    let size = 0;
    await response.body.pipeThrough(new TransformStream({
      transform(chunk, controller) {
        size += chunk.length;
        if (size > mediaLimit) throw new Error('文件超过 250 MB。');
        controller.enqueue(chunk);
      },
      flush() {
        if (!size) throw new Error('源站返回空文件。');
      },
    })).pipeTo(target);
    return name;
  } finally {
    if (response.body && !response.body.locked) await response.body.cancel().catch(() => {});
  }
}

function merge(old, product) {
  if (old.id !== product.id) return product;
  const result = {...product};
  for (const field of ['description', 'shop', 'sourcePrice']) result[field] ||= old[field] || '';
  for (const field of ['mainImages', 'detailImages', 'portraitImages', 'whiteImages', 'videos']) {
    const urls = new Map();
    for (const item of [...(old[field] ?? []), ...product[field]]) {
      const url = mediaUrl(item, product.source);
      if (url) urls.set(mediaKey(url), url);
    }
    result[field] = [...urls.values()];
  }
  if (!product.skus.length && Array.isArray(old.skus)) result.skus = old.skus;
  if (Array.isArray(old.attributes) && !product.attributes.some(([name]) => !brandName.test(name.trim()))) {
    result.attributes = old.attributes;
  }
  return result;
}

export async function saveBundle(root, product, template, category, onProgress) {
  // Serialize repeated requests across side panel windows of the same extension.
  return navigator.locks.request('pdd-product-' + product.id, async () => {
    const folder = await retryFileOperation(() => getProductDir(root, product));
    const assetRoot = await retryFileOperation(() => folder.getDirectoryHandle(product.id, {create: true}));
    const dirs = new Map();
    for (const group of groups) {
      dirs.set(group, await retryFileOperation(() => assetRoot.getDirectoryHandle(group, {create: true})));
    }

    const reportName = '商品资料.json';
    const oldText = await readFile(folder, reportName, file => file.size < 5000000 ? file.text() : '');
    let old = {};
    try {
      if (oldText) old = JSON.parse(oldText) ?? {};
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      throw new Error('已有「商品资料.json」无法解析。请先将该文件另存到其他目录，再重试。');
    }
    const merged = listingProduct(merge(old ?? {}, product));
    const previousToken = old.listing?.folderToken;
    const folderToken = old.id === product.id && old.listing?.folder === folder.name &&
      typeof previousToken === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(previousToken) ?
      previousToken : crypto.randomUUID();
    const original = new Map();
    for (const record of Array.isArray(old?.files) ? old.files : []) {
      if (record?.file && record.file === safeName(record.file, 120) &&
          dirs.has(record.type) && mediaUrl(record.url, product.source)) {
        original.set(record.type + '|' + mediaKey(record.url), record.file);
      }
    }
    const counts = Object.fromEntries(groups.map(group => [group, 0]));
    const files = [];
    const jobs = jobsFor(merged);
    const excelName = '发品模版-' + safeName(template.name, 30) + '.xlsx';
    const existingWorkbook = Boolean((await readFile(folder, excelName))?.size);
    if (!existingWorkbook) await writeFile(folder, excelName, workbook(merged, template, category));
    const attributeName = '商品属性.json';
    await writeFile(folder, attributeName, JSON.stringify(attributeDocument(merged), null, 2));

    let errors = 0;
    let reused = 0;
    const pendingIssues = product.issues.filter(line => !line.startsWith('待补：'));
    async function writeReport() {
      const issues = [...pendingIssues];
      for (const group of groups) if (!counts[group]) issues.push('待补：' + group);
      if (!merged.skus.length) issues.push('待补：SKU');
      if (merged.attributes.length === 1) issues.push('待补：其他商品属性。页面如有「参数」入口，可展开后再次采集。');
      if (errors) issues.push(errors + ' 个素材写入失败，详见 files。重新采集可重试。');
      if (existingWorkbook) issues.push('保留已有 Excel。如本次采到新的 SKU，请以商品 JSON 核对。');
      const report = {...merged, category, files, listing: {folder: folder.name, counts, reused,
        excel: excelName, attributes: attributeName, folderToken}, issues};
      await writeFile(folder, reportName, JSON.stringify(report, null, 2));
      return report;
    }

    const pending = [];
    function markSaved(job, record, name) {
      record.file = name;
      record.localPath = [product.id, job.group, name].join('/');
      record.error = '';
      counts[job.group]++;
    }
    for (const job of jobs) {
      const record = {type: job.group, url: job.url, file: '', localPath: '', error: '尚未下载'};
      const known = original.get(job.group + '|' + mediaKey(job.url));
      if (known && (await readFile(dirs.get(job.group), known))?.size) {
        markSaved(job, record, known);
        reused++;
      } else {
        pending.push({job, record});
      }
      files.push(record);
    }

    let report = await writeReport();
    for (const [index, {job, record}] of pending.entries()) {
      onProgress(reused + index, jobs.length, job.group);
      try {
        markSaved(job, record, await saveAsset(dirs.get(job.group), job));
      } catch (error) {
        if (isFileStateError(error)) {
          record.error = '本地文件保存失败。请关闭占用文件的程序，重新选择保存文件夹后重试。';
        } else {
          record.error = error.name === 'TimeoutError' ? '下载超时' : error.message;
        }
        errors++;
      }
      report = await writeReport();
    }
    onProgress(jobs.length, jobs.length, '');
    return report;
  });
}

