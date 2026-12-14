# 3jsAim: Tactical Strike

A 3D tactical first-person shooter running natively in the browser on WebGL2 and Three.js, paired with a zero-dependency Node.js LAN and 24/7 dedicated server stack.

Everything in the game (21 weapons, animated first-person and third-person views, operator models, maps, PBR textures, particle effects, and spatial audio) is generated procedurally in code with no external 3D asset packs. The original Canvas 2D `3jsAim` trainer is still intact at [classic.html](./classic.html).

![3jsAim: Tactical Strike combat on Sandstorm](docs/media/hero-combat.png)

## Previews

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/media/gameplay-weapons.gif" alt="Apex .338 bolt-action shell ejection and Korsak-47 reload" width="100%" />
      <br />
      <sub>Apex .338 bolt cycle and brass shell ejection, followed by a Korsak-47 burst and reload on Kasbah.</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/media/gameplay-tactical.gif" alt="5v5 engagement through Sandstorm Mid Doors" width="100%" />
      <br />
      <sub>Counter-strafing and wallbang firefights through Sandstorm Mid Doors.</sub>
    </td>
  </tr>
</table>

## Maps

| Sandstorm | Sunstone | Kasbah |
| :---: | :---: | :---: |
| ![Sandstorm](docs/media/map-sandstorm.png) | ![Sunstone](docs/media/map-sunstone.png) | ![Kasbah](docs/media/map-kasbah.png) |
| 108 x 108 m desert arena with Long Doors, Pit, Catwalk, B Tunnels, and wallbangable Mid/B double doors. | 104 x 104 m mossy temple ruins with Sun Altar (A), Donut Shrine ring connector, Mid Plaza, and Jaguar Vault (B). | 108 x 108 m courtyard palace with A Ramp, Palace Balcony, Connector, Mid Window Nest, B Apartments, and Market. |

There is also **3jsAim Pro Yard** (a dedicated 3D aim range with floating flick orbs, obstacle-aware strafing bots, a resettable spray wall, and headshot-only toggle) and the original Canvas 2D version at [classic.html](./classic.html).

## How It's Built

### WebGL2 HDR Rendering (`src/cs/engine/`)

`PostProcessPipeline.js` runs a 7-stage GLSL ES 3.00 (`RawShaderMaterial`) pipeline with three runtime presets (**Ultra HDR**, **High HDR**, and a direct **Performance** bypass):

1. World geometry renders into a `HalfFloatType` HDR buffer with a hardware `DepthTexture`.
2. Half-resolution depth SSAO reconstructs view-space normals and samples 8 golden-angle Interleaved Gradient Noise taps, clamping occlusion in bright sunlit regions so highlights stay clean.
3. Quarter-resolution analytical volumetrics march 18 steps against map apertures and roof skylights for directional light shafts.
4. Bilateral depth-aware upsampling merges AO and volumetrics back to full resolution.
5. First-person viewmodels render into the HDR buffer after a depth clear so weapons never clip into walls or pick up world fog, while still feeding into bloom and tone mapping.
6. A 4-mip Karis-weighted 13-tap downsample and 9-tap tent upsample handle bloom without specular fireflies.
7. The final pass runs ACES RRT+ODT tone mapping, per-map split-tone grading, sun glare, Linear-to-sRGB conversion, and triangular dithering to avoid sky banding.

A few practical details that keep frame times flat:
- Dynamic lights (`EffectsManager.js`) come from a fixed pool of 4 `PointLight` instances allocated up front, and shaders precompile on map load. Keeping `NUM_POINT_LIGHTS` constant avoids WebGL shader-recompilation freezes when grenades or C4 detonate.
- Each map bakes a live `CubeCamera` PMREM reflection map on load so metallic receivers, sniper bolts, and optics reflect the current environment.
- Near-field directional shadows snap to shadow-map texel increments as the player moves to stop shadow-edge shimmer.
- A shared 512 x 512 4-channel seamless noise `DataTexture` drives world-space weathering, grime accumulation, height-exponential fog, and 2-triangle parallax interior windows.

### Procedural Models & Audio (`ViewmodelRenderer.js`, `SoldierModel.js`, `CSAudioEngine.js`)

