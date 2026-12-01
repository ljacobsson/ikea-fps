// Thin client for the IKEA endpoints used by ikea.com itself:
//  - sik.search.blue.cdtapps.com: product listing for a category
//  - web-api.ikea.com rotera:     3D model (GLB) lookup per article number
// All requests go through the content-script bridge so they carry Origin: www.ikea.com.

const ROTERA_CLIENT_ID = '4863e7d2-1428-4324-890b-ae5dede24fc6';
const SEARCH_VERSION = '20241114';
export const ROOT_ID = 'products';

export class IkeaApi {
  constructor(bridge, ru, lc) {
    this.bridge = bridge;
    this.ru = ru;
    this.lc = lc;
    this.modelInfoCache = new Map();
    this.searchCache = new Map();
  }

  get siteBase() {
    return `https://www.ikea.com/${this.ru}/${this.lc}`;
  }

  /** All products in a category (IKEA's own listing order), capped at `max`. */
  search(catId, max) {
    const key = `${catId}:${max}`;
    if (!this.searchCache.has(key)) {
      const promise = this.#search(catId, max);
      promise.catch(() => this.searchCache.delete(key));
      this.searchCache.set(key, promise);
    }
    return this.searchCache.get(key);
  }

  async #search(catId, max) {
    const url = `https://sik.search.blue.cdtapps.com/${this.ru}/${this.lc}/search?c=listaf&v=${SEARCH_VERSION}`;
    const body = {
      searchParameters: { input: catId, type: 'CATEGORY' },
      components: [
        {
          component: 'PRIMARY_AREA',
          columns: 4,
          types: { main: 'PRODUCT', breakouts: [] },
          filterConfig: { 'max-num-filters': 1 },
          window: { offset: 0, size: max },
        },
      ],
    };
    const res = await this.bridge.fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (res.status !== 200 || !res.data) throw new Error(`Product search failed (${res.status})`);
    const area = res.data.results?.find((r) => r.component === 'PRIMARY_AREA');
    const seen = new Set();
    const products = [];
    for (const item of area?.items ?? []) {
      if (!item.product) continue;
      const p = normalizeProduct(item.product);
      if (seen.has(p.id)) continue;
      seen.add(p.id);
      products.push(p);
    }
    return { products, total: area?.metadata?.max ?? products.length };
  }

  /** Resolves to { url, dims, mount } or null when the article has no 3D model. */
  modelInfo(itemNo) {
    if (!this.modelInfoCache.has(itemNo)) {
      const promise = this.#modelInfo(itemNo);
      promise.catch(() => this.modelInfoCache.delete(itemNo));
      this.modelInfoCache.set(itemNo, promise);
    }
    return this.modelInfoCache.get(itemNo);
  }

  async #modelInfo(itemNo) {
    const res = await this.bridge.fetch(`https://web-api.ikea.com/${this.ru}/${this.lc}/rotera/data/model/${itemNo}/`, {
      headers: { Accept: 'application/json;version=2', 'x-client-id': ROTERA_CLIENT_ID },
    });
    if (res.status !== 200 || !res.data?.modelUrl) return null;
    const dims = dimsFromMeasurements(res.data.measurements ?? []);
    const planes = res.data.planeClassification ?? [];
    const mount = planes.includes('floor') ? 'floor' : planes.includes('wall') ? 'wall' : planes.includes('ceiling') ? 'ceiling' : 'floor';
    return { url: res.data.modelUrl, dims, mount };
  }

  async arrayBuffer(url) {
    const res = await this.bridge.fetch(url, { as: 'arraybuffer' });
    if (res.status !== 200 || !res.data) throw new Error(`Download failed (${res.status}): ${url}`);
    return res.data;
  }

  async imageBitmap(url, maxSize = 512) {
    const buf = await this.arrayBuffer(url);
    const bitmap = await createImageBitmap(new Blob([buf]));
    if (bitmap.width <= maxSize && bitmap.height <= maxSize) return bitmap;
    const scale = maxSize / Math.max(bitmap.width, bitmap.height);
    const resized = await createImageBitmap(bitmap, {
      resizeWidth: Math.round(bitmap.width * scale),
      resizeHeight: Math.round(bitmap.height * scale),
      resizeQuality: 'high',
    });
    bitmap.close();
    return resized;
  }
}

/**
 * Overall size in meters from rotera's measurement list. Names vary a lot between
 * products: corner sofas only have "width left"/"width right", modular ones
 * "max. width"/"min. depth", sofas "height incl back cshns", and so on.
 */
