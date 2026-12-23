/* Cast script model and .cast codec. Local only: no upload, no network, no storage. */
(() => {
  const BUILTIN = [
    {id: 'Narrator', tag: 'N', label: 'Narrator', name: 'Narrator', aliases: ['n', 'narrator', 'narration', 'nar'], builtin: true},
    {id: 'Male dialogue', tag: 'M', label: 'Male dialogue', name: 'Male dialogue', aliases: ['m', 'male', 'male dialogue', 'man', 'boy'], builtin: true},
    {id: 'Female dialogue', tag: 'F', label: 'Female dialogue', name: 'Female dialogue', aliases: ['f', 'female', 'female dialogue', 'woman', 'girl'], builtin: true},
  ];
  const ROLES = BUILTIN;
  const BY_ID = new Map(BUILTIN.map(role => [role.id, role]));
  const BY_TAG = new Map(BUILTIN.map(role => [role.tag, role.id]));
  const BY_ALIAS = new Map();
  for (const role of BUILTIN) for (const alias of role.aliases) BY_ALIAS.set(alias, role.id);

  const isBuiltin = id => BY_ID.has(id);
  const roleOf = value => BY_ALIAS.get(String(value || '').trim().toLowerCase()) || null;
  const tagOf = id => (BY_ID.get(id) || BUILTIN[0]).tag;
  const oneLine = value => String(value ?? '').replace(/\s+/g, ' ').trim();
  const cleanName = value => oneLine(value).replace(/\|/g, '/').slice(0, 40);
  const defaultCharacters = () => BUILTIN.map(role => ({id: role.id, tag: role.tag, name: role.name, builtin: true}));
  const tagFor = (characters, id) => (characters || []).find(character => character.id === id)?.tag || tagOf(id);

  // Next unused custom tag: C1, C2, ...
  function nextTag(characters) {
    const used = new Set((characters || []).map(character => character.tag));
    for (let n = 1; n < 1000; n++) if (!used.has('C' + n)) return 'C' + n;
    return 'C' + Date.now().toString(36).toUpperCase();
  }

  // Deterministic state of one passage. No scores and no guessed confidence.
  function cueOf(part) {
    if (!part.dialogue) return 'narrative';
    if (part.voiceType && part.voiceType !== 'Narrator') return 'clear';
    return part.role ? 'ambiguous' : 'uncertain';
  }

  function detect(text) {
    const parts = globalThis.AudiobookDialogue?.detect?.(text) || [];
    return parts.map(part => ({
      text: part.text,
      voiceType: isBuiltin(part.voiceType) ? part.voiceType : 'Narrator',
      // Narration carries the literal role 'Narrator'; it is not a speaker name.
      speaker: part.dialogue && part.role && part.role !== 'Narrator' ? part.role : '',
      dialogue: !!part.dialogue,
      cue: cueOf(part),
      manual: false,
    }));
  }

  function stats(segments) {
    const result = {total: 0, dialogue: 0, clear: 0, ambiguous: 0, uncertain: 0, edited: 0};
    for (const segment of segments || []) {
      result.total++;
      if (segment.dialogue) result.dialogue++;
      if (segment.cue === 'clear') result.clear++;
      else if (segment.cue === 'ambiguous') result.ambiguous++;
      else if (segment.cue === 'uncertain') result.uncertain++;
      if (segment.manual) result.edited++;
    }
    return result;
  }

  function asPassages(segments, voiceMap, fallback) {
    const result = [];
    for (const segment of segments || []) {
      const voice = voiceMap?.[segment.voiceType] || fallback || voiceMap?.Narrator;
      if (segment.text && voice) result.push({text: segment.text, voice});
    }
    return result;
  }

  function speakers(segments) {
    const counts = new Map();
    for (const segment of segments || []) {
      if (!segment.speaker || !segment.dialogue) continue;
      const row = counts.get(segment.speaker) || {name: segment.speaker, total: 0, male: 0, female: 0, narrator: 0, manual: 0, voices: {}};
      row.total++;
      row.voices[segment.voiceType] = (row.voices[segment.voiceType] || 0) + 1;
      if (segment.voiceType === 'Male dialogue') row.male++;
      else if (segment.voiceType === 'Female dialogue') row.female++;
      else row.narrator++;
      if (segment.manual) row.manual++;
      counts.set(segment.speaker, row);
    }
    return [...counts.values()].sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
  }

  // Version 2: characters are explicit rows and every passage is tagged with a
  // character tag. Version 1 files ([N]/[M]/[F] and #voices:) still load.
  function serialize({book, casts, characters, voices}) {
    const list = (characters && characters.length ? characters : defaultCharacters()).map(character => ({
      id: character.id,
      tag: String(character.tag || tagOf(character.id)).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12) || tagOf(character.id),
      name: cleanName(character.name || character.label || character.id) || character.id,
    }));
    const out = ['#cast v2'];
    out.push('#title: ' + oneLine(book.title || 'Untitled'));
    if (book.author) out.push('#author: ' + oneLine(book.author));
    out.push('# One line is one spoken passage. [TAG] marks the character who reads it.');
    for (const character of list) out.push('#character: ' + character.tag + ' | ' + character.name + ' | ' + (voices?.[character.id] || ''));
    out.push('# Change a tag to give a line another voice. Keep the line order.');
    for (const [index, chapter] of (book.chapters || []).entries()) {
      out.push('');
      out.push('#chapter: ' + oneLine(chapter.title || 'Section ' + (index + 1)));
      for (const segment of casts.get(index)?.segments || []) {
        out.push('[' + tagFor(list, segment.voiceType) + '] ' + oneLine(segment.text));
      }
    }
    return out.join('\n') + '\n';
  }

  function parse(text) {
    const warnings = [];
    const meta = {};
    const chapters = [];
    const declared = [];
    const declaredVoices = {};
    let legacyVoices = '';
    const lines = String(text || '').split(/\r?\n/);

    // Pass 1: headers, character rows, chapter titles and meta.
    for (const raw of lines) {
      const line = raw.trim();
      if (!line.startsWith('#')) continue;
      const header = /^#\s*([A-Za-z-]+)\s*:\s*(.*)$/.exec(line);
      if (!header) continue;
      const key = header[1].toLowerCase();
      const value = header[2].trim();
      if (key === 'chapter') {
        chapters.push({title: value || 'Section ' + (chapters.length + 1), raw: []});
      } else if (key === 'character') {
        const [rawTag, rawName, ...rest] = value.split('|').map(part => part.trim());
        const tag = String(rawTag || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
        if (!tag) continue;
        const builtinId = BY_TAG.get(tag) || null;
        const id = builtinId || tag;
        const voice = String(rest.join('|') || '').trim().split(/\s+/)[0].replace(/[^a-z0-9_]/gi, '');
        if (!declared.some(entry => entry.id === id)) {
          declared.push({
            id,
            tag,
            name: builtinId ? BY_ID.get(builtinId).name : (cleanName(rawName) || tag),
            builtin: !!builtinId,
          });
        }
        if (voice) declaredVoices[id] = voice;
      } else if (key === 'voices') {
        legacyVoices = value;
      } else if (key === 'title' || key === 'author') {
        meta[key] = value;
      }
    }

    // Cast list: the three built-in roles always exist; declared rows add names
    // and voices. Custom rows keep their tag as their id.
    const characters = defaultCharacters();
    for (const entry of declared) {
      if (entry.builtin) continue;
      if (characters.some(character => character.id === entry.id)) continue;
      characters.push({id: entry.id, tag: entry.tag, name: entry.name, builtin: false});
    }
    const voices = {};
    if (legacyVoices) Object.assign(voices, voiceSettings(legacyVoices));
    Object.assign(voices, declaredVoices);

    const tagMap = new Map();
    for (const character of characters) tagMap.set(character.tag.toUpperCase(), character.id);

    // Pass 2: passages. #chapter lines select which header chapter they fill.
    let chapterIndex = -1;
    let current = null;
    let unmarked = 0;
    let unknown = 0;
    for (const raw of lines) {
      const line = raw.trim();
      if (!line) continue;
      if (line.startsWith('#')) {
        if (/^#\s*chapter\s*:/i.test(line)) {
          chapterIndex++;
          current = chapters[chapterIndex] || null;
        }
        continue;
      }
      if (!current) {
        if (chapterIndex < 0) {
          chapters.push({title: 'Section 1', raw: []});
          chapterIndex = 0;
          current = chapters[0];
        } else continue;
      }
      let voiceType = 'Narrator';
      let body = line;
      const tagged = /^\[([^\]]{1,24})\]\s*(.*)$/.exec(line);
      if (tagged) {
        const rawTag = tagged[1].trim();
        const mapped = roleOf(rawTag) || tagMap.get(rawTag.toUpperCase().replace(/\s+/g, ' ')) || null;
        if (mapped) voiceType = mapped;
        else unknown++;
        body = tagged[2];
      } else {
        unmarked++;
      }
      body = oneLine(body);
      if (!body) continue;
      current.raw.push({
        text: body,
        voiceType,
        speaker: '',
        dialogue: voiceType !== 'Narrator',
        cue: voiceType === 'Narrator' ? 'narrative' : 'clear',
        manual: true,
      });
    }

    const kept = chapters
      .map(chapter => ({title: chapter.title, segments: chapter.raw || []}))
      .filter(chapter => chapter.segments.length);
    if (unmarked) warnings.push(unmarked + ' line(s) had no tag and were read as the narrator.');
    if (unknown) warnings.push(unknown + ' unknown tag(s) were read as the narrator.');
    if (!kept.length) warnings.push('No readable passages were found.');
    return {meta, chapters: kept, warnings, characters, voices};
  }

  // Legacy v1 voices header: narrator=af_heart male=am_puck female=bf_isabella.
  function voiceSettings(value) {
    const settings = {};
    for (const pair of String(value || '').split(/\s+/)) {
      const [key, id] = pair.split('=');
      if (!id) continue;
      if (key === 'narrator') settings.Narrator = id;
      else if (key === 'male') settings['Male dialogue'] = id;
      else if (key === 'female') settings['Female dialogue'] = id;
    }
    return settings;
  }

  globalThis.AudiobookCast = {
    ROLES, roleOf, tagOf, tagFor, isBuiltin, defaultCharacters, nextTag, cleanName,
    detect, stats, speakers, asPassages, serialize, parse, voiceSettings, oneLine,
  };
})();