Rather than shipping megabytes of `.glb` files or falling back to blocky primitives, every weapon and character mesh is assembled from contoured `ExtrudeGeometry`, `LatheGeometry`, `TubeGeometry`, and vertex-sculpted buffers (`0 BoxGeometry` across all viewmodels and operators).

All 21 weapons exist in both first-person (with staged magazine reloads, bolt-action/pump cycles, spinning ejected shells, and `F`-key inspect) and third-person (with 5 arm poses synced across bots and remote players). Gunshots, mechanical reloads, footsteps, C4 beeps, and announcer callouts are synthesized in the browser via the Web Audio API.

### Movement & Gunplay (`PlayerController.js`, `WeaponSystem.js`)

- Counter-strafing relies on high ground acceleration (`120 m/s²`) and firm friction (`10.5`), penalizing movement inaccuracy until velocity drops.
- Weapons follow deterministic spray tables with stance/velocity modifiers, zone damage multipliers (`4.0x` head, `1.25x` stomach, `1.0x` chest, `0.75x` limb), armor penetration, falloff, and wood/crate wallbang attenuation.
- Air-strafing bunny-hops use a `95 ms` landing jump buffer (`JUMP_BUFFER_WINDOW`) combined with `A`/`D` mouse strafing up to a `~360 u/s` cap. Holding `Space` does not auto-hop.
- Players and bots do not body-block horizontally, but you can jump onto a crouching teammate's head (`1.12 m`) and ride them smoothly up to `1.72 m` when they uncrouch to peek over walls. Crouch state syncs live over LAN.

### Zero-Dependency Multiplayer & Dedicated Server (`server/`)

The entire server side uses only Node.js built-ins (`http`, `crypto`, `dgram`, `os`, `fs`, `path`):

- **WebSocket & Lobby (`server/lan-server.js`)**: Custom RFC 6455 framing, authoritative lobby state, host migration, live team switching, Strict PvP (0 bots), Fill Teams (`1v1` to `5v5`), Custom Bots (`0` to `5`/side), and host-tunable match settings (map, mode, MR length, starting cash, freeze/round timers, friendly fire).
- **UDP LAN Discovery (`server/lan-discovery.js`)**: Because browsers cannot send raw UDP packets, the local Node process handles UDP broadcast and multicast (`239.255.77.77:41234`) and exposes `GET /api/lan/discover` to the client. Searching the local Wi-Fi takes under 300 ms and keeps working even when DHCP reassigns IPs.
- **24/7 Headless Dedicated Engine (`server/dedicated-engine.js`)**: Imports the same map colliders, bomb sites, waypoints, weapons, and match rules directly in Node (no DOM or Three.js) to run a 20 Hz 5v5 Bomb Defusal loop rotating **Sandstorm -> Sunstone -> Kasbah**. When humans join, teams auto-balance and replace an NPC; when they leave, an NPC backfills the slot.
- **Chat & Majority Voting (`server/vote-manager.js`)**: In-game All (`Y`), Team (`U`), and Command (`/`) chat supporting `/votemap`, `/votemode`, `/name`, `/yes` (`F5`), and `/no` (`F6`).
- **WAN Hardening (`server/wan-security.js`)**: Single-port serving of both `dist/` and WebSocket upgrades, constant-time SHA-256 access tokens (`crypto.timingSafeEqual`), proxy header awareness (`CF-Connecting-IP` / `X-Forwarded-For`) so local Wi-Fi connects without a token while WAN traffic enforces it, canonical symlink-safe static serving, and sliding-window rate limiting.

### Stack

| Area | Tools |
| --- | --- |
| Rendering & Shaders | Three.js `0.159`, custom GLSL ES 3.00 |
| Audio | Web Audio API |
| Client Build | Vite `5`, Terser |
| Multiplayer & Dedicated | Node.js `20+` stdlib only (`http`, `crypto`, `dgram`) |
| Tests & Tooling | Vitest `1` (59 files / 2,486 tests), Playwright, ESLint, Prettier, `tsc` |

<details>
<summary><strong>Repository layout</strong></summary>

