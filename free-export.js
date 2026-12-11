const get = id => document.getElementById(id);
const source = get('source');
const fileInput = get('file');
const chooseFile = get('choose-file');
const fileName = get('file-name');
chooseFile.onclick = () => fileInput.click();
const reviewButton = get('review');
const list = get('chapters');
const status = get('status');
const exportStatus = get('export-status');
const button = get('generate');
const cancelButton = get('cancel');
const link = get('export-link');
const compact = Boolean(get('play-voice'));
let chapters = [];

function updateGenerate() {
  if (compact) button.disabled = fileInput.disabled || !chapters.some(chapter => chapter.checkbox.checked);
}
let worker;
let downloadUrl;

function clearDownload() {
  window.AudiobookGeneration?.invalidate();
  if (downloadUrl) URL.revokeObjectURL(downloadUrl);
  downloadUrl = undefined;
  link.removeAttribute('href');
  link.hidden = true;
  exportStatus.textContent = '';
  button.textContent = 'Generate MP3 ZIP';
  if (compact) button.hidden = false;
}

function show(items) {
  clearDownload();
  chapters = items;
  list.replaceChildren();
  for (const chapter of chapters) {
    const item = document.createElement('li');
    const label = document.createElement('label');
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.checked = true;
    checkbox.onchange = () => {
      clearDownload();
      updateGenerate();
    };
    chapter.checkbox = checkbox;
    label.append(checkbox, ' ' + chapter.title + ' · ' + chapter.text.length + ' characters');
    item.append(label);
    list.append(item);
  }
  if (compact) list.hidden = !items.length;
  status.textContent = compact
    ? (items.length ? items.length + (items.length === 1 ? ' chapter' : ' chapters') : '')
    : items.length + ' sections ready to review.';
  updateGenerate();
}

function review() {
  const items = [];
  let title = 'Opening';
  let lines = [];
  function append() {
    const text = lines.join('\n').trim();
    if (text) items.push({ title, text });
  }
  for (const line of source.value.split(/\r?\n/)) {
    if (/^chapter\s+(?:\d+|[ivxlcdm]+)(?:\s*[:.—-]\s*.+)?\s*$/i.test(line.trim())) {
      append();
      title = line.trim();
      lines = [];
    } else lines.push(line);
  }
  append();
  show(items);
}

function xml(text) {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.querySelector('parsererror')) throw new Error('Invalid EPUB XML.');
  return doc;
}
async function readBook(file) {
  if (!window.JSZip) throw new Error('ZIP library unavailable.');
  const zip = await JSZip.loadAsync(file);
  if (zip.file('META-INF/encryption.xml')) throw new Error('This preview only supports unencrypted EPUBs.');
  const read = async path => {
    const entry = zip.file(path);
    if (!entry) throw new Error('Missing EPUB resource: ' + path);
    return entry.async('string');
  };
  const path = xml(await read('META-INF/container.xml')).querySelector('rootfile')?.getAttribute('full-path');
  if (!path) throw new Error('Missing EPUB package.');
  const pkg = xml(await read(path));
  const manifest = new Map([...pkg.querySelectorAll('manifest > item')].map(item => [item.id, item.getAttribute('href')]));
  const items = [];
  for (const ref of pkg.querySelectorAll('spine > itemref')) {
    const href = manifest.get(ref.getAttribute('idref'));
    if (!href) throw new Error('Missing spine entry.');
    const url = new URL(href, 'https://epub.invalid/' + path);
    if (url.origin !== 'https://epub.invalid') throw new Error('External EPUB resource.');
    // Parse EPUB XHTML as XML so embedded images and frames cannot fetch URLs.
    const doc = xml(await read(decodeURIComponent(url.pathname.slice(1))));
    const body = doc.querySelector('body');
    if (!body) throw new Error('Missing EPUB chapter body.');
    doc.querySelectorAll('script,style').forEach(node => node.remove());
    // Preserve sentence boundaries even when XHTML tags are adjacent.
    doc.querySelectorAll('p,div,li,blockquote,h1,h2,h3,h4,h5,h6,br').forEach(node => {
      node.after(doc.createTextNode('\n'));
    });
    const text = body.textContent.trim();
    if (text) items.push({title: doc.querySelector('h1,h2')?.textContent.trim() || 'Section ' + (items.length + 1), text});
  }
  if (!items.length) throw new Error('No readable chapters.');
  show(items);
}

