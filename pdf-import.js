// PDF bytes stay on the device. Load the parser only when a PDF is selected.
// Thrown errors carry a fixed workerDetail token so analytics can tell why an
// import failed without ever recording exception text, URLs or file names.
window.readAudiobookPdf = async (file, onProgress) => {
  const MAX_PAGES = 200;
  let parser;
  try {
    parser = await import('/vendor/pdfjs/pdf.min.mjs');
  } catch (_) {
    const error = new Error('PDF support could not load. Check your connection and try again.');
    error.workerDetail = 'pdf_parser_load';
    throw error;
  }
  let bytes;
  try {
    bytes = new Uint8Array(await file.arrayBuffer());
  } catch (_) {
    const error = new Error('This file could not be read from your device. Choose it again, or copy it to this device first.');
    error.workerDetail = 'pdf_file_read';
    throw error;
  }
  const {getDocument, GlobalWorkerOptions} = parser;
  GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.mjs';
  const loading = getDocument({
    data: bytes,
    isEvalSupported: false,
    useSystemFonts: true,
  });
  let doc;
  try {
    doc = await loading.promise;
    if (doc.numPages > MAX_PAGES) {
      const error = new Error('This PDF has ' + doc.numPages + ' pages. The free converter reads up to ' + MAX_PAGES + ' pages per file: split it into parts of ' + MAX_PAGES + ' pages or fewer, then import each part.');
      error.workerDetail = 'pdf_too_many_pages';
      throw error;
    }
    const pages = [];
    let skipped = 0;
    for (let number = 1; number <= doc.numPages; number++) {
      onProgress?.('Reading PDF page ' + number + ' of ' + doc.numPages + '…');
      const page = await doc.getPage(number);
      const content = await page.getTextContent();
      const text = content.items.filter(item => typeof item.str === 'string')
        .map(item => item.str + (item.hasEOL ? '\n' : ' ')).join('').trim();
      if (text) pages.push({title: 'Page ' + number, text});
      else skipped++;
      page.cleanup();
    }
    if (!pages.length) {
      const error = new Error('No selectable text found. This PDF is probably scanned images: run OCR first (OCR is not included), or use an EPUB or TXT version.');
      error.workerDetail = 'pdf_no_text';
      throw error;
    }
    return {pages, skipped};
  } catch (error) {
    if (error.name === 'PasswordException') {
      const e = new Error('Password-protected PDF. Choose an unlocked copy you have permission to use.');
      e.workerDetail = 'pdf_password';
      throw e;
    }
    if (error.name === 'InvalidPDFException') {
      const e = new Error('Could not read this PDF. Check the file or try a readable EPUB or TXT.');
      e.workerDetail = 'pdf_invalid';
      throw e;
    }
    // Errors tagged above (page limit, scanned pages, file read) keep their own
    // message and code; anything else from pdf.js gets a stable token so the
    // import_failed event says which kind of unreadable PDF it was.
    if (error && typeof error.workerDetail === 'string') throw error;
    const name = String(error && error.name || '');
    const text = String(error && error.message || '').toLowerCase();
    const detail = name === 'RangeError' || /out of memory|allocation failed|array buffer allocation/.test(text) ? 'pdf_out_of_memory'
      : name === 'MissingPDFException' ? 'pdf_missing'
      : /setting up fake worker|failed to fetch|networkerror|load failed/.test(text) ? 'pdf_parser_load'
      : 'pdf_read_failed';
    const e = new Error(detail === 'pdf_out_of_memory'
      ? 'This PDF is too large for this device to read. Close other tabs, or split it into smaller PDFs.'
      : detail === 'pdf_parser_load'
        ? 'PDF support could not load. Check your connection and try again.'
        : 'This PDF could not be read. Check that it opens in your PDF reader, or export it as EPUB or TXT.');
    e.workerDetail = detail;
    throw e;
  } finally {
    await loading.destroy();
  }
};
