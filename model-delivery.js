// Loaded only in the model-delivery candidate build.
const upstreamFetch = self.fetch.bind(self);
const hfBase = 'https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/1939ad2a8e416c0acfeecc08a694d14ef25f2231/';
const pinnedModel = hfBase + 'onnx/model_quantized.onnx';
// The tokenizer/config JSON used to come from huggingface.co, which is blocked
// on many networks; they are tiny, so serve the pinned copies from this origin.
const localConfig = {
  'config.json':'/kokoro-model/config.json',
  'tokenizer.json':'/kokoro-model/tokenizer.json',
  'tokenizer_config.json':'/kokoro-model/tokenizer_config.json'
};

// Mobile networks drop long downloads. Each model part is downloaded with
// Range-resume and retries instead of failing the whole 89 MB transfer (which
// used to fall back to huggingface.co and surface as a bare "Failed to fetch").
const MAX_ATTEMPTS = 6;
const IDLE_MS = 45000;
const CONCURRENCY = 3;

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

self.fetch = async (input, options) => {
  const url = String(input);
  if (url.startsWith(hfBase) && Object.hasOwn(localConfig, url.slice(hfBase.length))) {
    return upstreamFetch(localConfig[url.slice(hfBase.length)], options);
  }
  if (url !== pinnedModel) return upstreamFetch(input, options);

  try {
    const manifest = await upstreamFetch('/model-parts/manifest.json');
    if (!manifest.ok) throw Error('Model manifest unavailable.');
    const parts = await manifest.json();
    const total = parts.reduce((sum, part) => sum + part.bytes, 0);
    const chunks = new Array(parts.length);
    let loaded = 0;
    let lastPercent = -1;
    const report = () => {
      const percent = Math.floor(loaded * 100 / total);
      if (percent !== lastPercent) {
        lastPercent = percent;
        postMessage({status:'Downloading voice model… ' + percent + '%'});
      }
    };
    postMessage({status:'Downloading voice model… 0%'});

    const loadPart = async part => {
      const buffer = new Uint8Array(part.bytes);
      let offset = 0;
      let lastError = null;
      for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
        const controller = new AbortController();
        let idle = setTimeout(() => controller.abort(), IDLE_MS);
        const arm = () => {
          clearTimeout(idle);
          idle = setTimeout(() => controller.abort(), IDLE_MS);
        };
        const rewind = () => {
          loaded -= offset;
          offset = 0;
          buffer.fill(0);
          report();
        };
        try {
          const headers = offset > 0 ? {Range:'bytes=' + offset + '-'} : undefined;
          const response = await upstreamFetch('/model-parts/' + part.file, {signal:controller.signal, headers});
          if (offset > 0 && response.status !== 206) rewind();
          if (!response.ok) throw Error('Model part unavailable (' + response.status + ').');
          if (response.body) {
            const reader = response.body.getReader();
            for (;;) {
              const {done, value} = await reader.read();
              if (done) break;
              arm();
              if (!value || !value.length) continue;
              if (offset + value.length > part.bytes) throw Error('Model part is larger than expected.');
              buffer.set(value, offset);
              offset += value.length;
              loaded += value.length;
              report();
            }
          } else {
            const bytes = new Uint8Array(await response.arrayBuffer());
            if (offset + bytes.length > part.bytes) throw Error('Model part is larger than expected.');
            buffer.set(bytes, offset);
            offset += bytes.length;
            loaded += bytes.length;
            report();
          }
          if (offset !== part.bytes) throw Error('Model part was cut short.');
          const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', buffer));
          const hash = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
          if (hash === part.sha256) return buffer;
          rewind();
          throw Error('Model part checksum mismatch.');
        } catch (error) {
          lastError = error;
        } finally {
          clearTimeout(idle);
        }
        if (attempt < MAX_ATTEMPTS) await sleep(Math.min(800 * 2 ** (attempt - 1), 6000));
      }
      throw lastError || Error('Model part unavailable.');
    };

    let next = 0;
    await Promise.all(Array.from({length:Math.min(CONCURRENCY, parts.length)}, async () => {
      for (;;) {
        const index = next++;
        if (index >= parts.length) return;
        chunks[index] = await loadPart(parts[index]);
      }
    }));
    return new Response(new Blob(chunks), {
      headers:{'Content-Type':'application/octet-stream','Content-Length':String(total)}
    });
  } catch {
    postMessage({status:'Trying the alternate model download…'});
    try {
      return await upstreamFetch(input, options);
    } catch {
      throw Error('Voice model download was interrupted. Check your connection and tap Generate again.');
    }
  }
};