```text
3jsAim/
├── index.html                  # 3D entry point, HUD, buy menu, and LAN lobby UI
├── classic.html                # Preserved original Canvas 2D edition
├── docs/media/                 # Screenshots and gameplay GIFs
├── scripts/
│   ├── host-lan.js             # Starts Vite (--host) + LAN WS + UDP discovery together
│   └── dedicated-server.js     # Single-port 24/7 dedicated server + optional WAN tunnel
├── server/
│   ├── lan-server.js           # RFC 6455 WebSocket server, lobby authority, /info & /lobby
│   ├── lan-discovery.js        # UDP broadcast/multicast discovery responder and scanner
│   ├── dedicated-engine.js     # Pure-Node 20 Hz 5v5 match and NPC backfill engine
│   ├── vote-manager.js         # Slash command parser and majority vote state machine
│   └── wan-security.js         # Token verification, safe static asset handler, rate limiter
├── src/cs/
│   ├── CSGame.js               # Main client loop, input, mode wiring, and network sync
│   ├── constants.js            # Physics, economy, C4, difficulty tiers, weapon finishes
│   ├── engine/                 # PostProcessPipeline, ViewmodelRenderer, WorldShaders, Effects, Textures
│   ├── entities/               # SoldierModel, BotAI, BombSystem, GrenadeManager, DroppedWeapons
│   ├── maps/                   # MapBuilder and map geometry/nav-graph definitions
│   ├── modes/                  # MatchManager, EconomySystem, AimRangeManager
│   ├── net/                    # LanClient state sync, remote bot puppets, discovery client
│   ├── player/                 # PlayerController (counter-strafing, b-hop, crouch-boost)
│   ├── weapons/                # WeaponCatalog (21 items) and WeaponSystem
│   ├── audio/                  # CSAudioEngine procedural Web Audio synthesizer
│   └── ui/                     # HUDManager, SVG WeaponIcons, styles.css
└── tests/                      # Vitest unit/integration suites and Playwright E2E tests
```

</details>

## Gameplay & Controls

Modes include **5v5 Bomb Defusal** (MR3/MR6/MR12, economy, C4 plant/defuse, halftime swap, spectator cycling + `K` fast-forward), **Team Deathmatch**, **Arms Race** (11-weapon ladder ending on the Talon Blade), **3jsAim Pro 3D Range**, and **Legacy 2D Classic**.

All 6 weapon finishes in the Armory are unlocked immediately with no XP gate, and your callsign can be changed before joining (Main Menu header), inside any lobby, from the Pause menu (`Esc`), or mid-match via `/name`.

<div align="center">
  <img src="docs/media/armory-finishes.png" alt="Armory weapon finishes and global Callsign bar" width="88%" />
</div>

### Controls

| Key | Action |
| --- | --- |
| `W A S D` | Move (stop or counter-strafe for full rifle accuracy) |
| `Shift` | Silent walk |
| `Ctrl` / `C` | Crouch (also lets teammates jump onto your head for a boost) |
| `Space` | Jump / timed bunny-hop (`95 ms` landing window) / cycle spectator |
| `LMB` / `RMB` | Fire or slash / scope, Viper-18 3-round burst toggle, or heavy stab |
| `1` - `5` / `Q` | Weapon slots / quick-switch |
| `B` / `F1` / `F2` | Buy menu / autobuy / rebuy |
| `Enter` / `F3` | Skip buy countdown after `1.5 s` grace |
| `E` / `G` | Plant, defuse, or pick up weapon / drop active weapon or C4 |
| `R` / `F` | Reload (resets spray wall in Range) / inspect weapon or spin Talon Blade |
| `Z` / `K` | Squad radio commands / fast-forward round while spectating |
| `Y` / `U` / `/` | In-game chat: All / Team / Slash command |
| `F5` / `F6` | Vote YES / NO on active map or mode vote |
| `H` / `M` | Range mode: headshot-only toggle / dummy movement toggle |
| `Tab` / `Esc` | Scoreboard / Pause menu (includes in-game callsign editor) |

Slash commands in chat: `/votemap <sandstorm|sunstone|kasbah|aimyard>`, `/votemode <comp|tdm|arms>`, `/name <callsign>` (or `/nick`), `/yes`, `/no`, `/maps`, `/modes`, `/status`, `/help`.

<details>
<summary><strong>Arsenal & economy reference (21 weapons and utility)</strong></summary>

