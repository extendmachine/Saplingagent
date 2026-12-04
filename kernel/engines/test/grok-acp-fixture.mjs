import fs from 'node:fs';
import readline from 'node:readline';

const write = value => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...value }) + '\n');
const variant = process.env.FAKE_GROK_VARIANT;
let pending, sessionId;
const notify = update => write({ method: 'session/update', params: { sessionId, update } });
const text = (value, messageId = 'assistant') => notify({ sessionUpdate: 'agent_message_chunk', messageId, content: { type: 'text', text: value } });
const response = (id, result) => write({ id, result });
const error = (id, code) => write({ id, error: { code, message: 'synthetic-secret-not-for-errors' } });
process.stderr.write('synthetic-secret-not-for-errors\n');

for await (const line of readline.createInterface({ input: process.stdin })) {
  const message = JSON.parse(line);
  const { id, method, params } = message;
  fs.appendFileSync(process.env.FAKE_GROK_TRACE, JSON.stringify({ pid: process.pid, method, params }) + '\n');
  if (method === 'initialize') {
    if (variant === 'invalid-binary') { process.stdout.write('unrecognized protocol\n'); continue; }
    let authMethods = [{ id: 'xai.api_key' }, { id: 'cached_token' }];
    if (variant === 'unsupported') authMethods = [{ id: 'xai.api_key' }];
    if (variant === 'file-required' && process.env.GROK_AUTH) authMethods = [{ id: 'grok.com' }];
    response(id, {
      protocolVersion: 1,
      authMethods,
      agentCapabilities: { loadSession: true, promptCapabilities: { image: true } },
    });
  } else if (method === 'authenticate') {
    if (variant === 'auth-error') error(id, -32000);
    else response(id, {});
  } else if (method === 'session/new' || method === 'session/load') {
    sessionId = params.sessionId || `native-${process.pid}`;
    if (variant === 'load-error' && method === 'session/load') { error(id, -32602); continue; }
    if (method === 'session/load') text('old replayed content');
    response(id, {
      sessionId,
      configOptions: [{ category: 'model', id: 'model', currentValue: 'synthetic-grok-current' }],
    });
  } else if (method === 'session/prompt') {
    const userText = params.prompt[0].text;
    if (userText.startsWith('Hold')) { pending = id; text('waiting'); continue; }
    if (variant === 'prompt-error') { error(id, -32603); continue; }
    text('Current ');
    write({ method: 'session/update', params: { sessionId: 'unrelated', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'wrong conversation' } } } });
    notify({ sessionUpdate: 'tool_call', toolCallId: 'tool-1', status: 'pending', title: 'mcp__seedagent__project_context', rawInput: { modification: true } });
    notify({ sessionUpdate: 'tool_call_update', toolCallId: 'tool-1', status: 'completed' });
    response(id, { stopReason: 'end_turn' });
    if (variant === 'late-chunk') setTimeout(() => text('reply'), 35);
    else text('reply');
  } else if (method === 'session/cancel' && pending !== undefined) {
    text('late after cancelling');
    response(pending, { stopReason: 'cancelled' });
  }
}
