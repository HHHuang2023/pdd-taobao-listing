// This function also runs as an isolated script in the active tab.
export function readPage(doc = document) {
  const text = selector => doc.querySelector(selector)?.textContent?.trim() ?? '';
  const meta = name => doc.querySelector('meta[property="' + name + '"]')?.content ?? '';
  const pages = [...doc.querySelectorAll('script:not([src])')].map(node => node.textContent)
    .filter(value => value.length <= 4500000 &&
      /rawData|initDataObj|__INITIAL_STATE__|__NEXT_DATA__|goods_?name|ld\+json|"@type"\s*:\s*"Product"/i.test(value))
    .slice(0, 24);
  const pick = (node, names) => names.map(name => node.getAttribute(name)).find(Boolean) ?? '';
  function photos(selector) {
    return [...doc.querySelectorAll(selector)].slice(0, 160).map(node =>
      pick(node, ['data-original', 'data-src', 'data-lazy-src', 'src']) || node.currentSrc || '');
  }
  // Class tokens used by the desktop product renderer, alongside semantic selectors.
  const gallery = '[data-testid*="gallery" i], [class*="goods-gallery" i], [class*="topGallery"], [class*="goodsBanner"], .goods-swiper, .LI0RiaQi';
  const detail = '[data-testid*="goods-detail" i], [data-testid*="detail-gallery" i], .goods-detail, .goodsDetail, .detail-gallery, .detailGallery, [class*="detailGallery"], [class*="goods-detail-content"], .jwq0kbfa, [aria-label="点击查看大图"]';
  const inContainers = (containers, descendants) =>
    containers.split(',').flatMap(container => descendants.map(child => container.trim() + ' ' + child)).join(',');
  const propertyGroup = '[data-testid="goods-attributes"], [data-testid="goods-parameters"], .goods-attributes, .goods-parameters';
  const propertyRows = [...doc.querySelectorAll(inContainers(propertyGroup, ['tr', 'dt + dd']) +
    ', [itemprop="additionalProperty"], .JXpYjWQ6, .rvDQXd5P, .RY5AHn6B, .iUUH2sOQ')].slice(0, 120);
  const field = node => (node?.getAttribute('content') ?? node?.textContent ?? '').trim();
  const attributes = propertyRows.map(row => {
    if (row.tagName === 'DD') return [field(row.previousElementSibling), field(row)];
    if (row.tagName === 'TR') {
      const cells = [...row.querySelectorAll('th, td')];
      return cells.length === 2 ? cells.map(field) : [];
    }
    return [
      field(row.querySelector('[itemprop="name"], .lZgmavkW, .ECkIxtZS, .ZamFNzqv, .rMnkPxwx')),
      field(row.querySelector('[itemprop="value"], ._kJOHlnu, .eySxBFLD, .U2H_DQlj, .KjtdjVU2')),
    ];
  }).filter(([name, value]) => name && value);
  const galleryVideo = inContainers(gallery, ['video']);
  const cover = doc.querySelector('.b482OWdu')?.style?.backgroundImage ?? '';
  const coverUrl = /^url\(["']?(https:\/\/[^"'()]+)["']?\)$/.exec(cover)?.[1] ?? '';
  return {
    title: text('.tLYIg_Ju, [data-testid="goods-title"], .goods-title, .goodsTitle, [itemtype$="/Product"] [itemprop="name"], h1'),
    metaTitle: meta('og:title'),
    shareImage: meta('og:image'),
    shareDescription: meta('og:description'),
    description: text('[itemtype$="/Product"] [itemprop="description"], .goods-description, .goodsDescription, .H3PGeW_l'),
    attributes,
    images: [...photos(inContainers(gallery, ['img'])), ...photos('img[itemprop="image"]'),
      coverUrl, ...[...doc.querySelectorAll(galleryVideo)].slice(0, 12).map(node => node.getAttribute('poster') ?? '')],
    details: photos(inContainers(detail, ['img'])),
    videos: [
      ...[...doc.querySelectorAll(inContainers(gallery + ',' + detail, ['video', 'video source']) +
        ', video[itemprop="contentUrl"], video[data-testid="goods-video"], video.dsH5kC7J')]
        .slice(0, 30)
        .flatMap(node => [node.currentSrc, node.getAttribute('src')]),
    ],
    pages,
    status: (doc.body?.innerText || doc.body?.textContent || '').slice(0, 500),
    pageTitle: doc.title,
    href: doc === document ? location.href : '',
  };
}

