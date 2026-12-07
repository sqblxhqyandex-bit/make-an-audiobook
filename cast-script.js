/* Cast script model and .cast codec. Local only: no upload, no network, no storage. */
(() => {
  const ROLES = [
    {id: 'Narrator', tag: 'N', label: 'Narrator', aliases: ['n', 'narrator', 'narration', 'nar']},
    {id: 'Male dialogue', tag: 'M', label: 'Male dialogue', aliases: ['m', 'male', 'male dialogue', 'man', 'boy']},
    {id: 'Female dialogue', tag: 'F', label: 'Female dialogue', aliases: ['f', 'female', 'female dialogue', 'woman', 'girl']},
  ];
  const ROLE_BY_ID = new Map(ROLES.map(role => [role.id, role]));
  const ROLE_BY_ALIAS = new Map();
  for (const role of ROLES) for (const alias of role.aliases) ROLE_BY_ALIAS.set(alias, role.id);

  const roleOf = value => ROLE_BY_ALIAS.get(String(value || '').trim().toLowerCase()) || null;
  const tagOf = id => (ROLE_BY_ID.get(id) || ROLES[0]).tag;
  const oneLine = value => String(value ?? '').replace(/\s+/g, ' ').trim();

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
      voiceType: ROLE_BY_ID.has(part.voiceType) ? part.voiceType : 'Narrator',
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
      const row = counts.get(segment.speaker) || {name: segment.speaker, total: 0, male: 0, female: 0, narrator: 0, manual: 0};
      row.total++;
      if (segment.voiceType === 'Male dialogue') row.male++;
      else if (segment.voiceType === 'Female dialogue') row.female++;
      else row.narrator++;
      if (segment.manual) row.manual++;
      counts.set(segment.speaker, row);
    }
    return [...counts.values()].sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
  }

  function serialize({book, casts, voiceMap}) {
    const out = ['#cast v1'];
    out.push('#title: ' + oneLine(book.title || 'Untitled'));
    if (book.author) out.push('#author: ' + oneLine(book.author));
    if (voiceMap) out.push('#voices: narrator=' + voiceMap.Narrator + ' male=' + voiceMap['Male dialogue'] + ' female=' + voiceMap['Female dialogue']);
    out.push('# One line is one spoken passage. [N] narrator, [M] male dialogue, [F] female dialogue.');
    out.push('# Change a tag to change its voice. Change the text to fix a typo. Keep the line order.');
    for (const [index, chapter] of (book.chapters || []).entries()) {
      out.push('');
      out.push('#chapter: ' + oneLine(chapter.title || 'Section ' + (index + 1)));
      for (const segment of casts.get(index)?.segments || []) {
        out.push('[' + tagOf(segment.voiceType) + '] ' + oneLine(segment.text));
      }
    }
    return out.join('\n') + '\n';
  }

  function parse(text) {
    const warnings = [];
    const meta = {};
    const chapters = [];
    let current;
    let unmarked = 0;
    let unknown = 0;
    for (const raw of String(text || '').split(/\r?\n/)) {
      const line = raw.trim();
      if (!line) continue;
      if (line.startsWith('#')) {
        const header = /^#\s*([A-Za-z-]+)\s*:\s*(.*)$/.exec(line);
        if (!header) continue;
        const key = header[1].toLowerCase();
        const value = header[2].trim();
        if (key === 'chapter') {
          current = {title: value || 'Section ' + (chapters.length + 1), segments: []};
          chapters.push(current);
        } else if (['title', 'author', 'voices'].includes(key)) {
          meta[key] = value;
        }
        continue;
      }
      const tagged = /^\[([^\]]{1,24})\]\s*(.*)$/.exec(line);
      let voiceType = 'Narrator';
      let body = line;
      if (tagged) {
        const mapped = roleOf(tagged[1]);
        if (mapped) voiceType = mapped;
        else unknown++;
        body = tagged[2];
      } else {
        unmarked++;
      }
      body = oneLine(body);
      if (!body) continue;
      if (!current) {
        current = {title: 'Section 1', segments: []};
        chapters.push(current);
      }
      current.segments.push({text: body, voiceType, speaker: '', dialogue: voiceType !== 'Narrator', cue: voiceType === 'Narrator' ? 'narrative' : 'clear', manual: true});
    }
    const kept = chapters.filter(chapter => chapter.segments.length);
    if (unmarked) warnings.push(unmarked + ' line(s) had no tag and were read as the narrator.');
    if (unknown) warnings.push(unknown + ' unknown tag(s) were read as the narrator.');
    if (!kept.length) warnings.push('No readable passages were found.');
    return {meta, chapters: kept, warnings};
  }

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

  globalThis.AudiobookCast = {ROLES, roleOf, tagOf, detect, stats, speakers, asPassages, serialize, parse, voiceSettings, oneLine};
})();
