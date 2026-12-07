(() => {
  const speed = document.querySelector('#comparison-speed');
  const players = [...document.querySelectorAll('.voice-card audio')];
  speed.onchange = () => {
    for (const player of players) player.defaultPlaybackRate = player.playbackRate = Number(speed.value);
  };
  for (const player of players) player.addEventListener('play', () => {
    for (const other of players) if (other !== player) other.pause();
  });
})();
