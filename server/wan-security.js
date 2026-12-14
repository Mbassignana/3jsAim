/**
 * Secure WAN Access Token Auth, Hardened Static Asset Server, Rate Limiter & Tunnel Helper.
 * Pure Node.js ESM (zero external dependencies).
 */

import { Buffer } from 'buffer';
import childProcess from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

export const DEFAULT_SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
};

export const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
};

const CLOUDFLARE_URL_RE = /https:\/\/[a-z0-9-]+\.trycloudflare\.com\b/i;
const TAILSCALE_URL_RE = /https:\/\/[a-z0-9.-]+\.ts\.net\b/i;

/**
 * Generate a cryptographically secure URL-safe base64url access token.
 * @param {number} [bytes=16]
 * @returns {string}
 */
export function generateAccessToken(bytes = 16) {
  const num = Number(bytes);
  const size = Number.isInteger(num) && num >= 8 && num <= 64 ? num : 16;
  return crypto.randomBytes(size).toString('base64url');
}

/**
 * Constant-time token comparison using equal-length SHA-256 digests so timing side channels
 * cannot leak expected token length or byte prefixes.
 * @param {string} provided
 * @param {string} expected
 * @returns {boolean}
 */
export function verifyAccessToken(provided, expected) {
  if (
    typeof provided !== 'string' ||
    typeof expected !== 'string' ||
    provided.length === 0 ||
    expected.length === 0
  ) {
    return false;
  }
  const digestA = crypto.createHash('sha256').update(provided, 'utf8').digest();
  const digestB = crypto.createHash('sha256').update(expected, 'utf8').digest();
  return crypto.timingSafeEqual(digestA, digestB);
}

function getHeaderCaseInsensitive(headers, name) {
  if (!headers || typeof headers !== 'object') {
    return '';
  }
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower) {
      if (Array.isArray(v)) {
        return String(v[0] || '').trim();
      }
      return String(v || '').trim();
    }
  }
  return '';
}

function parseIpv4(ip) {
  const parts = ip.split('.');
  if (parts.length !== 4) {
    return null;
  }
  const octets = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) {
      return null;
    }
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255) {
      return null;
    }
    octets.push(n);
  }
  return octets;
}

function isRawPrivateIp(rawIp) {
  if (typeof rawIp !== 'string') {
    return false;
  }
  let ip = rawIp.trim().toLowerCase();
  if (!ip) {
    return false;
  }
  // Strip IPv6 zone index (e.g. fe80::1%en0) and brackets
  if (ip.startsWith('[') && ip.endsWith(']')) {
    ip = ip.slice(1, -1);
  }
  const zoneIdx = ip.indexOf('%');
  if (zoneIdx !== -1) {
    ip = ip.slice(0, zoneIdx);
  }
  // Unwrap IPv4-mapped IPv6 addresses (::ffff:127.0.0.1)
  if (ip.startsWith('::ffff:')) {
    ip = ip.slice(7);
  }

  // IPv6 loopback / link-local / unique local
  if (ip === '::1') {
    return true;
  }
  if (/^fe[89ab][0-9a-f]:/.test(ip)) {
    return true;
  }
  if (/^f[cd][0-9a-f]{2}:/.test(ip)) {
    return true;
  }

  // IPv4 private & loopback ranges
  const octets = parseIpv4(ip);
  if (!octets) {
    return false;
  }
  const [a, b] = octets;
  if (a === 127) {
    return true; // 127.0.0.0/8 loopback
  }
  if (a === 10) {
    return true; // 10.0.0.0/8
  }
  if (a === 192 && b === 168) {
    return true; // 192.168.0.0/16
  }
  if (a === 172 && b >= 16 && b <= 31) {
    return true; // 172.16.0.0/12
  }
  if (a === 169 && b === 254) {
    return true; // 169.254.0.0/16 link-local
  }
  return false;
}

