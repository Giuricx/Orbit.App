/* Test helpers for the account layer.

   The real Worker wraps the handler with @freebuff/auth, which verifies
   Freebuff's tokens. These tests cannot mint those tokens, so they exercise the
   same handler with a stand-in auth: `x-test-user` names the signed-in account
   and its absence means a visitor with no session. Only this file knows the
   stand-in; production always uses worker/index.js and the real SDK. */

import { createApp } from '../../worker/app.js';

export const APP_ORIGIN = 'https://orbit.test';

export const NAVIGATION = { accept: 'text/html,application/xhtml+xml' };

export function testAuth() {
  return {
    clientId: 'test-client',
    /* The wrap contract: auth routes and session refreshes, then the handler. */
    wrap(handler) {
      return (request, ...rest) => handler(request, ...rest);
    },
    async getUser(request) {
      const sub = request.headers.get('x-test-user');
      return sub ? { sub, name: sub } : null;
    },
  };
}

/* `accounts` is the WorkOS AuthKit layer (worker/accounts.js) or nothing, in
   which case the landing page offers only Freebuff, exactly like a deployment
   with no AuthKit configuration. */
export function testApp(accounts = null) {
  return createApp(testAuth(), accounts);
}

export function workerEnv(overrides = {}) {
  const assets = { calls: 0, request: null };
  const env = {
    APP_ORIGIN,
    ASSETS: {
      fetch: (request) => {
        assets.calls += 1;
        assets.request = request;
        return new Response('<html>app</html>', { headers: { 'content-type': 'text/html' } });
      },
    },
    ...overrides,
  };
  return { env, assets };
}