export function dimsFromMeasurements(list) {
  const m = Object.fromEntries(list.map((x) => [x.measurementType.toLowerCase(), x.value / 1000]));
  const first = (...keys) => keys.map((k) => m[k]).find((v) => v > 0);
  // Fallback: the largest value whose name mentions `word`, ignoring part measurements.
  const parts = /seat|armrest|drawer|bed|shelf|leg|cushion|cshn|free|frame|backrest|chs|chaise|folded/;
  const largest = (word) => Math.max(0, ...Object.entries(m).filter(([k]) => k.includes(word) && !parts.test(k)).map(([, v]) => v)) || undefined;
  const corner = [m['width left'], m['width right']].filter((v) => v > 0);
  const w = first('width', 'max. width', 'total width', 'length') ?? (corner.length ? Math.max(...corner) : undefined) ?? first('diameter') ?? largest('width') ?? largest('length');
  if (!w) return null;
  // A corner piece's footprint is width left × width right ("depth" is just one arm's).
  const d =
    (corner.length === 2 ? Math.min(...corner) : undefined) ??
    first('depth', 'max. depth', 'total depth') ??
    first('diameter') ??
    largest('depth') ??
    Math.min(w, 0.5);
  const h = first('height', 'max. height', 'height incl back cshns', 'total height') ?? largest('height') ?? 0.5;
  return { w, d, h };
}

function normalizeProduct(p) {
  const price = p.salesPrice ?? {};
  return {
    id: p.itemNo ?? p.id,
    itemType: p.itemType,
    name: p.name ?? '',
    type: p.typeName ?? '',
    measure: p.itemMeasureReferenceText ?? '',
    price: formatPrice(price.current),
    prevPrice: price.previous ? formatPrice(price.previous) : null,
    priceLabel: price.prevPriceLabel ?? null,
    url: p.pipUrl,
    image: p.mainImageUrl,
    rating: p.ratingValue ?? null,
    ratingCount: p.ratingCount ?? 0,
    dims: parseMeasure(p.itemMeasureReferenceText ?? ''),
  };
}

function formatPrice(part) {
  if (!part) return '';
  return `${part.prefix ?? ''}${part.wholeNumber ?? ''}${part.separator ?? ''}${part.decimals ?? ''}${part.suffix ?? ''}`.trim();
}

/** "121x47x89 cm" → { w: 1.21, d: 0.47, h: 0.89 } (best effort; models refine it later). */
export function parseMeasure(text) {
  const unit = /\bmm\b/.test(text) ? 0.001 : /\bm\b/.test(text) && !/cm/.test(text) ? 1 : 0.01;
  const diameter = text.match(/Ø\s*([\d.,]+)/);
  const nums = (text.match(/[\d]+(?:[.,]\d+)?/g) ?? []).map((n) => parseFloat(n.replace(',', '.')) * unit);
  if (diameter) {
    const d = parseFloat(diameter[1].replace(',', '.')) * unit;
    const h = nums.find((n) => Math.abs(n - d) > 1e-6) ?? d * 0.8;
    return { w: d, d, h };
  }
  if (nums.length >= 3) return { w: nums[0], d: nums[1], h: nums[2] };
  if (nums.length === 2) return { w: nums[0], d: Math.min(nums[1], 0.6), h: Math.min(nums[1], 1.2) };
  return null;
}

/** Article numbers are printed as 305.994.79 on IKEA price tags. */
export function formatArticle(id) {
  const digits = String(id).replace(/\D/g, '').padStart(8, '0');
  return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6)}`;
}

/** Index over the category tree scraped from the ikea.com page. */
export class Catalog {
  constructor(tree, { rootName, siteBase }) {
    this.nodes = new Map();
    this.root = {
      id: ROOT_ID,
      name: rootName,
      url: `${siteBase}/cat/products-products/`,
      image: null,
      parent: null,
      children: [],
    };
    this.nodes.set(ROOT_ID, this.root);
    const add = (raw, parent) => {
      if (!raw?.id || this.nodes.has(raw.id)) return;
      const node = {
        id: raw.id,
        name: raw.name,
        url: raw.url ? new URL(raw.url, 'https://www.ikea.com').href : null,
        image: raw.im ?? null,
        parent,
        children: [],
      };
      this.nodes.set(node.id, node);
      parent.children.push(node);
      for (const sub of raw.subs ?? []) add(sub, node);
    };
    for (const top of tree ?? []) add(top, this.root);
  }

  get(id) {
    return this.nodes.get(id) ?? null;
  }

  ancestors(node) {
    const out = [];
    for (let n = node.parent; n; n = n.parent) out.unshift(n);
    return out;
  }

  /** Departments to connect to from `node`, most relevant first. */
  links(node) {
    const exclude = new Set([node, ...this.ancestors(node)]);
    const out = [];
    const push = (n) => {
      if (!exclude.has(n)) {
        exclude.add(n);
        out.push(n);
      }
    };
    node.children.forEach(push);
    node.parent?.children.forEach(push);
    this.root.children.forEach(push);
    return out;
  }
}
