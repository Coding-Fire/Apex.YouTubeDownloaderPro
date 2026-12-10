/* Resolve the saved theme before first paint. Loaded synchronously on purpose. */
(function () {
  try {
    var saved = localStorage.getItem('apex_yt_theme');
    var systemDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    var theme = saved === 'light' || saved === 'dark' ? saved : (systemDark ? 'dark' : 'light');
    document.documentElement.setAttribute('data-theme', theme);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#0a0b0f' : '#faf8f5');
  } catch (error) {
    document.documentElement.setAttribute('data-theme', 'dark');
  }
})();