/**
 * Determine whether a connection originated directly from a private LAN/loopback address.
 * Respects proxy headers (`cf-connecting-ip`, `x-forwarded-for`, `x-real-ip`, `forwarded`) so
 * WAN traffic tunneled through localhost `cloudflared` or a reverse proxy is NEVER treated as LAN.
 *
 * Accepts either `(remoteAddress, headers)` or an HTTP request object `(req)`.
 * @param {string|Object} remoteAddressOrReq
 * @param {Record<string, string|string[]>} [headers]
 * @returns {boolean}
 */
export function isPrivateLanAddress(remoteAddressOrReq, headers = null) {
  let remoteAddress = '';
  let resolvedHeaders = headers;

  if (remoteAddressOrReq && typeof remoteAddressOrReq === 'object') {
    remoteAddress =
      remoteAddressOrReq.socket?.remoteAddress ||
      remoteAddressOrReq.connection?.remoteAddress ||
      remoteAddressOrReq.remoteAddress ||
      '';
    if (!resolvedHeaders && remoteAddressOrReq.headers) {
      resolvedHeaders = remoteAddressOrReq.headers;
    }
  } else if (typeof remoteAddressOrReq === 'string') {
    remoteAddress = remoteAddressOrReq;
  }

  if (!remoteAddress) {
    return false;
  }

  if (resolvedHeaders && typeof resolvedHeaders === 'object') {
    // Cloudflare Tunnel / edge always injects cf-connecting-ip or cf-ray for external WAN clients
    const cfIp = getHeaderCaseInsensitive(resolvedHeaders, 'cf-connecting-ip');
    const cfRay = getHeaderCaseInsensitive(resolvedHeaders, 'cf-ray');
    if (cfIp || cfRay) {
      return false;
    }

    // Reverse proxies inject x-forwarded-for / x-real-ip / true-client-ip / forwarded
    const xff = getHeaderCaseInsensitive(resolvedHeaders, 'x-forwarded-for');
    if (xff) {
      const firstClientIp = xff
        .split(',')
        .map((part) => part.trim())
        .find(Boolean);
      if (!firstClientIp || !isRawPrivateIp(firstClientIp)) {
        return false;
      }
      // Loopback inside x-forwarded-for on a proxied request is never trusted as direct LAN
      const normalized = firstClientIp.toLowerCase().replace(/^::ffff:/, '');
      if (normalized === '127.0.0.1' || normalized === '::1') {
        return false;
      }
    }

    const xRealIp = getHeaderCaseInsensitive(resolvedHeaders, 'x-real-ip');
    if (xRealIp && !isRawPrivateIp(xRealIp)) {
      return false;
    }

    const trueClientIp = getHeaderCaseInsensitive(resolvedHeaders, 'true-client-ip');
    if (trueClientIp && !isRawPrivateIp(trueClientIp)) {
      return false;
    }

    const forwarded = getHeaderCaseInsensitive(resolvedHeaders, 'forwarded');
    if (forwarded) {
      const match = /for="?\[?([^;,"\]]+)/i.exec(forwarded);
      if (!match || !isRawPrivateIp(match[1])) {
        return false;
      }
    }
  }

  return isRawPrivateIp(remoteAddress);
}

/**
 * Sliding-window in-memory rate limiter for HTTP endpoints, WS upgrades, chat & votes.
 */
export class RateLimiter {
  /**
   * @param {Object} [options]
   * @param {number} [options.windowMs=10000]
   * @param {number} [options.maxHits=30]
   * @param {() => number} [options.nowFn=Date.now]
   */
  constructor({ windowMs = 10000, maxHits = 30, nowFn = Date.now } = {}) {
    this.windowMs =
      Number.isFinite(Number(windowMs)) && Number(windowMs) > 0 ? Number(windowMs) : 10000;
    this.maxHits =
      Number.isFinite(Number(maxHits)) && Number(maxHits) > 0
        ? Math.floor(Number(maxHits))
        : 30;
    this.nowFn = typeof nowFn === 'function' ? nowFn : Date.now;
    /** @type {Map<string, number[]>} */
    this.hits = new Map();
  }

