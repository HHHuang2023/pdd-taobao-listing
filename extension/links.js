const siteSuffixes = ['yangkeduo.com', 'pinduoduo.com'];
const mediaSuffixes = [...siteSuffixes, 'pddpic.com', 'pddvideo.com', 'pddugc.com', 'pddimg.com'];
const matches = (host, suffixes) => suffixes.some(suffix => host === suffix || host.endsWith('.' + suffix));
const allowed = (url, suffixes) => url.protocol === 'https:' && !url.username && !url.password &&
  !url.port && matches(url.hostname, suffixes);

export function isGenericProductTitle(title) {
  const text = String(title ?? '').trim().replace(/\s+/gu, '');
  return /^(?:拼多多(?:商城|购物|官网|官方网站)?|pinduoduo|商品详情|首页|安全验证|登录)(?:[-—_|·]?(?:拼多多(?:商城)?|pinduoduo))?$/iu.test(text);
}

export function productLink(input) {
  const source = String(input ?? '').replaceAll('\\&', '&').replaceAll('&amp;', '&');
  for (const match of source.matchAll(/https?:\/\/[^\s<>"）】\])，。]+/ig)) {
    let url;
    try {
      url = new URL(match[0]);
    } catch {
      continue;
    }
    if (!allowed(url, siteSuffixes)) continue;
    url.hash = '';
    const id = url.searchParams.get('goods_id') ?? '';
    if (/^\d{5,24}$/.test(id) && /^\/goods\d*\.html$/i.test(url.pathname)) {
      return {url, id, canonical: url.origin + url.pathname + '?goods_id=' + id};
    }
    if (['p.pinduoduo.com', 'mobile.yangkeduo.com'].includes(url.hostname) &&
        /^\/(?:[a-zA-Z0-9_-]{4,32}|(?:s|t)\/[a-zA-Z0-9_-]{4,32})\/?$/.test(url.pathname)) {
      return {url, id: '', canonical: ''};
    }
  }
  throw new Error('请使用带商品编号的拼多多网页链接，或 p.pinduoduo.com 商品短链。');
}

export function mediaUrl(value, base) {
  if (typeof value !== 'string' || !/^(https:\/\/|\/\/)/i.test(value)) return '';
  try {
    const url = new URL(value, base);
    if (!allowed(url, mediaSuffixes)) return '';
    if (/(?:^|\/)(?:share[_-]?logo|pdd[_-]?logo|pinduoduo[_-]?logo)(?:[._/-]|$)/i.test(url.pathname)) return '';
    url.hash = '';
    return url.href;
  } catch {
    return '';
  }
}

export function mediaKey(value) {
  const url = new URL(value);
  return url.origin + url.pathname;
}