| Category | Weapon | Side | Price | Base Dmg | Mag / Res | Notes |
| --- | --- | :---: | :---: | :---: | :---: | --- |
| Melee | Talon Blade | Both | Free | 40 / 65 / 180* | - | `280 u/s` sprint, `180` backstab, `F` spin |
| Pistols | Spectre-9S | CT | $200 | 35 | 12 / 24 | Suppressed Defender starter |
| | Viper-18 | T | $200 | 30 | 20 / 120 | `RMB` 3-round burst toggle |
| | Kestrel .40 | Both | $300 | 38 | 13 / 26 | High armor penetration (`64%`) |
| | Monarch .50 | Both | $700 | 53 | 7 / 35 | Heavy `.50` hand cannon, 1-tap headshot |
| SMGs | Wasp-9 | CT | $1,250 | 26 | 30 / 120 | 857 RPM, `$600` kill reward |
| | Rattler-10 | T | $1,050 | 29 | 30 / 100 | 800 RPM rush SMG, `$600` kill reward |
| | PDW-50 | Both | $2,350 | 26 | 50 / 100 | 50-round high-velocity PDW |
| Heavy | Breacher 12G | Both | $1,050 | 26 x 8 | 8 / 32 | Pump shotgun, `$900` kill reward |
| Rifles | Valkyrie-B | CT | $2,050 | 30 | 25 / 90 | Budget Defender automatic rifle |
| | Nomad-556 | T | $1,800 | 30 | 35 / 90 | 35-round budget Striker rifle |
| | Korsak-47 | T | $2,700 | 36 | 30 / 90 | 1-tap helmet headshot, T-shaped spray |
| | Sentinel-4 | CT | $3,100 | 33 | 30 / 90 | 666 RPM Defender rifle |
| | Phantom-4S | CT | $2,900 | 38 | 20 / 80 | Suppressed precision rifle, no tracers |
| Snipers | Ranger .308 | Both | $1,700 | 88 | 10 / 90 | Lightweight bolt-action, `230 u/s` |
| | Apex .338 | Both | $4,750 | 115 | 5 / 30 | 1-shot torso bolt-action, 2-stage zoom |
| Utility | Smoke Grenade | Both | $300 | - | 1 | 18 s cloud, blocks AI sight, kills fire |
| | Flashbang | Both | $200 | - | up to 2 | Directional blindness (turn away to dodge) |
| | HE Grenade | Both | $300 | 98 | 1 | Area blast damage |
| | Incendiary / Molotov | Both | $400 | 40 dps | 1 | 7 s fire area denial |
| Objective | Satchel C4 | T | Free | 420 max | 1 | `3.2 s` plant, `40 s` fuse, `24 m` blast |

<sub>*Talon Blade: 40 primary slash, 65 heavy stab (`RMB`), 180 backstab.</sub>

Starting cash is `$800` (cap `$16,000`, tunable in LAN lobbies). Gear: Tactical Vest (`$650`), Armor + Helmet (`$1,000` full / `$350` helmet), Defuse Kit (`$400`, cuts defusal from `10 s` to `5 s`). Round rewards: `$3,250` elimination/time, `$3,500` C4 explosion/defusal, `+$300` plant/defuse, `+$800` Striker post-plant loss bonus, and escalating loss bonus (`$1,400` to `$3,400`).

</details>

## Hosting & Server Setup

Friends joining your game do not need Node.js, Git, or any local files. They just open your LAN or WAN URL in a desktop browser.

### Home Wi-Fi Hosted Lobby

Start both the Vite web server (`:3000`) and the WebSocket + UDP discovery server (`:8085`) in one command:

```bash
npm run host
```

Open the **LAN Multiplayer** tab and click **Host LAN Lobby**. Anyone else on the same Wi-Fi can either open the copied invite link (`http://<host-ip>:3000/?lan=...`), bookmark `http://<host-name>.local:3000`, or click **Search LAN** if running locally.

<div align="center">
  <img src="docs/media/lan-lobby.png" alt="Shared LAN Lobby with match settings and team rosters" width="88%" />
</div>

Inside the lobby, the host tunes mode, map, bot rules (**Strict PvP**, **Fill Teams**, or **Custom Bots**), match length, cash, timers, and friendly fire live. Clients pick Defenders, Strikers, or Spectate and click **Ready** before the host launches the synced 3-2-1 countdown.

