const upstream = process.env.STAGELINK_API_UPSTREAM?.trim();
const proxyEnabled = process.env.VITE_STAGELINK_API_ORIGIN === 'same-origin';

function upstreamOrigin(value: string | undefined) {
  let url: URL | undefined;
  try { url = value ? new URL(value) : undefined; } catch { /* Report the configuration error below. */ }
  if (!url || url.protocol !== 'https:' || (value !== url.origin && value !== url.origin + '/')) {
    throw new Error('Same-origin StageLink mode requires STAGELINK_API_UPSTREAM to be an HTTPS origin.');
  }
  return url.origin;
}

export const config = {
  rewrites: [
    ...(proxyEnabled ? [{ source: '/api/v1/:path*', destination: upstreamOrigin(upstream) + '/api/v1/:path*' }] : []),
    { source: '/account/sms-preferences', destination: '/index.html' },
  ],
};
