const form = document.querySelector('#cast-demo');
const script = document.querySelector('#cast-script');
const status = document.querySelector('#cast-status');
const cancel = document.querySelector('#cast-cancel');
const player = document.querySelector('#cast-player');
const download = document.querySelector('#cast-download');
const generate = form.querySelector('button[type="submit"]');
let worker;

function clearAudio() {
  window.AudiobookGeneration?.invalidate();
  if (player.hasAttribute('src')) URL.revokeObjectURL(player.src);
  if (download.hasAttribute('href')) URL.revokeObjectURL(download.href);
  player.pause();
  player.removeAttribute('src');
  download.removeAttribute('href');
  player.hidden = download.hidden = true;
}

function finish(message) {
  worker?.terminate();
  worker = undefined;
  generate.disabled = false;
  cancel.hidden = true;
  status.textContent = message;
  AudiobookGeneration.end(message === 'Scene ready.' ? 'complete' : message.includes('canceled') ? 'canceled' : 'failed',message);
}

form.addEventListener('input', event => {
  if (worker) finish('Script or casting changed. Generate the scene again.');
  clearAudio();
  if (event.target === script) invalidateReview();
});

cancel.onclick = () => finish('Generation canceled.');

form.onsubmit = event => {
  event.preventDefault();
  if (worker) return;
  clearAudio();
  const text = script.value.trim();
  if (!validPassage(text)) return;
  if (multiVoice.checked && analyzedText !== script.value) analyze();
  const cast = multiVoice.checked
    ? passages.map(passage => ({text: passage.text, voice: voices[passage.voiceType]}))
    : [{text, voice: voices.Narrator}];
  try {
    worker = new Worker('/narration-worker.js?v=15faf2eff509');
    const current = worker;
    generate.disabled = true;
    cancel.hidden = false;
    status.textContent = 'Preparing voice model…';
    AudiobookGeneration.start({engine:'fast',cancel: () => cancel.click(), download: () => download.click()});
    current.onerror = () => finish('Could not generate audio. Try again.');
    current.onmessage = async ({data}) => {
      if (worker !== current) return;
      AudiobookGeneration.message(data);
      if (data.error) return finish(data.error);
      if (data.status) status.textContent = data.status;
      if (!data.zip) return;
      try {
        const zip = await JSZip.loadAsync(await data.zip.arrayBuffer());
        const audio = await zip.file('001.mp3').async('blob');
        if (worker !== current) return;
        player.src = URL.createObjectURL(new Blob([audio], {type: 'audio/mpeg'}));
        download.href = URL.createObjectURL(data.zip);
        player.hidden = download.hidden = false;
        finish('Scene ready.');
      } catch {
        if (worker === current) finish('Could not open the generated audio. Try again.');
      }
    };
    current.postMessage({engine:'fast',chapters: [{title: 'Multi-voice scene', passages: cast}]});
  } catch {
    finish('Could not start the audio generator. Try again.');
  }
};

const file = document.querySelector('#cast-file');
const chapters = document.querySelector('#cast-chapter');
const chapterField = document.querySelector('#cast-chapter-field');
const review = document.querySelector('#cast-review');
const passageList = document.querySelector('#cast-passages');
const multiVoice = document.querySelector('#cast-multi-voice');
const analyzeButton = document.querySelector('#cast-analyze');
const voices=window.AudiobookDialogue.voices('fast','af_heart');
let imported = [];
let passages = [];
let analyzedText;

function invalidateReview() {
  analyzedText = undefined;
  review.open = false;
  review.hidden = true;
}

const detectDialogue=window.AudiobookDialogue.detect;

function renderReview() {
  passageList.replaceChildren();
  for (const [index, passage] of passages.entries()) {
    const row = document.createElement('div');
    const text = document.createElement('p');
    text.textContent = passage.dialogue ? '“' + passage.text + '”' : passage.text;
    row.append(text);
    if (passage.dialogue) {
      const select = document.createElement('select');
      select.setAttribute('aria-label', 'Voice for passage ' + (index + 1));
      for (const voiceType of Object.keys(voices)) select.add(new Option(voiceType, voiceType));
      select.value = passage.voiceType;
      select.onchange = () => { passage.voiceType = select.value; };
      row.append(select);
    }
    passageList.append(row);
  }
}

function validPassage(text) {
  if (!text || text.length > 2500) {
    status.textContent = 'Enter a passage of 1 to 2,500 characters. You can shorten an imported chapter here.';
    return false;
  }
  return true;
}

function analyze() {
  if (worker) finish('Generation canceled.');
  clearAudio();
  invalidateReview();
  const text = script.value.trim();
  if (!validPassage(text)) return;
  analyzedText = script.value;
  passages = detectDialogue(text);
  renderReview();
  review.hidden = false;
  const dialogue = passages.filter(passage => passage.dialogue);
  const switched = dialogue.filter(passage => passage.voiceType !== 'Narrator').length;
  status.textContent = dialogue.length
    ? switched + ' dialogue lines will switch voices. ' + (dialogue.length - switched) + ' will use the narrator.'
    : 'No quoted dialogue found. The passage will use the narrator voice.';
}

analyzeButton.onclick = analyze;
multiVoice.onchange = () => {
  analyzeButton.hidden = !multiVoice.checked;
  review.hidden = !multiVoice.checked || analyzedText !== script.value;
  status.textContent = '';
};

chapters.onchange = () => {
  const chapter = imported[Number(chapters.value)];
  if (!chapter) return;
  if (worker) finish('Generation canceled.');
  script.value = chapter.text;
  clearAudio();
  invalidateReview();
  status.textContent = 'Chapter loaded.';
};

file.onchange = async () => {
  const selected = file.files[0];
  if (!selected) return;
  if (worker) finish('Generation canceled.');
  clearAudio();
  invalidateReview();
  file.value = '';
  file.disabled = true;
  chapterField.hidden = true;
  try {
    if (selected.size > 50 * 1024 * 1024) throw new Error('Choose an EPUB smaller than 50 MB for this trial.');
    imported = await readBook(selected);
    chapters.replaceChildren(...imported.map(({title}, index) => new Option(title, index)));
    chapterField.hidden = false;
    chapters.onchange();
  } catch (error) {
    status.textContent = error.message;
  } finally {
    file.disabled = false;
  }
};
