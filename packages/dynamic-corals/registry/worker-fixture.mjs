// Resolve only the deployment's channel table. Load the worker and its relative imports in place.
import { registerHooks } from 'node:module';

export async function workerWithManifest(table) {
  const source = 'export default ' + JSON.stringify(table);
  const url = 'data:text/javascript,' + encodeURIComponent(source);
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (specifier === 'coral-manifest') return { url, shortCircuit: true };
      return next(specifier, context);
    },
  });
  try {
    return (await import(`./registry-worker.mjs?table=${encodeURIComponent(JSON.stringify(table))}`)).default;
  } finally {
    hooks.deregister();
  }
}
