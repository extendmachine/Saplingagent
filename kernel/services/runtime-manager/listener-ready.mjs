import { channel } from 'node:diagnostics_channel';

const port = Number(process.env.SAPLING_EXPECTED_LISTENER_PORT);
const bound = channel('tracing:net.server.listen:asyncEnd');
const failed = channel('tracing:net.server.listen:error');

function report(type) {
  bound.unsubscribe(onBound);
  failed.unsubscribe(onError);
  if (process.connected) process.send({ type, port }, () => {});
}

function onBound({ server }) {
  if (server.address()?.port === port) report('sapling-listener-ready');
}

function onError({ error }) {
  if (Number(error?.port) === port && ['EADDRINUSE', 'EACCES'].includes(error.code)) report('sapling-listener-conflict');
}

// Only used by the managed Node entrypoint, never passed as a NODE_OPTIONS
// preload to providers, custom commands, or their descendants.
if (port > 0 && process.connected) {
  delete process.env.SAPLING_EXPECTED_LISTENER_PORT;
  bound.subscribe(onBound);
  failed.subscribe(onError);
}
