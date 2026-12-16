// This function also runs as an isolated script in the active tab.
export function readPage(doc = document) {
  const text = selector => doc.querySelector(selector)?.textContent?.trim() ?? '';
  const meta = name => doc.querySelector('meta[property="' + name + '"]')?.content ?? '';
  const pages = [...doc.querySelectorAll('script:not([src])')].map(node => node.textContent)
    .filter(value => value.length <= 4500000 &&
      /rawData|initDataObj|__INITIAL_STATE__|__NEXT_DATA__|goods_name|ld\+json|"@type"\s*:\s*"Product"/i.test(value))
    .slice(0, 24);
  const pick = (node, names) => names.map(name => node.getAttribute(name)).find(Boolean) ?? '';
  function photos(selector) {
    return [...doc.querySelectorAll(selector)].slice(0, 160).map(node =>
      pick(node, ['data-original', 'data-src', 'data-lazy-src', 'src']) || node.currentSrc || '');
  }
  const gallery = '[data-testid*="gallery" i], [class*="goods-gallery" i], [class*="topGallery"], [class*="goodsBanner"], .goods-swiper, [itemprop="image"]';
  const detail = '[data-testid*="goods-detail" i], [data-testid*="detail-gallery" i], .goods-detail, .goodsDetail, .detail-gallery, .detailGallery, [class*="detailGallery"], [class*="goods-detail-content"]';
  const inContainers = (containers, descendants) =>
    containers.split(',').flatMap(container => descendants.map(child => container.trim() + ' ' + child)).join(',');
  const propertyGroup = '[data-testid="goods-attributes"], [data-testid="goods-parameters"], .goods-attributes, .goods-parameters';
  const propertyRows = [...doc.querySelectorAll(inContainers(propertyGroup, ['tr', 'dt + dd']) +
    ', [itemprop="additionalProperty"]')].slice(0, 120);
  const field = node => (node?.getAttribute('content') ?? node?.textContent ?? '').trim();
  const attributes = propertyRows.map(row => {
    if (row.tagName === 'DD') return [field(row.previousElementSibling), field(row)];
    if (row.tagName === 'TR') {
      const cells = [...row.querySelectorAll('th, td')];
      return cells.length === 2 ? cells.map(field) : [];
    }
    return [field(row.querySelector('[itemprop="name"]')), field(row.querySelector('[itemprop="value"]'))];
  }).filter(([name, value]) => name && value);
  return {
    title: meta('og:title') || text('[itemprop="name"], [data-testid="goods-title"], .goods-title, .goodsTitle, h1'),
    description: meta('og:description') || doc.querySelector('meta[name="description"]')?.content ||
      text('[itemprop="description"], .goods-description, .goodsDescription'),
    attributes,
    images: [meta('og:image'), ...photos(inContainers(gallery, ['img'])),
      ...photos('img[itemprop="image"]')],
    details: photos(inContainers(detail, ['img'])),
    videos: [
      meta('og:video:secure_url') || meta('og:video'),
      ...[...doc.querySelectorAll(inContainers(gallery + ',' + detail, ['video', 'video source']) +
        ', video[itemprop="contentUrl"], video[data-testid="goods-video"]')]
        .map(node => node.currentSrc || node.getAttribute('src') || ''),
    ],
    pages,
    status: (doc.body?.innerText || doc.body?.textContent || '').slice(0, 500),
    pageTitle: doc.title,
    href: doc === document ? location.href : '',
  };
}

// Read already-rendered product state carried by the page's own scripts.
export function readLiveState() {
  const keys = ['rawData', '__INITIAL_STATE__', '__NEXT_DATA__', '__PRELOADED_STATE__'];
  const products = [];
  for (const key of keys) {
    try {
      const root = window[key];
      const values = [root, root?.props?.pageProps, root?.store?.initDataObj, root?.initDataObj, root?.data];
      for (const value of values) {
        if (!value || typeof value !== 'object') continue;
        const data = {
          goods: value.goods ?? value.goodsDetail ?? value.product ??
            (value.goodsName || value.goods_name ? value : undefined),
          skus: value.skus ?? value.skuList ?? value.sku_list,
          goodsProperties: value.goodsProperties ?? value.goods_properties ?? value.goodsProperty ??
            value.goods_property ?? value.goodsPropertyList ?? value.goods_property_list,
          needLogin: value.needLogin ?? value.need_login,
        };
        if (!data.goods && !data.needLogin) continue;
        const json = JSON.stringify(data);
        if (json.length <= 4500000) products.push(json);
      }
    } catch {
      // The page may supply a getter or a non-serializable state object.
    }
  }
  return [...new Set(products)].slice(0, 12);
}

