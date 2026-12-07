// Older Android WebViews have AbortController but lack AbortSignal.any.
const controllers = new WeakMap<AbortSignal, AbortController>();
const cleanup = new FinalizationRegistry<() => void>(remove => remove());

export function anyAbortSignal(sources: AbortSignal[]): AbortSignal {
  if (typeof AbortSignal.any === 'function') return AbortSignal.any(sources);
  const alreadyAborted = sources.find(source => source.aborted);
  if (alreadyAborted) return AbortSignal.abort(alreadyAborted.reason);

  const controller = new AbortController();
  const result = controller.signal;
  controllers.set(result, controller);
  // Polling can reuse one source signal long after a given request finishes.
  const target = new WeakRef(result);
  const listeners = sources.map(source => [source, () => forward(source)] as const);
  const remove = () => {
    for (const [source, listener] of listeners) source.removeEventListener('abort', listener);
  };
  const forward = (source: AbortSignal) => {
    remove();
    const signal = target.deref();
    if (!signal) return;
    cleanup.unregister(signal);
    controllers.get(signal)?.abort(source.reason);
    controllers.delete(signal);
  };
  cleanup.register(result, remove, result);
  for (const [source, listener] of listeners) source.addEventListener('abort', listener, { once: true });
  return result;
}
