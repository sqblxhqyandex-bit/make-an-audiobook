// PDF bytes stay on the device. Load the parser only when a PDF is selected.
// Thrown errors carry a fixed workerDetail token so analytics can tell why an
// import failed without ever recording exception text, URLs or file names.
window.readAudiobookPdf = async (file, onProgress) => {
  let parser;
  try {
    parser = await import('/vendor/pdfjs/pdf.min.mjs');
  } catch (_) {
    const error = new Error('PDF support could not load. Check your connection and try again.');
    error.workerDetail = 'pdf_parser_load';
    throw error;
  }
  const {getDocument, GlobalWorkerOptions} = parser;
  GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.mjs';
  const loading = getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    isEvalSupported: false,
    useSystemFonts: true,
  });
  let doc;
  try {
    doc = await loading.promise;
    if (doc.numPages > 200) {
      const error = new Error('This trial supports PDFs up to 200 pages. Choose a shorter extract.');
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
      const error = new Error('No selectable text found. Scanned PDFs need OCR first; OCR is not included.');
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
    throw error;
  } finally {
    await loading.destroy();
  }
};
