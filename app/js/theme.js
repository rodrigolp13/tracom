// Runs before the page is drawn, so the wrong colours never flash. Light unless the person chooses otherwise.
(() => {
  const system = matchMedia('(prefers-color-scheme: dark)');
  let choice = 'light';
  try { const saved = localStorage.getItem('theme'); if (['light', 'dark', 'auto'].includes(saved)) choice = saved; } catch { /* storage blocked */ }
  const apply = () => { document.documentElement.dataset.theme = choice === 'auto' ? (system.matches ? 'dark' : 'light') : choice; };
  system.addEventListener('change', apply);
  window.appTheme = {
    get: () => choice,
    set: v => { choice = v; try { localStorage.setItem('theme', v); } catch { /* storage blocked */ } apply(); },
  };
  apply();
})();
