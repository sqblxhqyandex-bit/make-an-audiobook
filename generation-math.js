(() => {
  function duration(seconds) {
    if (seconds < 60) return Math.max(5, Math.ceil(seconds / 5) * 5) + ' sec';
    if (seconds < 3600) return Math.ceil(seconds / 60) + ' min';
    return (seconds / 3600).toFixed(1) + ' hr';
  }
  function estimate(state, now) {
    if (!state || state.phase !== 'generating' || state.completedChars >= state.totalChars) return 'Estimating remaining time…';
    if (!state.synthesisStarted || state.newChars < 80 || state.segments < 2 || now - state.synthesisStarted < 3000) return 'Estimating after a few audio segments…';
    if (now - state.updatedAt > 30000) return 'Still processing this section. Updating the estimate when the next segment finishes…';
    const seconds = (state.totalChars - state.completedChars) / state.newChars * (now - state.synthesisStarted) / 1000;
    const low = duration(seconds * 0.7), high = duration(seconds * 1.5);
    return 'Estimated remaining: about ' + low + (low === high ? '' : '–' + high) + '. Based on this run; it can change.';
  }
  globalThis.AudiobookGenerationMath = {duration, estimate};
})();
