/**
 * One-command LAN Host launcher (`npm run host`) for 3jsAim: Tactical Strike.
 * Starts the authoritative WebSocket LAN server (with UDP LAN discovery enabled)
 * alongside the Vite dev server on `--host`, prints shareable LAN/mDNS invite URLs,
 * and tears down both processes cleanly on SIGINT/SIGTERM.
 */

import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

import { DISCOVERY_MULTICAST, DISCOVERY_PORT, getLocalHostname } from '../server/lan-discovery.js';
import { createLanServer } from '../server/lan-server.js';

const DEFAULT_WS_PORT = 8085;
const DEFAULT_WEB_PORT = 3000;

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, '..');

function resolvePort(raw, fallback) {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 && n <= 65535 ? n : fallback;
}

function resolveViteCommand() {
  const binName = process.platform === 'win32' ? 'vite.cmd' : 'vite';
  const localVite = path.join(repoRoot, 'node_modules', '.bin', binName);
  if (fs.existsSync(localVite)) {
    return { command: localVite, argsPrefix: [] };
  }
  const npxCmd = process.platform === 'win32' ? 'npx.cmd' : 'npx';
  return { command: npxCmd, argsPrefix: ['vite'] };
}

function startHost() {
  const wsPort = resolvePort(process.env.PORT, DEFAULT_WS_PORT);
  const webPort = resolvePort(process.env.CLIENT_PORT || process.env.WEB_PORT, DEFAULT_WEB_PORT);
  const discoveryPort = resolvePort(process.env.DISCOVERY_PORT, DISCOVERY_PORT);

  const lanServer = createLanServer({
    port: wsPort,
    clientPort: webPort,
    enableDiscovery: true,
    discoveryPort,
  });

  let viteProc = null;
  let shuttingDown = false;

  const shutdown = (exitCode = 0) => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;

    if (viteProc && !viteProc.killed) {
      try {
        viteProc.kill('SIGTERM');
      } catch {
        // ignore
      }
    }

    for (const client of lanServer.clients.values()) {
      client.socket?.destroy();
    }
    lanServer.closeAllConnections?.();

    const forceTimer = setTimeout(() => {
      process.exit(exitCode);
    }, 1500);
    forceTimer.unref?.();

    try {
      lanServer.close(() => {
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

  lanServer.on('error', (err) => {
    console.error(`[LAN Host] Failed to bind LAN server on port ${wsPort}: ${err.message}`);
    shutdown(1);
  });

  lanServer.listen(wsPort, '0.0.0.0', async () => {
    const info = lanServer.getInfo();
    const hostnameLocal = getLocalHostname();
    const portPart = webPort === 80 ? '' : `:${webPort}`;
    const localUrl = `http://localhost${portPart}`;
    const dotLocalUrl = `http://${hostnameLocal}${portPart}`;
    const inviteUrl = `http://${info.primaryIp}${portPart}/?lan=${encodeURIComponent(info.wsUrl)}`;

    const discoveryStatus = await lanServer.discoveryReady;
    const discoverySummary = discoveryStatus?.port
      ? `Active (UDP ${discoveryStatus.port} + multicast ${DISCOVERY_MULTICAST})`
      : `Degraded (${discoveryStatus?.error?.message || 'UDP bind unavailable'} — Invite URL still works)`;

    // eslint-disable-next-line no-console
    console.log('\n====================================================================');
    // eslint-disable-next-line no-console
    console.log(' 3jsAim: Tactical Strike — LAN Host & Game Server');
    // eslint-disable-next-line no-console
    console.log('--------------------------------------------------------------------');
    // eslint-disable-next-line no-console
    console.log(` Local URL     : ${localUrl}`);
    // eslint-disable-next-line no-console
    console.log(` LAN Invite URL: ${inviteUrl}`);
    // eslint-disable-next-line no-console
    console.log(` .local URL    : ${dotLocalUrl}`);
    // eslint-disable-next-line no-console
    console.log(` LAN WS Server : ${info.wsUrl} (local: ${info.localWsUrl})`);
    for (const ip of info.ips) {
      if (ip !== info.primaryIp) {
        // eslint-disable-next-line no-console
        console.log(` Alt Wi-Fi WS  : ws://${ip}:${info.port}`);
      }
    }
    // eslint-disable-next-line no-console
    console.log(` UDP Discovery : ${discoverySummary}`);
    // eslint-disable-next-line no-console
    console.log('====================================================================\n');

    const { command, argsPrefix } = resolveViteCommand();
    viteProc = spawn(command, [...argsPrefix, '--port', String(webPort), '--host'], {
      cwd: repoRoot,
      stdio: 'inherit',
      env: process.env,
    });

    viteProc.on('error', (err) => {
      console.error(`[LAN Host] Failed to launch Vite dev server: ${err.message}`);
      shutdown(1);
    });

    viteProc.on('exit', (code) => {
      if (!shuttingDown) {
        shutdown(typeof code === 'number' ? code : 0);
      }
    });
  });
}

startHost();
