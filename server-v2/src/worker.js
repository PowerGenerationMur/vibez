// Cloudflare Workers entry. Secrets and the D1 binding come from wrangler.toml / `wrangler secret put`.
import { handle } from './app.js';

export default {
  async fetch(request, env) {
    const res = await handle(request, {
      ...env,
      // SMS provider for sign-in codes: plug the chosen Iraqi SMS gateway here
      sendSms: env.SMS_API_KEY ? (phone, body) => fetch(env.SMS_URL, { method: 'POST', headers: { authorization: 'Bearer ' + env.SMS_API_KEY, 'content-type': 'application/json' }, body: JSON.stringify({ to: phone, body }) }) : null,
      // App Store / Google Play receipt checks: plug App Store Server API and Google Play Developer API here
      verifyStore: null
    });
    // allow only the app's own web origin to call the API from a browser
    const origin = request.headers.get('origin');
    if (origin && env.APP_ORIGIN && origin === env.APP_ORIGIN) {
      res.headers.set('access-control-allow-origin', origin);
      res.headers.set('vary', 'origin');
    }
    return res;
  }
};