reviewButton.onclick = () => {
  review();
  if (compact && chapters.length) {
    const paste = source.closest('details');
    paste.open = false;
    paste.querySelector('summary').focus();
  }
};
source.oninput = () => {
  if (compact) {
    fileInput.value = '';
    fileName.textContent = '';
  }
  review();
};
const trySample = get('try-epub-sample');
const exportVoice = get('export-voice');
const exportSpeed = get('export-speed');
const voicePreview = get('voice-preview');
const playVoice = get('play-voice');
if (playVoice) {
  const previewStatus = get('preview-status');
  function showPlayback(playing) {
    playVoice.textContent = playing ? 'Ⅱ Pause preview' : '▶ Listen to voice';
  }
  voicePreview.addEventListener('playing', () => showPlayback(true));
  voicePreview.addEventListener('pause', () => showPlayback(false));
  voicePreview.addEventListener('ended', () => showPlayback(false));
  playVoice.onclick = async () => {
    previewStatus.textContent = '';
    if (!voicePreview.paused) {
      voicePreview.pause();
      return;
    }
    try {
      await voicePreview.play();
    } catch (error) {
      if (error.name !== 'AbortError') previewStatus.textContent = 'Could not play the preview. Try again.';
    }
  };
}
function syncPreviewSpeed() {
  if (!voicePreview) return;
  const speed = Number(exportSpeed.value);
  voicePreview.defaultPlaybackRate = speed;
  voicePreview.playbackRate = speed;
}
exportVoice.onchange = () => {
  clearDownload();
  if (voicePreview) voicePreview.src = '/samples/voices/' + exportVoice.value + '.mp3';
  if (playVoice) get('preview-status').textContent = '';
  syncPreviewSpeed();
};
exportSpeed.onchange = () => {
  clearDownload();
  syncPreviewSpeed();
};
async function importFile(loadFile) {
  if (fileInput.disabled) return;
  window.clearPdfPreview?.();
  fileName.textContent = 'Reading file…';
  if (compact) {
    source.value = '';
    source.closest('details').open = false;
  }
  show([]);
  button.disabled = true;
  if (trySample) trySample.disabled = true;
  chooseFile.disabled = true;
  fileInput.disabled = true;
  source.disabled = true;
  reviewButton.disabled = true;
  try {
    const file = await loadFile();
    fileName.textContent = file.name;
    if (get('convert')?.dataset.inputType === 'pdf' && !/\.pdf$/i.test(file.name)) throw new Error('Choose a PDF file here, or use the main converter for EPUB and TXT.');
    if (!/\.(epub|txt|pdf)$/i.test(file.name)) throw new Error('Choose an EPUB, PDF or TXT file.');
    if (file.size > 50 * 1024 * 1024) throw new Error('Choose a file smaller than 50 MB for this trial.');
    if (file.name.toLowerCase().endsWith('.pdf')) {
      const result = await window.readAudiobookPdf(file, message => { status.textContent = message; });
      show(result.pages);
      window.showPdfPreview?.(result);
      status.textContent = result.pages.length + ' readable PDF pages' + (result.skipped ? ' · ' + result.skipped + ' empty/image pages skipped' : '');
    } else if (file.name.toLowerCase().endsWith('.epub')) {
      source.value = '';
      await readBook(file);
    } else {
      source.value = await file.text();
      review();
    }
  } catch (error) {
    show([]);
    status.textContent = error.message;
  } finally {
    button.disabled = false;
    fileInput.disabled = false;
    chooseFile.disabled = false;
    if (trySample) trySample.disabled = false;
    source.disabled = false;
    reviewButton.disabled = false;
    updateGenerate();
  }
}
for (const name of ['dragenter', 'dragover', 'dragleave', 'drop']) {
  chooseFile.addEventListener(name, event => {
    event.preventDefault();
    chooseFile.classList.toggle('drag-over', !fileInput.disabled && ['dragenter', 'dragover'].includes(name));
    if (name !== 'drop' || fileInput.disabled) return;
    const files = event.dataTransfer.files;
    if (files.length !== 1) { status.textContent = 'Choose one EPUB, PDF or TXT file at a time.'; return; }
    importFile(() => files[0]);
  });
}
fileInput.onchange = event => {
  const file = event.target.files[0];
  if (file) {
    if (compact) fileInput.value = '';
    return importFile(() => file);
  }
};
if (trySample) trySample.onclick = () => {

  return importFile(async () => {
    const response = await fetch(trySample.dataset.sampleUrl || '/samples/epub-chapters.epub');
    if (!response.ok) throw new Error('Could not load the sample file.');
    return new File([await response.blob()], trySample.dataset.sampleName || 'Sample chapters.epub');
  });
};

