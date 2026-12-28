import http from 'node:http';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { assertLoopbackHost } from '../config.mjs';

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

/**
 * Encodes a client-to-server masked WebSocket frame (RFC 6455).
 * Supports payloads < 126B, 16-bit (126..65535B), and 64-bit (>= 65536B) for large injected bundles.
 */
export function encodeClientFrame(payloadBuffer, opcode = 0x1, maskKey = crypto.randomBytes(4)) {
  const payload = Buffer.isBuffer(payloadBuffer)
    ? payloadBuffer
    : Buffer.from(String(payloadBuffer), 'utf8');
  const len = payload.length;

  let headerLen = 2;
  if (len >= 126 && len <= 65535) headerLen = 4;
  else if (len > 65535) headerLen = 10;

  const frame = Buffer.allocUnsafe(headerLen + 4 + len);
  frame[0] = 0x80 | (opcode & 0x0f); // FIN = 1

  let offset = 2;
  if (len < 126) {
    frame[1] = 0x80 | len;
  } else if (len <= 65535) {
    frame[1] = 0x80 | 126;
    frame.writeUInt16BE(len, 2);
    offset = 4;
  } else {
    frame[1] = 0x80 | 127;
    frame.writeBigUInt64BE(BigInt(len), 2);
    offset = 10;
  }

  maskKey.copy(frame, offset, 0, 4);
  offset += 4;

  for (let i = 0; i < len; i += 1) {
    frame[offset + i] = payload[i] ^ maskKey[i & 3];
  }

  return frame;
}

/**
 * Incremental RFC 6455 frame parser supporting fragmented frames, 64-bit lengths, ping/pong, and close.
 */
export function createFrameDecoder({ onMessage, onPing, onClose, onError }) {
  let buffer = Buffer.alloc(0);
  let fragments = [];
  let fragmentOpcode = 0;

  return function pushChunk(chunk) {
    buffer = buffer.length === 0 ? chunk : Buffer.concat([buffer, chunk]);

    while (buffer.length >= 2) {
      const firstByte = buffer[0];
      const secondByte = buffer[1];
      const fin = Boolean(firstByte & 0x80);
      const opcode = firstByte & 0x0f;
      const masked = Boolean(secondByte & 0x80);
      let payloadLen = secondByte & 0x7f;
      let offset = 2;

      if (payloadLen === 126) {
        if (buffer.length < 4) return;
        payloadLen = buffer.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (buffer.length < 10) return;
        const bigLen = buffer.readBigUInt64BE(2);
        if (bigLen > BigInt(64 * 1024 * 1024)) {
          onError?.(new Error('WebSocket frame exceeds 64MB safety limit.'));
          buffer = Buffer.alloc(0);
          return;
        }
        payloadLen = Number(bigLen);
        offset = 10;
      }

      const maskOffset = offset;
      if (masked) offset += 4;

      if (buffer.length < offset + payloadLen) {
        return; // Wait for more bytes
      }

      const payload = Buffer.from(buffer.subarray(offset, offset + payloadLen));
      if (masked) {
        const mask = buffer.subarray(maskOffset, maskOffset + 4);
        for (let i = 0; i < payload.length; i += 1) {
          payload[i] ^= mask[i & 3];
        }
      }

      buffer = buffer.subarray(offset + payloadLen);

      // Control frames (can arrive mid-fragmentation)
      if (opcode === 0x8) {
        // Close
        onClose?.();
        return;
      }
      if (opcode === 0x9) {
        // Ping
        onPing?.(payload);
        continue;
      }
      if (opcode === 0x0a) {
        // Pong
        continue;
      }

      // Data frames
      if (opcode === 0x0) {
        fragments.push(payload);
        if (fin) {
          const full = Buffer.concat(fragments);
          const op = fragmentOpcode;
          fragments = [];
          fragmentOpcode = 0;
          if (op === 0x1) onMessage?.(full.toString('utf8'));
        }
      } else if (opcode === 0x1 || opcode === 0x2) {
        if (fin) {
          if (opcode === 0x1) onMessage?.(payload.toString('utf8'));
        } else {
          fragmentOpcode = opcode;
          fragments = [payload];
        }
      }
    }
  };
}

