// PDF bytes stay on the device. Load the parser only when a PDF is selected.
window.readAudiobookPdf = async (file, onProgress) => {
  const {getDocument, GlobalWorkerOptions} = await import('/vendor/pdfjs/pdf.min.mjs');
  GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.mjs';
  const loading = getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    isEvalSupported: false,
    useSystemFonts: true,
  });
  let doc;
  try {
    doc = await loading.promise;
    if (doc.numPages > 200) throw new Error('This trial supports PDFs up to 200 pages. Choose a shorter extract.');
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
    if (!pages.length) throw new Error('No selectable text found. Scanned PDFs need OCR first; OCR is not included.');
    return {pages, skipped};
  } catch (error) {
    if (error.name === 'PasswordException') throw new Error('Password-protected PDF. Choose an unlocked copy you have permission to use.');
    if (error.name === 'InvalidPDFException') throw new Error('Could not read this PDF. Check the file or try a readable EPUB or TXT.');
    throw error;
  } finally {
    await loading.destroy();
  }
};
