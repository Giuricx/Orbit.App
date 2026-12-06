/* ORBIT — Worker entry point.

   Accounts come from two providers, and both are public configuration only:

   - WorkOS AuthKit (WORKOS_CLIENT_ID) hosts the sign-in page for Google, Apple
     and a one-time code by email. ORBIT_SESSION_SECRET signs the session cookie
     this Worker mints; it is a random value with no relation to WorkOS.
   - Sign in with Freebuff (FREEBUFF_CLIENT_ID, FREEBUFF_ISSUER) stays available
     as the option that needs no other account.

   APP_ORIGIN is the canonical origin for redirects, injected on deploy and
   never taken from the request's Host. WorkOS tokens never reach this project.

   The app instance is built once per isolate and rebuilt when its configuration
   changes. With no provider configured at all the Worker fails closed instead
   of serving the app to anonymous visitors. */

import { createFreebuffAuth } from '@freebuff/auth';
import { createAccounts } from './accounts.js';
import { createApp } from './app.js';

/* Used when Freebuff is not configured but AuthKit is: no Freebuff routes and
   no Freebuff session, everything else unchanged. */
const noFreebuff = {
  clientId: 'disabled',
  wrap: (handler) => handler,
  async getUser() {
    return null;
  },
};

let app = null;
let built = '';

function setup(env) {
  const baseUrl = env.APP_ORIGIN;
  if (!baseUrl) return null;

  const accounts = createAccounts({
    clientId: env.WORKOS_CLIENT_ID,
    secret: env.ORBIT_SESSION_SECRET,
    appOrigin: baseUrl,
    apiBase: env.WORKOS_API_BASE || undefined,
  });
  const freebuffClientId = env.FREEBUFF_CLIENT_ID;

  if (!accounts.configured && !freebuffClientId) return null;

  const signature = [baseUrl, accounts.configured ? env.WORKOS_CLIENT_ID : '', freebuffClientId || ''].join('|');
  if (app && built === signature) return app;

  const auth = freebuffClientId
    ? createFreebuffAuth({
      clientId: freebuffClientId,
      issuer: env.FREEBUFF_ISSUER || undefined,
      /* The canonical origin, from configuration: never the request's Host. */
      baseUrl,
      /* Only a loopback development origin may use plain http. */
      allowInsecureLocalhost: /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(baseUrl),
    })
    : noFreebuff;

  app = createApp(auth, accounts);
  built = signature;
  return app;
}

export default {
  async fetch(request, env) {
    const instance = setup(env);
    if (!instance) {
      return new Response('ORBIT: sign-in not configured', {
        status: 503,
        headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
      });
    }
    return instance.fetch(request, env);
  },
};