// The current page may hydrate its product components after loading the share shell.
export function readLiveState(goodsId) {
  const fields = [
    'goodsID', 'goodsId', 'goods_id', 'goodsName', 'goods_name', 'goodsTitle', 'goods_title',
    'title', 'name', 'topGallery', 'top_gallery', 'gallery', 'banner', 'goodsGallery', 'goods_gallery',
    'goodsImageList', 'detailGallery', 'detail_gallery', 'detailImages', 'detail_images', 'descImages',
    'image', 'thumbUrl', 'thumb_url', 'hdThumbUrl', 'hd_thumb_url',
    'video', 'videos', 'videoUrl', 'video_url', 'videoGallery', 'video_gallery', 'descVideoGallery',
    'desc_video_gallery', 'goodsVideo', 'goods_video', 'portraitImages', 'portrait_images', 'gallery3x4',
    'whiteImage', 'white_image', 'whiteImages', 'white_images', 'goodsDesc', 'goods_desc', 'description',
    'skus', 'sku', 'skuList', 'sku_list', 'goodsSkus', 'goods_skus', 'goodsProperty', 'goods_property',
    'goodsProperties', 'goods_properties', 'goodsPropertyList', 'goods_property_list', 'properties', 'attributes',
    'mallName', 'mall_name', 'shopName', 'shop_name', 'minGroupPrice', 'min_group_price', 'minOnSaleGroupPrice', 'price',
  ];
  const seen = new WeakSet();
  const products = new Set();
  function inspect(root, depth = 0) {
    if (!root || typeof root !== 'object' || depth > 4 || products.size >= 24 || seen.has(root)) return;
    seen.add(root);
    try {
      const goods = root.goods ?? root.goodsDetail ?? root.product ?? root;
      if (String(goods?.goodsID ?? goods?.goodsId ?? goods?.goods_id ?? '') === goodsId) {
        const data = Object.fromEntries(fields.filter(key => goods[key] != null).map(key => [key, goods[key]]));
        data.skus ??= root.skus ?? root.skuList ?? root.sku_list;
        data.goodsProperties ??= root.goodsProperties ?? root.goods_properties ?? root.goodsProperty ??
          root.goods_property ?? root.goodsPropertyList ?? root.goods_property_list;
        const json = JSON.stringify(data);
        if (json.length <= 2500000) products.add(json);
      }
      if (root.needLogin === true || root.need_login === true) products.add('{"needLogin":true}');
      for (const key of ['props', 'pageProps', 'store', 'initDataObj', 'data', 'value', 'oakData']) {
        inspect(root[key], depth + 1);
      }
    } catch {
      // Some component properties are lazy or non-serializable.
    }
  }
  for (const key of ['rawData', '__INITIAL_STATE__', '__NEXT_DATA__', '__PRELOADED_STATE__']) inspect(window[key]);
  const anchors = document.querySelectorAll('.tLYIg_Ju, .b482OWdu, .jwq0kbfa, [itemprop="name"], [data-testid="goods-title"], video, h1');
  const walked = new Set();
  for (const node of [...anchors, ...[...document.querySelectorAll('img')].slice(0, 12)].slice(0, 45)) {
    const key = Object.keys(node).find(name => name.startsWith('__reactFiber$') || name.startsWith('__reactInternalInstance$'));
    let fiber = key && node[key];
    for (let depth = 0; fiber && depth < 60 && !walked.has(fiber); depth++, fiber = fiber.return) {
      walked.add(fiber);
      inspect(fiber.memoizedProps);
      inspect(fiber.stateNode?.store);
      inspect(fiber.stateNode?.context);
    }
  }
  return [...products];
}