/**
 * Zero-dependency WebSocket client compatible with Node.js >= 18.
 * Strictly enforces loopback-only connections.
 */
export class LoopbackWebSocket extends EventEmitter {
  constructor(wsUrl, { handshakeTimeoutMs = 4000 } = {}) {
    super();
    const parsed = new URL(wsUrl);
    if (parsed.protocol !== 'ws:') {
      throw new Error(`Unsupported WebSocket protocol "${parsed.protocol}" (expected ws: on loopback).`);
    }
    assertLoopbackHost(parsed.hostname);

    this.url = wsUrl;
    this.socket = null;
    this.readyState = 0; // 0 CONNECTING, 1 OPEN, 2 CLOSING, 3 CLOSED

    const key = crypto.randomBytes(16).toString('base64');
    const expectedAccept = crypto
      .createHash('sha1')
      .update(key + WS_GUID)
      .digest('base64');

    const req = http.request({
      hostname: parsed.hostname,
      port: parsed.port || 80,
      path: parsed.pathname + parsed.search,
      method: 'GET',
      timeout: handshakeTimeoutMs,
      headers: {
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Version': '13',
        'Sec-WebSocket-Key': key,
      },
    });

    req.on('timeout', () => {
      req.destroy(new Error(`WebSocket handshake timed out after ${handshakeTimeoutMs}ms`));
    });

    req.on('error', (err) => {
      if (this.readyState !== 3) {
        this.readyState = 3;
        this.emit('error', err);
        this.emit('close');
      }
    });

    req.on('response', (res) => {
      this.readyState = 3;
      res.resume();
      this.emit('error', new Error(`Unexpected HTTP ${res.statusCode} instead of WebSocket 101 Upgrade.`));
      this.emit('close');
    });

    req.on('upgrade', (res, socket, head) => {
      const accept = res.headers['sec-websocket-accept'];
      if (accept !== expectedAccept) {
        socket.destroy();
        this.readyState = 3;
        this.emit('error', new Error('Invalid Sec-WebSocket-Accept header during handshake.'));
        this.emit('close');
        return;
      }

      this.socket = socket;
      socket.setNoDelay(true);
      this.readyState = 1;

      const decode = createFrameDecoder({
        onMessage: (text) => this.emit('message', text),
        onPing: (pingPayload) => {
          if (this.readyState === 1 && this.socket && !this.socket.destroyed) {
            this.socket.write(encodeClientFrame(pingPayload, 0x0a));
          }
        },
        onClose: () => {
          this.close();
        },
        onError: (err) => {
          this.emit('error', err);
          this.close();
        },
      });

      socket.on('data', (chunk) => decode(chunk));
      socket.on('error', (err) => {
        this.emit('error', err);
      });
      socket.on('close', () => {
        const wasClosed = this.readyState === 3;
        this.readyState = 3;
        if (!wasClosed) this.emit('close');
      });

      this.emit('open');
      if (head && head.length > 0) {
        decode(head);
      }
    });

    req.end();
  }

  send(text) {
    if (this.readyState !== 1 || !this.socket || this.socket.destroyed) {
      throw new Error('WebSocket is not open.');
    }
    this.socket.write(encodeClientFrame(String(text), 0x1));
  }

  close() {
    if (this.readyState === 3) return;
    if (this.readyState === 1 && this.socket && !this.socket.destroyed) {
      this.readyState = 2;
      try {
        this.socket.write(encodeClientFrame(Buffer.alloc(0), 0x8));
      } catch {
        // Ignore write error on closing socket
      }
    }
    this.readyState = 3;
    if (this.socket && !this.socket.destroyed) {
      this.socket.destroy();
    }
    this.emit('close');
  }
}
