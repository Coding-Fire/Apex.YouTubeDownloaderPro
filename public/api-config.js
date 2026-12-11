// The Node server serves this file itself, so same-origin is correct for local
// and self-hosted deployments. Only the static Vercel/Netlify frontends use the
// separate Railway API. Set this to a full URL if your API lives elsewhere.
const STATIC_FRONTEND_HOST = /(^|\.)(vercel\.app|netlify\.app)$/i;
window.APEX_API_BASE = STATIC_FRONTEND_HOST.test(location.hostname)
  ? 'https://apex-youtubedownloaderpro-production.up.railway.app'
  : '';
