/**
 * Always-On 24/7 Dedicated Server Launcher (`npm run dedicated` / `npm run dedicated:wan`)
 * Serves built `dist/` + RFC 6455 WebSocket + Always-On 5v5 Dedicated Match Engine (3-map rotation
 * & seamless NPC backfill) + UDP LAN Discovery on a SINGLE port, with optional Cloudflare Tunnel /
 * Tailscale Funnel / custom HTTPS WAN publishing and constant-time access token auth.
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

import { DEFAULT_MAP_ROTATION } from '../server/dedicated-engine.js';
import { DISCOVERY_MULTICAST, DISCOVERY_PORT, getLocalHostname } from '../server/lan-discovery.js';
import { createLanServer } from '../server/lan-server.js';
import { generateAccessToken, startWanTunnel } from '../server/wan-security.js';

const DEFAULT_PORT = 8085;
const DEFAULT_NAME = 'Mac mini Tactical Server';
const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, '..');

function resolvePort(raw, fallback) {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 && n <= 65535 ? n : fallback;
}

function parseFlags(argv = []) {
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const token = String(argv[i] || '');
    if (!token.startsWith('--')) {
      continue;
    }
    const eqIdx = token.indexOf('=');
    if (eqIdx !== -1) {
      const key = token.slice(2, eqIdx).trim().toLowerCase();
      const val = token.slice(eqIdx + 1);
      flags[key] = val;
    } else {
      const key = token.slice(2).trim().toLowerCase();
      const next = argv[i + 1];
      if (next !== undefined && !String(next).startsWith('--')) {
        flags[key] = String(next);
        i += 1;
      } else {
        flags[key] = true;
      }
    }
  }
  return flags;
}

/**
 * Parses CLI flags & environment variables into canonical dedicated server configuration.
 */
export function parseDedicatedCliArgs(argv = process.argv.slice(2), env = process.env) {
  const flags = parseFlags(argv);

  const port = resolvePort(flags.port ?? env.PORT, DEFAULT_PORT);
  const discoveryPort = resolvePort(flags['discovery-port'] ?? env.DISCOVERY_PORT, DISCOVERY_PORT);
  const wanProvider = String(flags.wan ?? env.WAN_PROVIDER ?? 'none')
    .trim()
    .toLowerCase();
  const publicUrlRaw = flags['public-url'] ?? env.PUBLIC_URL ?? '';
  const publicUrl = typeof publicUrlRaw === 'string' && publicUrlRaw.trim() ? publicUrlRaw.trim() : null;

  const wanEnabled = Boolean(publicUrl) || (wanProvider !== '' && wanProvider !== 'none');
  const explicitTokenRaw = flags.token ?? env.SERVER_TOKEN ?? '';
  const explicitToken =
    typeof explicitTokenRaw === 'string' && explicitTokenRaw.trim()
      ? explicitTokenRaw.trim()
      : null;

  const accessToken = explicitToken || (wanEnabled ? generateAccessToken(16) : null);
  const requireWanToken = Boolean(accessToken);

  const rawMaps = flags.maps ?? env.MAP_ROTATION ?? '';
  const parsedMaps =
    typeof rawMaps === 'string' && rawMaps.trim()
      ? rawMaps
          .split(',')
          .map((m) => m.trim())
          .filter(Boolean)
      : [...DEFAULT_MAP_ROTATION];
  const mapRotation = parsedMaps.length > 0 ? parsedMaps : [...DEFAULT_MAP_ROTATION];

  const rawMr = Number(flags.mr ?? env.MR_FORMAT ?? 6);
  const mrFormat = rawMr === 3 ? 3 : rawMr === 12 ? 12 : 6;

  const difficulty = String(flags.difficulty ?? env.BOT_DIFFICULTY ?? 'regular')
    .trim()
    .toLowerCase();
  const lobbyName = String(flags.name ?? env.LOBBY_NAME ?? DEFAULT_NAME).trim() || DEFAULT_NAME;
  const distDir = path.resolve(repoRoot, String(flags.dist ?? env.DIST_DIR ?? 'dist'));
  const enableDiscovery = flags['no-discovery'] !== true;

  return {
    port,
    discoveryPort,
    wanProvider: wanProvider || 'none',
    publicUrl,
    wanEnabled,
    accessToken,
    requireWanToken,
    mapRotation,
    mrFormat,
    difficulty,
    lobbyName,
    distDir,
    enableDiscovery,
  };
}