*(If you only want the standalone WebSocket server without Vite, run `npm run server`.)*

### Always-On 24/7 Dedicated Server

To run a headless 5v5 server on a home box or Mac mini (no browser needed on the host):

```bash
npm run build
npm run dedicated
```

This serves the built `dist/` client and WebSocket on a single port (`8085` by default) plus UDP discovery (`41234`), rotating **Sandstorm -> Sunstone -> Kasbah** continuously with automatic bot backfill as players join or leave.

Custom options:

```bash
node scripts/dedicated-server.js \
  --port=8085 \
  --name="Tactical Strike 24/7" \
  --mr=6 \
  --difficulty=regular \
  --maps=de_dustline,de_temple,de_mirage
```

### Playing Over WAN (No Port Forwarding)

```bash
# Built-in Cloudflare Quick Tunnel (requires: brew install cloudflared)
npm run dedicated:wan

# Or Tailscale Funnel
node scripts/dedicated-server.js --wan=tailscale

# Or behind your own HTTPS reverse proxy with a fixed token
PUBLIC_URL=https://play.example.com SERVER_TOKEN=your-secret-token npm run dedicated
```

Local Wi-Fi devices connect without a token and can click **Copy WAN** in **Search LAN** (or inside the lobby) to grab the signed `https://.../?autojoin=1&token=...` link. Remote WAN traffic must present that token.

<details>
<summary><strong>macOS launchd auto-start plist (optional)</strong></summary>

Save as `~/Library/LaunchAgents/com.3jsaim.dedicated.plist` (add `<string>--wan=cloudflare</string>` inside `ProgramArguments` if you want a WAN tunnel on boot):

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>com.3jsaim.dedicated</string>
  <key>WorkingDirectory</key>
  <string>/path/to/3jsAim</string>
  <key>ProgramArguments</key>
  <array>
    <string>/opt/homebrew/bin/node</string>
    <string>scripts/dedicated-server.js</string>
    <string>--port=8085</string>
    <string>--name=Tactical Strike 24/7</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>StandardOutPath</key>
  <string>/tmp/3jsaim-dedicated.log</string>
  <key>StandardErrorPath</key>
  <string>/tmp/3jsaim-dedicated.err.log</string>
</dict>
</plist>
```

Then build and load it:

```bash
npm run build
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.3jsaim.dedicated.plist
```

</details>

## Development

Requires **Node.js 20+**, **npm 10+**, and a desktop browser with WebGL2.

```bash
git clone https://github.com/tbassignana/3jsAim.git
cd 3jsAim
npm install
npm run dev
```

Visit `http://localhost:3000`.

### Scripts

| Script | Purpose |
| --- | --- |
| `npm run dev` | Vite dev server on `http://localhost:3000` |
| `npm run host` | Vite (`--host`) + LAN WebSocket + UDP discovery |
| `npm run server` | Standalone WebSocket LAN server on port `8085` |
| `npm run dedicated` | Single-port headless 24/7 5v5 server (`dist/` + WS + UDP) |
| `npm run dedicated:wan` | Dedicated server + Cloudflare Quick Tunnel + token auth |
| `npm run build` | Production build (`index.html` + `classic.html`) into `dist/` |
| `npm run preview` | Preview the built bundle locally |
| `npm test` | Run all Vitest unit and integration suites (59 files / 2,486 tests) |
| `npm run test:watch` | Vitest watch mode |
| `npm run test:coverage` | Vitest with V8 coverage |
| `npm run test:e2e` | Playwright browser suite |
| `npm run lint` / `lint:fix` | ESLint on `src/` and `tests/` |
| `npm run format` / `format:check` | Prettier on `src/` and `tests/` |
| `npm run typecheck` | TypeScript check (`tsc --noEmit`) |

GitHub Actions ([.github/workflows/ci.yml](./.github/workflows/ci.yml)) runs ESLint, Prettier checks, Vitest with coverage, Playwright E2E, and production Vite builds on pushes and pull requests.

## Credits & License

Built by **MBassignana** ([GitHub](https://github.com/Mbassignana/)) and **TBassignana** ([GitHub](https://github.com/tbassignana)). Released under the [MIT License](./LICENSE).
