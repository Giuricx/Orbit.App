/* Node resolve hook: only for the sync client tests, js/sync.js gets the test
   doubles of the browser-only modules it imports. Everything else resolves
   normally, so the Worker and the crypto module are the real ones. */

export async function resolve(specifier, context, nextResolve) {
  const parent = context.parentURL || '';
  if (parent.includes('/js/sync.js')) {
    if (specifier === './store.js') {
      return { url: new URL('./fake-store.mjs', import.meta.url).href, shortCircuit: true };
    }
    if (specifier === './vault.js') {
      return { url: new URL('./fake-vault.mjs', import.meta.url).href, shortCircuit: true };
    }
  }
  return nextResolve(specifier, context);
}