function startDedicatedServer() {
  const cfg = parseDedicatedCliArgs();
  const distIndex = path.join(cfg.distDir, 'index.html');
  const hasDistBuild = fs.existsSync(distIndex);

  if (!hasDistBuild) {
    console.warn(
      `\n[Dedicated] Warning: "${distIndex}" not found. Run "npm run build" first so browsers can load the game directly from this port.\n`
    );
  }

  const server = createLanServer({
    port: cfg.port,
    clientPort: cfg.port,
    dedicated: true,
    mapRotation: cfg.mapRotation,
    staticDistDir: cfg.distDir,
    requireWanToken: cfg.requireWanToken,
    accessToken: cfg.accessToken,
    wanBaseUrl: cfg.publicUrl,
    lobbyName: cfg.lobbyName,
    mrFormat: cfg.mrFormat,
    difficulty: cfg.difficulty,
    enableDiscovery: cfg.enableDiscovery,
    discoveryPort: cfg.discoveryPort,
  });

  let activeTunnel = null;
  let shuttingDown = false;

  const shutdown = (exitCode = 0) => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;

    try {
      activeTunnel?.stop?.();
    } catch {
      // ignore
    }

    for (const c of server.clients.values()) {
      c.socket?.destroy();
    }
    server.closeAllConnections?.();

    const forceTimer = setTimeout(() => {
      process.exit(exitCode);
    }, 1500);
    forceTimer.unref?.();

    try {
      server.close(() => {
        clearTimeout(forceTimer);
        process.exit(exitCode);
      });
    } catch {
      clearTimeout(forceTimer);
      process.exit(exitCode);
    }
  };

  process.once('SIGINT', () => shutdown(0));
  process.once('SIGTERM', () => shutdown(0));

  server.on('error', (err) => {
    console.error(`[Dedicated] Failed to bind port ${cfg.port}: ${err.message}`);
    shutdown(1);
  });

  server.listen(cfg.port, '0.0.0.0', async () => {
    const info = server.getInfo();
    const hostnameLocal = getLocalHostname();
    const portPart = info.port === 80 ? '' : `:${info.port}`;
    const localUrl = `http://localhost${portPart}`;
    const lanUrl = `http://${info.primaryIp}${portPart}`;
    const dotLocalUrl = `http://${hostnameLocal}${portPart}`;
    const discoveryStatus = await server.discoveryReady;
    const udpLine = !cfg.enableDiscovery
      ? 'Disabled (--no-discovery)'
      : discoveryStatus?.port
        ? `Active (UDP ${discoveryStatus.port} + multicast ${DISCOVERY_MULTICAST})`
        : `Degraded (${discoveryStatus?.error?.message || 'UDP bind unavailable'})`;

    // eslint-disable-next-line no-console
    console.log('\n======================================================================');
    // eslint-disable-next-line no-console
    console.log(` 3jsAim: Tactical Strike — 24/7 Dedicated Server`);
    // eslint-disable-next-line no-console
    console.log('----------------------------------------------------------------------');
    // eslint-disable-next-line no-console
    console.log(` Server Name   : ${cfg.lobbyName}`);
    // eslint-disable-next-line no-console
    console.log(` Map Rotation  : ${server.engine.mapRotation.join(' -> ')}`);
    // eslint-disable-next-line no-console
    console.log(` Rules         : 5v5 Bomb Defusal (MR${cfg.mrFormat}) • ${cfg.difficulty} NPC Auto-Backfill`);
    // eslint-disable-next-line no-console
    console.log(` Static Bundle : ${hasDistBuild ? cfg.distDir : `${cfg.distDir} (MISSING — run npm run build)`}`);
    // eslint-disable-next-line no-console
    console.log(` Local URL     : ${localUrl}`);
    // eslint-disable-next-line no-console
    console.log(` LAN Wi-Fi URL : ${lanUrl}`);
    // eslint-disable-next-line no-console
    console.log(` .local URL    : ${dotLocalUrl}`);
    // eslint-disable-next-line no-console
    console.log(` UDP Discovery : ${udpLine}`);
    // eslint-disable-next-line no-console
    console.log(` Slash Votes   : /votemap, /votemode, /yes (F5), /no (F6), /status`);

    if (cfg.accessToken) {
      // eslint-disable-next-line no-console
      console.log(` WAN Token Auth: Enabled for external WAN (LAN Wi-Fi auto-bypassed)`);
      // eslint-disable-next-line no-console
      console.log(` Access Token  : ${cfg.accessToken}`);
    }

    if (cfg.wanEnabled) {
      try {
        activeTunnel = startWanTunnel({
          localPort: info.port,
          provider: cfg.wanProvider,
          publicUrl: cfg.publicUrl,
          onUrl: (publishedBaseUrl) => {
            const wanInviteUrl = server.setWanUrl(publishedBaseUrl);
            // eslint-disable-next-line no-console
            console.log('----------------------------------------------------------------------');
            // eslint-disable-next-line no-console
            console.log(` WAN Tunnel    : ${publishedBaseUrl}`);
            // eslint-disable-next-line no-console
            console.log(` WAN Invite URL: ${wanInviteUrl}`);
            // eslint-disable-next-line no-console
            console.log(' Tip: Local Wi-Fi players can also click "Copy WAN" in Search LAN.');
            // eslint-disable-next-line no-console
            console.log('======================================================================\n');
          },
          onError: (err) => {
            console.error(`[Dedicated] WAN tunnel error: ${err.message}`);
            console.error('[Dedicated] LAN server remains online on Wi-Fi without WAN tunnel.');
          },
        });
        activeTunnel.urlPromise?.catch(() => {});
      } catch (err) {
        console.error(`[Dedicated] Failed to start WAN tunnel: ${err.message}`);
      }
    } else {
      // eslint-disable-next-line no-console
      console.log(' WAN Tunnel    : Off (start with "npm run dedicated:wan" for remote link)');
      // eslint-disable-next-line no-console
      console.log('======================================================================\n');
    }
  });
}

function isMainModule() {
  if (!process.argv[1]) {
    return false;
  }
  try {
    return path.resolve(fileURLToPath(import.meta.url)) === path.resolve(process.argv[1]);
  } catch {
    return false;
  }
}

if (isMainModule()) {
  startDedicatedServer();
}
