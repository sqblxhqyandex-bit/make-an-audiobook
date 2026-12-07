// Loaded only in the model-delivery candidate build.
const upstreamFetch = self.fetch.bind(self);
const pinnedModel = 'https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/1939ad2a8e416c0acfeecc08a694d14ef25f2231/onnx/model_quantized.onnx';

self.fetch = async (input, options) => {
  if (String(input) !== pinnedModel) return upstreamFetch(input, options);

  const abort = new AbortController();
  try {
    const manifest = await upstreamFetch('/model-parts/manifest.json');
    if (!manifest.ok) throw Error('Model manifest unavailable.');
    const parts = await manifest.json();
    const total = parts.reduce((sum, part) => sum + part.bytes, 0);
    let loaded = 0;
    let lastPercent = -1;
    postMessage({status:'Downloading voice model… 0%'});

    const chunks = await Promise.all(parts.map(async part => {
      const response = await upstreamFetch('/model-parts/' + part.file, {signal:abort.signal});
      if (!response.ok) throw Error('Model part unavailable.');
      const buffer = new Uint8Array(part.bytes);
      const reader = response.body.getReader();
      let offset = 0;
      for (;;) {
        const {done, value} = await reader.read();
        if (done) break;
        buffer.set(value, offset);
        offset += value.length;
        loaded += value.length;
        const percent = Math.floor(loaded * 100 / total);
        if (percent !== lastPercent) {
          lastPercent = percent;
          postMessage({status:'Downloading voice model… ' + percent + '%'});
        }
      }
      if (offset !== part.bytes) throw Error('Incomplete model part.');
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', buffer));
      const hash = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
      if (hash !== part.sha256) throw Error('Model part checksum mismatch.');
      return buffer;
    }));
    return new Response(new Blob(chunks), {
      headers:{'Content-Type':'application/octet-stream','Content-Length':String(total)}
    });
  } catch {
    abort.abort();
    postMessage({status:'Trying the alternate model download…'});
    return upstreamFetch(input, options);
  }
};