  allow(key) {
    const cleanKey = String(key || 'anonymous');
    const now = this.nowFn();
    const cutoff = now - this.windowMs;
    const timestamps = this.hits.get(cleanKey) || [];

    let firstValid = 0;
    while (firstValid < timestamps.length && timestamps[firstValid] <= cutoff) {
      firstValid++;
    }
    const recent = firstValid > 0 ? timestamps.slice(firstValid) : timestamps;

    if (recent.length >= this.maxHits) {
      this.hits.set(cleanKey, recent);
      return false;
    }

    recent.push(now);
    this.hits.set(cleanKey, recent);
    return true;
  }

  remaining(key) {
    const cleanKey = String(key || 'anonymous');
    const now = this.nowFn();
    const cutoff = now - this.windowMs;
    const timestamps = this.hits.get(cleanKey);
    if (!timestamps || timestamps.length === 0) {
      return this.maxHits;
    }
    let count = 0;
    for (let i = 0; i < timestamps.length; i++) {
      if (timestamps[i] > cutoff) {
        count++;
      }
    }
    return Math.max(0, this.maxHits - count);
  }

  prune() {
    const now = this.nowFn();
    const cutoff = now - this.windowMs;
    let removed = 0;
    for (const [key, timestamps] of this.hits.entries()) {
      let firstValid = 0;
      while (firstValid < timestamps.length && timestamps[firstValid] <= cutoff) {
        firstValid++;
      }
      if (firstValid >= timestamps.length) {
        this.hits.delete(key);
        removed++;
      } else if (firstValid > 0) {
        this.hits.set(key, timestamps.slice(firstValid));
      }
    }
    return removed;
  }
}

/**
 * Create a hardened static asset HTTP handler for serving built `dist/` files safely.
 * Enforces canonical path containment, symlink escape prevention, strict MIME types,
 * and hardened response security headers.
 *
 * @param {Object} options
 * @param {string} options.distDir
 * @param {Record<string, string>} [options.securityHeaders]
 * @returns {(req: import('http').IncomingMessage, res: import('http').ServerResponse) => boolean}
 */
