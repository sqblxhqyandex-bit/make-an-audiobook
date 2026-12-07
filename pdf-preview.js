(() => {
  const section = document.querySelector('#pdf-preview');
  const selector = document.querySelector('#pdf-preview-page');
  const text = document.querySelector('#pdf-preview-text');
  const jump = document.querySelector('#pdf-preview-jump');
  let pages = [];
  window.clearPdfPreview = () => {
    pages = [];
    selector.replaceChildren();
    text.textContent = '';
    section.hidden = true;
    jump.hidden = true;
  };
  window.showPdfPreview = result => {
    pages = result.pages;
    selector.replaceChildren(...pages.map((page, index) => new Option(page.title, index)));
    selector.onchange();
    section.hidden = false;
    jump.hidden = false;
  };
  selector.onchange = () => { text.textContent = pages[Number(selector.value)]?.text || ''; };
})();
