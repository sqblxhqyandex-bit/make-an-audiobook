import {createEspeak} from './spellophone/dist/browser.js';
let engine;
export async function phonemize(text, language = 'en-us') {
  if (!['en-us', 'en', 'en-gb'].includes(language)) throw new Error('Unsupported English accent.');
  const espeak = await (engine ??= createEspeak({dataUrl: new URL('./spellophone/espeak-ng-data/', import.meta.url)}));
  espeak.setVoice(language === 'en-gb' ? 'en' : language);
  return espeak.phonemes(text).split(String.fromCharCode(10)).filter(Boolean);
}