export function createStaticAssetHandler({ distDir, securityHeaders = {} } = {}) {
  const rootDir = path.resolve(distDir || 'dist');
  const rootWithSep = rootDir.endsWith(path.sep) ? rootDir : `${rootDir}${path.sep}`;
  const headers = {
    ...DEFAULT_SECURITY_HEADERS,
    ...securityHeaders,
  };

  function getRealRoot() {
    try {
      return fs.realpathSync(rootDir);
    } catch {
      return rootDir;
    }
  }

  function sendError(res, statusCode, message) {
    res.writeHead(statusCode, {
      ...headers,
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    res.end(JSON.stringify({ error: message }));
  }

  return function staticAssetHandler(req, res) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return false;
    }

    const rawUrl = String(req.url || '/');
    const queryIdx = rawUrl.indexOf('?');
    const rawPathname = queryIdx === -1 ? rawUrl : rawUrl.slice(0, queryIdx);

    // Block null bytes, backslashes, and encoded traversal before decoding
    if (
      rawPathname.includes('\0') ||
      /%00/i.test(rawPathname) ||
      rawPathname.includes('\\') ||
      /%5c/i.test(rawPathname) ||
      /(^|\/)(?:\.%2e|%2e\.|%2e%2e|\.\.)(\/|$)/i.test(rawPathname)
    ) {
      sendError(res, 403, 'Forbidden');
      return true;
    }

    let decodedPath;
    try {
      decodedPath = decodeURIComponent(rawPathname);
    } catch {
      sendError(res, 400, 'Bad Request');
      return true;
    }

    if (decodedPath.includes('\0') || decodedPath.includes('\\')) {
      sendError(res, 403, 'Forbidden');
      return true;
    }

    const segments = decodedPath.split('/');
    for (const seg of segments) {
      if (seg === '..') {
        sendError(res, 403, 'Forbidden');
        return true;
      }
    }

    const mappedPath = decodedPath === '/' || decodedPath === '' ? '/index.html' : decodedPath;
    const relativePath = mappedPath.replace(/^\/+/, '');
    const resolvedPath = path.resolve(rootDir, relativePath);

    if (resolvedPath !== rootDir && !resolvedPath.startsWith(rootWithSep)) {
      sendError(res, 403, 'Forbidden');
      return true;
    }

    let stats;
    try {
      stats = fs.statSync(resolvedPath);
    } catch {
      sendError(res, 404, 'Not Found');
      return true;
    }

    const targetPath = stats.isDirectory() ? path.join(resolvedPath, 'index.html') : resolvedPath;

    // Resolve symlinks and verify final file remains strictly inside rootDir
    let realTarget;
    try {
      realTarget = fs.realpathSync(targetPath);
    } catch {
      sendError(res, 404, 'Not Found');
      return true;
    }

    const realRoot = getRealRoot();
    const realRootWithSep = realRoot.endsWith(path.sep) ? realRoot : `${realRoot}${path.sep}`;
    if (realTarget !== realRoot && !realTarget.startsWith(realRootWithSep)) {
      sendError(res, 403, 'Forbidden');
      return true;
    }

    let fileData;
    try {
      fileData = fs.readFileSync(realTarget);
    } catch {
      sendError(res, 404, 'Not Found');
      return true;
    }

    const ext = path.extname(realTarget).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    const cacheControl =
      ext === '.html'
        ? 'no-cache'
        : relativePath.startsWith('assets/')
          ? 'public, max-age=31536000, immutable'
          : 'public, max-age=3600';

    res.writeHead(200, {
      ...headers,
      'Content-Type': contentType,
      'Content-Length': Buffer.byteLength(fileData),
      'Cache-Control': cacheControl,
    });

    if (req.method === 'HEAD') {
      res.end();
    } else {
      res.end(fileData);
    }
    return true;
  };
}

/**
 * Build a clean public WAN invite URL for a same-origin dedicated server.
 * Produces `https://<host>/?autojoin=1&token=<token>` so the client automatically connects
 * over `wss://<same-origin>` without exposing redundant host query params.
 *
 * @param {Object} options
 * @param {string} options.publicBaseUrl
 * @param {string|null} [options.token=null]
 * @param {boolean} [options.autojoin=true]
 * @returns {string}
 */
export function buildPublicInviteUrl({ publicBaseUrl, token = null, autojoin = true } = {}) {
  if (typeof publicBaseUrl !== 'string' || !publicBaseUrl.trim()) {
    return '';
  }
  let parsed;
  try {
    parsed = new URL(publicBaseUrl.trim());
  } catch {
    return '';
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return '';
  }
  if (!parsed.hostname) {
    return '';
  }

  parsed.username = '';
  parsed.password = '';
  parsed.hash = '';
  if (!parsed.pathname) {
    parsed.pathname = '/';
  }
  if (autojoin) {
    parsed.searchParams.set('autojoin', '1');
  }
  if (typeof token === 'string' && token.trim()) {
    parsed.searchParams.set('token', token.trim());
  }
  return parsed.toString();
}

/**
 * Start an optional HTTPS WAN tunnel (Cloudflare Quick Tunnel, Tailscale Funnel, or custom public URL).
 * @param {Object} options
 * @param {number} options.localPort
 * @param {'none'|'cloudflare'|'tailscale'} [options.provider='none']
 * @param {string|null} [options.publicUrl=null]
 * @param {(url: string) => void} [options.onUrl]
 * @param {(err: Error) => void} [options.onError]
 * @param {Function} [options.spawnFn]
 */
