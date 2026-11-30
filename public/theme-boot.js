(function () {
  var key = 'rl-sim2sim-demo-theme';
  var saved = null;
  try {
    saved = localStorage.getItem(key);
  } catch (e) {
    /* localStorage may be blocked or disabled */
  }
  var theme = saved === 'light' ? 'light' : 'dark';
  if (saved === 'system' && window.matchMedia) {
    theme = window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  }
  document.documentElement.setAttribute('data-theme', theme);
  var schemeMeta = document.querySelector('meta[name="color-scheme"]');
  if (schemeMeta) {
    schemeMeta.setAttribute('content', saved === 'system' ? 'dark light' : theme);
  }
  var themeColorMeta = document.querySelector('meta[name="theme-color"]');
  if (themeColorMeta) {
    themeColorMeta.setAttribute('content', theme === 'light' ? '#fbfbfa' : '#181818');
  }
})();
