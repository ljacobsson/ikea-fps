// Runs on www.ikea.com. Adds the "enter the store" button on category (product
// listing) pages and hosts the 3D world in a fullscreen extension iframe.
//
// IKEA's model API only answers requests whose Origin is https://www.ikea.com, so
// the world can't fetch it directly from its chrome-extension:// origin. Instead
// this script acts as a small fetch proxy over a private MessageChannel.
(() => {
  if (window.top !== window) return;

  const EXT_ORIGIN = new URL(chrome.runtime.getURL('')).origin;
  const PROXY_HOSTS = new Set(['www.ikea.com', 'web-api.ikea.com', 'sik.search.blue.cdtapps.com']);
  const CAT_PATH = /^\/([a-z]{2})\/([a-z]{2})\/cat\/([^/]+)\/?/i;

  let button = null;
  let frame = null;
  let port = null;
  let savedOverflow = '';
  let catalogPromise = null;

  let infoCache = { path: null, info: null };
  function pageInfo() {
    if (infoCache.path !== location.pathname) {
      infoCache = { path: location.pathname, info: computePageInfo() };
    }
    return infoCache.info;
  }

  function computePageInfo() {
    const m = location.pathname.match(CAT_PATH);
    if (!m) return null;
    const [, ru, lc, slug] = m;
    const hydrated = readHydration();
    let cat = hydrated.catId;
    if (!cat) {
      const idMatch = slug.match(/-([a-z]{0,4}\d+)$/i);
      cat = idMatch ? idMatch[1] : slug.endsWith('products') ? 'products' : null;
    }
    if (!cat) return null;
    return { ru: ru.toLowerCase(), lc: lc.toLowerCase(), cat };
  }

  // IKEA server-renders hydration JSON for its page fragments. One of them carries the
  // full product category tree ("catalogSlim"), another the current category id.
  function readHydration(doc = document) {
    const out = { catalog: null, catId: null };
    for (const s of doc.querySelectorAll('script[type="text/hydrate"]')) {
      let json;
      try {
        json = JSON.parse(s.textContent);
      } catch {
        continue;
      }
      out.catalog ??= findKey(json, 'catalogSlim', 6);
      out.catId ??= findKey(json, 'hierarchyObj', 4)?.id ?? null;
    }
    return out;
  }

  function findKey(obj, key, depth) {
    if (!obj || typeof obj !== 'object' || depth < 0) return undefined;
    if (Object.hasOwn(obj, key)) return obj[key];
    for (const v of Object.values(obj)) {
      const found = findKey(v, key, depth - 1);
      if (found !== undefined) return found;
    }
    return undefined;
  }

  function getCatalog() {
    catalogPromise ??= (async () => {
      const local = readHydration().catalog;
      if (Array.isArray(local)) return local;
      // Fall back to a fresh server render of the current page.
      const html = await (await fetch(location.href, { credentials: 'include' })).text();
      const doc = new DOMParser().parseFromString(html, 'text/html');
      return readHydration(doc).catalog ?? [];
    })();
    return catalogPromise;
  }

  // --- Button ------------------------------------------------------------------

  const isSwedish = () => /^\/se\/sv\//.test(location.pathname);

  function ensureButton() {
    const info = pageInfo();
    if (!info || frame) {
      button?.remove();
      button = null;
      return;
    }
    if (button?.isConnected) return;
    button = document.createElement('button');
    button.type = 'button';
    button.className = 'ikea-fps-enter';
    button.innerHTML = `
      <span class="ikea-fps-enter__icon" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="22" height="22"><path fill="currentColor" d="M12 2 2 7v10l10 5 10-5V7L12 2zm0 2.2L19.8 8 12 11.8 4.2 8 12 4.2zM4 9.6l7 3.5v6.7l-7-3.5V9.6zm9 10.2v-6.7l7-3.5v6.7l-7 3.5z"/></svg>
      </span>
      <span class="ikea-fps-enter__text">
        <strong>${isSwedish() ? 'Gå in i varuhuset' : 'Enter the store'}</strong>
        <small>${isSwedish() ? 'Visa kategorin i 3D' : 'Walk this category in 3D'}</small>
      </span>`;
    button.addEventListener('click', openWorld);
    document.body.appendChild(button);
  }

  // --- World iframe ---------------------------------------------------------------

  function openWorld() {
    const info = pageInfo();
    if (!info || frame) return;
    button?.remove();
    button = null;

    frame = document.createElement('iframe');
    frame.className = 'ikea-fps-frame';
    frame.allow = 'fullscreen; autoplay';
    const title = document.querySelector('h1')?.textContent.trim() ?? '';
    frame.src = `${chrome.runtime.getURL('world.html')}#${new URLSearchParams({ ...info, title })}`;
    frame.addEventListener(
      'load',
      () => {
        const channel = new MessageChannel();
        port = channel.port1;
        port.onmessage = onRequest;
        frame.contentWindow.postMessage({ type: 'ikea-fps:connect' }, EXT_ORIGIN, [channel.port2]);
        frame.focus();
      },
      { once: true },
    );
    savedOverflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    document.documentElement.appendChild(frame);
  }

  function closeWorld() {
    port?.close();
    port = null;
    frame?.remove();
    frame = null;
    document.documentElement.style.overflow = savedOverflow;
    ensureButton();
  }

  async function onRequest(event) {
    const { id, op, args } = event.data ?? {};
    const reply = (msg, transfer = []) => port?.postMessage({ id, ...msg }, transfer);
    try {
      switch (op) {
        case 'catalog':
          reply({ ok: true, result: await getCatalog() });
          break;
        case 'fetch': {
          const { result, transfer } = await proxyFetch(args);
          reply({ ok: true, result }, transfer);
          break;
        }
        case 'navigate': {
          const url = new URL(args.url);
          if (url.hostname !== 'www.ikea.com') throw new Error('Refusing to navigate off ikea.com');
          closeWorld();
          location.href = url.href;
          break;
        }
        case 'close':
          closeWorld();
          break;
        default:
          throw new Error(`Unknown op ${op}`);
      }
    } catch (err) {
      reply({ ok: false, error: String(err?.message ?? err) });
    }
  }

  async function proxyFetch({ url, method = 'GET', headers = {}, body, as = 'json' }) {
    const target = new URL(url);
    if (target.protocol !== 'https:' || !PROXY_HOSTS.has(target.hostname)) {
      throw new Error(`Host not allowed: ${target.hostname}`);
    }
    const res = await fetch(target.href, { method, headers, body, credentials: 'omit' });
    if (!res.ok || res.status === 204) return { result: { status: res.status, data: null }, transfer: [] };
    if (as === 'arraybuffer') {
      const data = await res.arrayBuffer();
      return { result: { status: res.status, data }, transfer: [data] };
    }
    return { result: { status: res.status, data: await res.json() }, transfer: [] };
  }

  // Category pages can change via client-side navigation (filters, sorting).
  ensureButton();
  let lastPath = location.pathname;
  setInterval(() => {
    if (location.pathname !== lastPath) {
      lastPath = location.pathname;
      catalogPromise = null;
    }
    ensureButton();
  }, 1000);
})();
