(() => {
  const signIn = document.querySelector('[data-google-signin]');
  const signOut = document.querySelector('[data-google-signout]');
  const googleAccount = document.querySelector('[data-google-account]');
  const googleAvatar = document.querySelector('[data-google-avatar]');
  const googleAvatarFallback = document.querySelector('[data-google-avatar-fallback]');
  const googleName = document.querySelector('[data-google-name]');
  const googleEmail = document.querySelector('[data-google-email]');
  const authStatus = document.querySelector('[data-signin-status]');

  if (new URLSearchParams(location.search).get('signin') === 'failed') {
    authStatus.textContent = 'Google sign-in did not complete. You can try again.';
  }

  fetch('/api/auth/me', {cache: 'no-store'})
    .then(response => response.ok ? response.json() : null)
    .then(account => {
      if (account?.enabled !== true) return;
      signIn.hidden = account.signedIn === true;
      signOut.hidden = account.signedIn !== true;
      googleAccount.hidden = account.signedIn !== true;
      if (account.signedIn === true) {
        const profile = account.account || {};
        googleName.textContent = profile.name || 'Google account';
        googleEmail.textContent = profile.email || '';
        googleEmail.hidden = !profile.email;
        if (profile.picture) {
          googleAvatar.src = profile.picture;
          googleAvatar.hidden = false;
          googleAvatarFallback.hidden = true;
        } else {
          googleAvatar.hidden = true;
          googleAvatarFallback.hidden = false;
          googleAvatarFallback.textContent = (profile.name || 'G').trim().charAt(0).toUpperCase() || 'G';
        }
        authStatus.textContent = 'Signed in with Google.';
      }
    })
    .catch(() => {});
})();
