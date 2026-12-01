import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';

/**
 * DRACOLoader that boots its workers from a file packaged with the extension
 * (dist/draco/draco-worker.js, generated at build time) instead of a blob: URL,
 * which MV3's extension-page CSP doesn't allow.
 */
export class PackagedDRACOLoader extends DRACOLoader {
  _initDecoder() {
    if (this.decoderPending) return this.decoderPending;
    this.decoderPending = fetch('draco/draco_decoder.wasm')
      .then((res) => res.arrayBuffer())
      .then((wasm) => {
        this.decoderConfig.wasmBinary = wasm;
        this.workerSourceURL = new URL('draco/draco-worker.js', location.href).href;
      });
    return this.decoderPending;
  }
}