export function startWanTunnel({
  localPort,
  provider = 'none',
  publicUrl = null,
  onUrl = () => {},
  onError = () => {},
  spawnFn = childProcess.spawn,
} = {}) {
  const safeOnUrl = typeof onUrl === 'function' ? onUrl : () => {};
  const safeOnError = typeof onError === 'function' ? onError : () => {};

  if (typeof publicUrl === 'string' && publicUrl.trim()) {
    let parsed;
    try {
      parsed = new URL(publicUrl.trim());
    } catch {
      const err = new Error('Invalid publicUrl: must be a valid http:// or https:// URL');
      safeOnError(err);
      throw err;
    }
    if ((parsed.protocol !== 'https:' && parsed.protocol !== 'http:') || !parsed.hostname) {
      const err = new Error('Invalid publicUrl: protocol must be https:// or http://');
      safeOnError(err);
      throw err;
    }
    const cleanPath = parsed.pathname === '/' ? '' : parsed.pathname.replace(/\/+$/, '');
    const normalizedUrl = `${parsed.origin}${cleanPath}`;
    safeOnUrl(normalizedUrl);
    return {
      provider: 'custom',
      url: normalizedUrl,
      urlPromise: Promise.resolve(normalizedUrl),
      stop: () => {},
    };
  }

  const normalizedProvider = String(provider || 'none').trim().toLowerCase();
  if (!normalizedProvider || normalizedProvider === 'none') {
    return {
      provider: 'none',
      url: null,
      urlPromise: Promise.resolve(null),
      stop: () => {},
    };
  }

  const portNum = Number(localPort);
  if (!Number.isInteger(portNum) || portNum <= 0 || portNum > 65535) {
    const err = new Error(`Invalid localPort "${localPort}" for WAN tunnel`);
    safeOnError(err);
    throw err;
  }

  let command;
  let args;
  let urlRegex;
  let missingBinaryMessage;

  if (normalizedProvider === 'cloudflare') {
    command = 'cloudflared';
    args = ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${portNum}`];
    urlRegex = CLOUDFLARE_URL_RE;
    missingBinaryMessage = 'cloudflared not found. Install via: brew install cloudflared';
  } else if (normalizedProvider === 'tailscale') {
    command = 'tailscale';
    args = ['funnel', String(portNum)];
    urlRegex = TAILSCALE_URL_RE;
    missingBinaryMessage =
      'tailscale not found. Install Tailscale CLI and enable Funnel for tailscale provider.';
  } else {
    const err = new Error(
      `Unsupported WAN tunnel provider "${normalizedProvider}". Use "none", "cloudflare", or "tailscale".`
    );
    safeOnError(err);
    throw err;
  }

  let child = null;
  let settled = false;
  let stopped = false;

  const urlPromise = new Promise((resolve, reject) => {
    const fail = (err) => {
      if (settled) {
        return;
      }
      settled = true;
      safeOnError(err);
      reject(err);
    };

    const succeed = (url) => {
      if (settled) {
        return;
      }
      settled = true;
      safeOnUrl(url);
      resolve(url);
    };

    try {
      child = spawnFn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (err) {
      const mapped =
        err && err.code === 'ENOENT' ? new Error(missingBinaryMessage) : err;
      fail(mapped);
      return;
    }

    const handleOutput = (chunk) => {
      if (settled) {
        return;
      }
      const text = String(chunk || '');
      const match = urlRegex.exec(text);
      if (match && match[0]) {
        succeed(match[0]);
      }
    };

    child.stdout?.on?.('data', handleOutput);
    child.stderr?.on?.('data', handleOutput);

    child.on?.('error', (err) => {
      const mapped =
        err && err.code === 'ENOENT' ? new Error(missingBinaryMessage) : err;
      fail(mapped);
    });

    child.on?.('exit', (code) => {
      if (!settled && !stopped) {
        fail(new Error(`${command} exited before publishing a public URL (code ${code})`));
      }
    });
  });

  const stop = () => {
    stopped = true;
    try {
      child?.kill?.('SIGTERM');
    } catch {
      // ignore already exited child
    }
  };

  return {
    provider: normalizedProvider,
    urlPromise,
    stop,
    process: child,
  };
}
