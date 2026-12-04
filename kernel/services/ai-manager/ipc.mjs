import { createCipheriv, createDecipheriv, createHmac, hkdfSync, timingSafeEqual } from 'node:crypto';
import { failure } from './local.mjs';

const maxMessage = 128 * 1024;
export const handshakeTimeout = 2000;
export const hexNonce = /^[a-f0-9]{32}$/;

export function frames(socket, receive) {
  let remainder = '';
  socket.setEncoding('utf8');
  socket.on('error', () => {});
  socket.on('data', bytes => {
    remainder += bytes;
    let end;
    try {
      while ((end = remainder.indexOf('\n')) >= 0) {
        if (end > maxMessage) throw failure('AI_MANAGER_FRAME');
        const line = remainder.slice(0, end);
        remainder = remainder.slice(end + 1);
        receive(line);
        if (socket.destroyed) break;
      }
      if (remainder.length > maxMessage) throw failure('AI_MANAGER_FRAME');
    } catch { socket.destroy(); }
  });
}

export function identityProof(owner, clientNonce, serverNonce, protocol) {
  return createHmac('sha256', Buffer.from(owner.key, 'hex'))
    .update(JSON.stringify(['Saplingagent AI manager', protocol, owner.pid, owner.nonce, clientNonce, serverNonce]))
    .digest('hex');
}

export function authenticProof(actual, expected) {
  return /^[a-f0-9]{64}$/.test(actual) && timingSafeEqual(Buffer.from(actual, 'hex'), Buffer.from(expected, 'hex'));
}

export function secureChannel(socket, owner, clientNonce, serverNonce, serverSide = false) {
  const secret = Buffer.from(owner.key, 'hex');
  const salt = Buffer.from(clientNonce + serverNonce, 'hex');
  const key = label => Buffer.from(hkdfSync('sha256', secret, salt, 'Saplingagent AI manager ' + label, 32));
  const up = key('request'), down = key('response');
  const sendKey = serverSide ? down : up, receiveKey = serverSide ? up : down;
  let sends = 0n, receives = 0n;
  const nonce = sequence => {
    const iv = Buffer.alloc(12);
    iv.writeBigUInt64BE(sequence, 4);
    return iv;
  };
  return {
    write(value) {
      if (!socket.writable || socket.destroyed) throw failure('AI_MANAGER_DISCONNECTED');
      const bytes = Buffer.from(JSON.stringify(value));
      if (bytes.length > (maxMessage * 3 / 4) - 32) throw failure('AI_MANAGER_FRAME', 'The AI manager message is too large.', 400);
      const cipher = createCipheriv('aes-256-gcm', sendKey, nonce(sends++));
      const ciphertext = Buffer.concat([cipher.update(bytes), cipher.final(), cipher.getAuthTag()]);
      socket.write(ciphertext.toString('base64') + '\n');
    },
    read(line) {
      const bytes = Buffer.from(line, 'base64');
      if (bytes.length < 17) throw failure('AI_MANAGER_FRAME');
      const cipher = createDecipheriv('aes-256-gcm', receiveKey, nonce(receives++));
      cipher.setAuthTag(bytes.subarray(-16));
      return JSON.parse(Buffer.concat([cipher.update(bytes.subarray(0, -16)), cipher.final()]));
    },
  };
}