button.onclick = async () => {
  const selected = chapters.filter(chapter => chapter.checkbox.checked);
  if (!selected.length) { exportStatus.textContent = 'Select a chapter first.'; return; }
  const controls = [button, source, fileInput, chooseFile, reviewButton, ...chapters.map(chapter => chapter.checkbox)];
  controls.push(exportVoice, exportSpeed);
  if (trySample) controls.push(trySample);
  controls.forEach(control => { control.disabled = true; });
  clearDownload();
  cancelButton.hidden = false;
  if (compact) {
    if (document.activeElement === button || document.activeElement === document.body) {
      cancelButton.focus({preventScroll: true});
    }
    button.hidden = true;
  }
  AudiobookGeneration.start({cancel: () => cancelButton.click(), download: () => link.click()});
  try {
    exportStatus.textContent = 'Loading local voice model…';
    worker ??= new Worker('/free-export-worker.js?v=20261209b&settings=progress-1');
    const zip = await new Promise((resolve, reject) => {
      cancelButton.onclick = () => reject(new DOMException('Canceled', 'AbortError'));
      worker.onmessage = ({data}) => {
        AudiobookGeneration.message(data);
        if (data.status) exportStatus.textContent = data.status;
        if (data.error) reject(new Error(data.error));
        if (data.zip) resolve(data.zip);
      };
      worker.onerror = () => reject(new Error('Local audio worker could not run.'));
      worker.postMessage({
        chapters: selected.map(({title, text}) => ({title, text})),
        voice: exportVoice.value,
        speed: Number(exportSpeed.value)
      });
    });
    downloadUrl = URL.createObjectURL(zip);
    link.href = downloadUrl;
    link.hidden = false;
    exportStatus.textContent = 'MP3 ZIP ready.';
    AudiobookGeneration.end('complete','MP3 ZIP ready. Completed sections are saved on this device when storage is available.');
  } catch (error) {
    worker?.terminate();
    worker = undefined;
    AudiobookGeneration.end(error.name === 'AbortError' ? 'canceled' : 'failed', error.name === 'AbortError' ? 'Conversion canceled. Saved completed sections can be reused.' : 'Generation failed. Saved completed sections can be reused when you retry.');
    button.textContent = 'Retry generation';
    exportStatus.textContent = error.name === 'AbortError'
      ? 'Generation canceled. You can retry with the same chapters.'
      : 'Generation failed: ' + error.message + ' You can retry with the same chapters.';
  } finally {
    const restoreFocus = compact && document.activeElement === cancelButton;
    cancelButton.hidden = true;
    if (compact) button.hidden = !link.hidden;
    cancelButton.onclick = null;
    controls.forEach(control => { control.disabled = false; });
    updateGenerate();
    if (restoreFocus) (link.hidden ? button : link).focus({preventScroll: true});
  }
};
review();
