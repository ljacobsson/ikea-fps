// RPC client for the content script running in the parent ikea.com page.
// The parent hands us a MessagePort right after the iframe loads.

const PARENT_ORIGIN = 'https://www.ikea.com';

export function connectBridge(timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      window.removeEventListener('message', onMessage);
      reject(new Error('No connection to ikea.com. Open the 3D store from an IKEA category page.'));
    }, timeoutMs);

    function onMessage(event) {
      if (event.origin !== PARENT_ORIGIN || event.data?.type !== 'ikea-fps:connect' || !event.ports[0]) return;
      clearTimeout(timer);
      window.removeEventListener('message', onMessage);
      resolve(new Bridge(event.ports[0]));
    }
    window.addEventListener('message', onMessage);
  });
}

class Bridge {
  constructor(port) {
    this.port = port;
    this.nextId = 1;
    this.pending = new Map();
    port.onmessage = (event) => {
      const { id, ok, result, error } = event.data;
      const entry = this.pending.get(id);
      if (!entry) return;
      this.pending.delete(id);
      ok ? entry.resolve(result) : entry.reject(new Error(error));
    };
  }

  call(op, args) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.port.postMessage({ id, op, args });
    });
  }

  /** @returns {Promise<{status:number, data:any}>} */
  fetch(url, options = {}) {
    return this.call('fetch', { url, ...options });
  }

  catalog() {
    return this.call('catalog');
  }

  navigate(url) {
    return this.call('navigate', { url });
  }

  close() {
    return this.call('close');
  }
}
