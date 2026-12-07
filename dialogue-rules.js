// Existing browser attribution rules extracted unchanged. No LLM or uploaded text.
(() => {
function detectDialogue(text) {
  const passages = [];
  const name = '(?:[Hh]e|[Ss]he|[Tt]he [A-Za-z]+(?: (?![a-z]+ly\\b)[A-Za-z]+)?|(?:(?:Mr|Mrs|Ms|Dr)\\. )?[A-Z][a-z]+(?: [A-Z][a-z]+)?)';
  const verb = '(?:said|asked|replied|whispered|shouted|answered|murmured|cried|remarked|inquired|retorted|returned)';
  const adverb = '(?: (?:softly|quietly|gently|quickly|firmly))?';
  const before = new RegExp('(?:^|[,.!?\n”"’\'])\\s*(' + name + ') ' + verb + adverb + '[,:]\\s*$');
  const after = new RegExp('^[ \\t]*(' + name + ') ' + verb + '(?=[\\s.,!?;:]|$)');
  const inverted = new RegExp('^[ \\t]*' + verb + ' (' + name + ')(?=[\\s.,!?;:]|$)');
  const dash = `^[ \\t]*—[ \\t]+(?<dash>[^\\r\\n]+?[,.!?])(?=[ \\t]+(?:${name} ${verb}|${verb} ${name})(?=[\\s.,!?;:]|$))`;
  const quotes = [...text.matchAll(new RegExp(
    String.raw`“(?<curlyDouble>[^”]+)”|"(?<double>[^"]+)"|‘(?<curlySingle>(?:[^‘\r\n]|‘(?=em\b|tis\b|twas\b))+?)’(?![\p{L}\p{N}])|(?<![\p{L}\p{N}])'(?<single>[^\r\n]+?)'(?![\p{L}\p{N}])`
    + '|' + dash, 'gmu'))].map(match => ({
    start: match.index,
    end: match.index + match[0].length,
    text: Object.values(match.groups).find(value => value !== undefined),
  }));
  let start = 0;
  function narrate(value) {
    if (value.trim()) passages.push({text: value.trim(), role: 'Narrator', dialogue: false, voiceType: 'Narrator'});
  }
  for (const [index, quote] of quotes.entries()) {
    const prefix = text.slice(start, quote.start);
    narrate(prefix);
    start = quote.end;
    const suffix = text.slice(start, quotes[index + 1]?.start);
    const leading = prefix.match(before)?.[1];
    // A comma-delimited attribution can join two halves of one sentence.
    const next = quotes[index + 1];
    const interrupted = /,\s*$/.test(quote.text)
      && /,\s*$/.test(suffix) && /^[a-z]/.test(next?.text ?? '');
    const gap = suffix.replace(/\b(?:Mr|Mrs|Ms|Dr)\./g, '');
    const leadsNextQuote = next && !interrupted && !/[.!?]/.test(gap) && before.test(suffix);
    const trailing = leadsNextQuote ? undefined : suffix.match(after)?.[1] ?? suffix.match(inverted)?.[1];
    const speaker = leading && trailing && leading.toLowerCase() !== trailing.toLowerCase()
      ? '' : leading || trailing || '';
    const role = /^(he|she|they|i|we|you|it)$/i.test(speaker)
      ? '' : speaker.replace(/^the /i, 'The ');
    let voiceType = 'Narrator';
    // A title, a family word or a gendered noun states gender on its own; a bare name does not,
    // so a speaker we cannot read stays with the narrator instead of being guessed from the name.
    const words = ' ' + speaker.toLowerCase().replace(/[.,'\u2019]/g, ' ') + ' ';
    if (/(?:^|\s)(?:he|mr|sir|master|mister|monsieur|lord|king|prince|duke|count|father|brother|husband|son|uncle|nephew|boy|lad|fellow|man|gentleman|widower)(?=\s)/.test(words)) {
      voiceType = 'Male dialogue';
    } else if (/(?:^|\s)(?:she|mrs|miss|ms|madam|madame|mme|lady|queen|princess|duchess|countess|mother|sister|wife|daughter|aunt|niece|girl|lass|woman|mistress|widow)(?=\s)/.test(words)) {
      voiceType = 'Female dialogue';
    }
    passages.push({text: quote.text, role, dialogue: true, voiceType});
  }
  narrate(text.slice(start));
  return passages;
}
function voices(engine,narrator='af_heart'){
 return engine==='enhanced'?{'Narrator':narrator,'Male dialogue':narrator==='am_michael'?'am_fenrir':'am_michael','Female dialogue':narrator==='bf_emma'?'af_bella':'bf_emma'}:{'Narrator':narrator,'Male dialogue':narrator==='am_puck'?'bm_fable':'am_puck','Female dialogue':narrator==='bf_isabella'?'af_heart':'bf_isabella'};
}
function cast(text,{engine='fast',narrator='af_heart'}={}){
 const map=voices(engine,narrator),parts=detectDialogue(text),dialogue=parts.filter(p=>p.dialogue),switched=dialogue.filter(p=>p.voiceType!=='Narrator');
 return {passages:parts.map(p=>({text:p.text,voice:map[p.voiceType]||narrator})),stats:{dialogue:dialogue.length,switched:switched.length,narrated:dialogue.length-switched.length}};
}
globalThis.AudiobookDialogue={detect:detectDialogue,voices,cast,example:"The station clock struck six. \u201cThe train is here,\u201d the man said. Anna checked her ticket. \u201cWe still have time,\u201d the woman replied. Together they walked towards the platform."};
})();
