<div align="center">

<img src="public/assets/tracks/frontier.jpg" alt="APEX ZERO GP — Lunar Wasteland GP banner" width="100%" />

# APEX ZERO GP

**Browser-based 3D endurance racing across 7 massive 10× off-world & desert circuits (`28.6–56.6 km`) built with Three.js r188, React 19, TypeScript, and Vite.**

[![Three.js](https://img.shields.io/badge/Three.js-r188-000000?style=for-the-badge&logo=threedotjs&logoColor=white)](https://threejs.org/)
[![React](https://img.shields.io/badge/React-19-149ECA?style=for-the-badge&logo=react&logoColor=white)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-7.0-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Vite](https://img.shields.io/badge/Vite-8.3-646CFF?style=for-the-badge&logo=vite&logoColor=white)](https://vite.dev/)
[![Tests](https://img.shields.io/badge/Tests-78%20passing-22C55E?style=for-the-badge&logo=node.js&logoColor=white)](#verification--tests)
[![Multiplayer](https://img.shields.io/badge/Multiplayer-PeerJS%20WebRTC-F97316?style=for-the-badge)](#multiplayer)

[Worlds & Circuits](#-7-worlds--10-endurance-circuits) · [Features](#-key-features) · [Vehicles & AI](#-playable-vehicles--ai-rivals) · [Controls](#-controls) · [Quick Start](#-quick-start) · [Architecture](#-architecture)

</div>

---

## Overview

**APEX ZERO GP** (*Lunar Wasteland GP*) is a high-speed arcade-sim racing game that runs straight in the browser with WebGL2 PBR rendering, Web Worker terrain/texture generation, 7-speed manual/automatic shifting, streamed **2 km biome-themed landmarks**, and peer-to-peer **1v1 / 1v6 online multiplayer**.

Every circuit is built at **literal 10× endurance scale** (`1-lap` Grand Prix defaults) with wide unobstructed road corridors, banked bowls, canyon pinches, clearable low-G/desert jumps, and a brand-new set-piece landmark every `2,000 m`.

---

## 🌍 7 Worlds & 10× Endurance Circuits

<table>
  <tr>
    <td width="33%" align="center">
      <img src="public/assets/tracks/crater_circuit.jpg" alt="Crater Circuit" width="100%" /><br/>
      <strong>Crater Circuit</strong><br/>
      <code>MOON · 28.7 KM · 18° · 25m</code>
    </td>
    <td width="33%" align="center">
      <img src="public/assets/tracks/mare_canyon.jpg" alt="Mare Canyon" width="100%" /><br/>
      <strong>Mare Canyon</strong><br/>
      <code>MOON · 31.3 KM · 21° · 32m</code>
    </td>
    <td width="33%" align="center">
      <img src="public/assets/tracks/tycho_ridge.jpg" alt="Tycho Ridge" width="100%" /><br/>
      <strong>Tycho Ridge</strong><br/>
      <code>MOON · 30.5 KM · 18° · 47m</code>
    </td>
  </tr>
  <tr>
    <td width="33%" align="center">
      <img src="public/assets/tracks/mars_dustbowl.jpg" alt="Red Dustbowl" width="100%" /><br/>
      <strong>Red Dustbowl</strong><br/>
      <code>MARS · 32.6 KM · 21° · 39m</code>
    </td>
    <td width="33%" align="center">
      <img src="public/assets/tracks/europa_ice.jpg" alt="Europa Rift" width="100%" /><br/>
      <strong>Europa Rift</strong><br/>
      <code>EUROPA · 31.4 KM · 19° · 35m</code>
    </td>
    <td width="33%" align="center">
      <img src="public/assets/tracks/mdx.jpg" alt="Canyon Apex Circuit" width="100%" /><br/>
      <strong>Canyon Apex Circuit</strong><br/>
      <code>MEXICO · 28.6 KM · 18° · 28m</code>
    </td>
  </tr>
</table>

<p align="center">
  <img src="public/assets/tracks/frontier.jpg" alt="The Last Frontier" width="60%" /><br/>
  <strong>The Last Frontier</strong> — <code>FRONTIER · 56.6 KM · 21° · 46m</code><br/>
  <sub>Alkali Oasis stream crossing · Burning Refinery · Interior Bunker Tunnel · Black Canyon ruin bridge · Scrapyard Leap · Helipad Depot &amp; Radar Array</sub>
</p>

| Circuit | Environment | Length | Max Bank | Climb | Difficulty | Signature Features |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| **Crater Circuit** | Lunar Highlands | `28.7 KM` | `18°` | `25 m` | Balanced | Scrap colony start, basalt crater bowl, Bone Pass, The Jump |
| **Mare Canyon** | Volcanic Mare | `31.3 KM` | `21°` | `32 m` | Technical | Obsidian switchbacks, volcanic vents, oxide S-gorge, Abyss Leap |
| **Tycho Ridge** | Silver Alpine | `30.5 KM` | `18°` | `47 m` | Airborne | High-altitude alpine climbs, ejecta spine, Crater Vault |
| **Red Dustbowl** | Mars | `32.6 KM` | `21°` | `39 m` | Extreme | Terracotta haze, Phobos & Deimos sky, dust cyclones, Valles Leap |
| **Europa Rift** | Europa Ice | `31.4 KM` | `19°` | `35 m` | Technical | Glacial plains, cryo geysers, Jupiter horizon, Geyser Vault |
| **Canyon Apex** (`mdx`) | Mexico Canyon | `28.6 KM` | `18°` | `28 m` | Balanced | Sandstone cliffs, shallow river ford, festival gantry, hot-air balloons |
| **The Last Frontier** | Scarred Wasteland | `56.6 KM` | `21°` | `46 m` | Extreme | 28 streamed sectors, bunker tunnel, oasis crossing, infield rally trail |

---

## ✨ Key Features

### Streamed 2 km Sector Landmarks
- **New themed landmark every `2,000 m`** (`14–16` sectors per standard circuit, **`28` sectors** on *The Last Frontier*) with zero consecutive repeats.
- **13 biome-themed archetypes:** glowing overhead milepost portals (`02 KM`, `04 KM`, ...), solar farms, animated wind-turbine ridges, fuel refineries, tanker convoy wrecks, scrapyard watch towers, natural rock arches, ruined suspension bridges, geodesic colonies, GLSL thermal/cryo/dust vents, rotating radar arrays, monolith gorges, and festival outposts.
- **Distance-hysteresis streaming (`2,650 m` enter / `3,250 m` exit)** keeps only the nearest `2–3` sectors active so distant sectors cost zero draw calls and zero CPU updates.
- **Continuous kilometer vista fillers** in batched GPU `InstancedMesh` draws: flanking spires/mesas/ice crystals, alternating **500 m amber milepost beacons**, and roadside cargo relays — strictly kept outside the clean road corridor (`halfWidth + 13.5 m`).

### Rendering & Visual Pipeline
- **Three.js r188 / WebGL2** with custom GLSL shaders, procedural HDRI skies per world (obsidian lunar vacuum + Earthshine, dusty Martian Rayleigh/Mie, icy Europa + Jupiter, Mexico desert sunset, Frontier dunes).
- **16-tap Vogel-disk soft shadows**, cascaded shadow maps (CSM), **dual-lobe chromatic subsurface scattering**, water caustics + planar reflections on river crossings, micro-glint regolith, and subtle ACES filmic bloom/grading.
- **PBR Vehicle Wear:** customizable paint, rust patina, mud tires, and clearcoat gloss synced to each planet's mud/dust palette.
- **6 Graphics Presets** (`Smooth`, `Low`, `Medium`, `High`, `Ultra`, `Extreme`) + `Auto` hardware detection (`software`/`integrated` GPU safe defaults), resolution scaling, frame-boost pacing modes, and adaptive DPR capping.

### Performance & Zero-Stuck-Frame Engineering
- **Off-main-thread Web Worker pools** (`geometryGenWorker.ts`, `textureGenWorker.ts`) build heightmaps, canyon floors, and seamless PBR textures asynchronously.
- **Persistent IndexedDB texture cache** (`indexedDbTextureCache.ts`) eliminates repeat generation on reload.
- **Terrain occlusion culling**, spatial grid surface lookup (`O(1)`-amortized, verified identical to brute force), mesh attribute quantization, and zero-GC hot loops.

### Driving Feel & Audio
- **7-speed gearbox** with automatic mode, hysteresis, **manual `Q`/`E` shifting**, shift LEDs, and **PERFECT SHIFT** surge bonus.
- Drift physics with natural brake-to-drift entry, sequential drift-tier mini-turbo boosts, slipstream drafting, supersonic speed feedback, airborne pitch control, curb rumble, and automatic anti-stuck watchdog.
- **Procedural Web Audio helmet engine** (`helmetAudio.ts`): RPM-reactive engine & supercharger whine, supersonic cutoff lift, vacuum drop-off while airborne, metal chassis rattle scaled by damage/terrain, final-lap war drums, and rival proximity static.
- **5-tab Horizon-style UI:** `Campaign`, `Garage`, `Explore` (free roam), `Online`, and `Settings`, with GPU-composited transitions, dynamic PI badge, persisted credits/level, and mobile touch controls.

---

## 🚗 Playable Vehicles & AI Rivals

### Garage (9 Drivable 3D GLB Vehicles)
| Category | Vehicles |
| :--- | :--- |
| **Wasteland Fleet** *(tintable)* | `WAR RIG #07` · `THE RAMMER #13` · `THE BLOCKER #44` (6×6 Rig) · `NITRO ADDICT #88` · `CLEAN KILLER #01` · `THE WILDCARD #69` |
| **Garage Icons** | `MAZDA RX-7` · `VEILSIDE RX-7` · `MADMAX INTERCEPTOR` |

**6 Paint Finishes:** Oxide Rust · Candy Crimson · Cobalt Pearl · Olive Tactical · Bone Dust · Obsidian Iron — plus live rust, mud, and clearcoat gloss sliders.

### 5 AI Rival Archetypes (3 Difficulties: `ROOKIE` · `PRO` · `WARLORD`)
- **THE RAMMER (`#13`)** — high aggression, snaps into revenge pursuit on contact.
- **THE BLOCKER (`#44`)** — armored tanker that actively mirrors faster rivals to shut down overtakes.
- **NITRO ADDICT (`#88`)** — late-braking dune racer burning boost aggressively on straights.
- **CLEAN KILLER (`#01`)** — precision apex hunter with minimal mistakes.
- **THE WILDCARD (`#69`)** — erratic twin-engine hunter taking unpredictable lines.

---

## 🎮 Controls

| Action | Key / Input |
| :--- | :--- |
| Drive / Steer | `W` `A` `S` `D` or Arrow Keys (plus Gamepad & Touch) |
| Drift / Power Slide | `Shift` |
| Nitro Boost | `Space` |
| Shift Down / Up | `Q` / `E` |
| Toggle Auto / Manual | `G` |
| World Map / Minimap | `Tab` |
| Reset to Track | `R` |
| Cycle Camera | `C` *(Chase Close · Chase Wide · Hood Blower)* |
| Pause | `P` |

---

## 🌐 Multiplayer

Create or join **1v1 Duel** or **1v6 Showdown** rooms powered by **PeerJS WebRTC** (`src/multiplayer/roomManager.ts`) with:
- 6-character uppercase room codes
- Host/guest clock-offset synchronization so every racer launches on the same countdown
- Compact interpolated state snapshots (`NetworkController.ts`) supporting yaw wrapping across `±π`

---

## 🚀 Quick Start

**Prerequisites:** Node.js 20+ and npm.

```bash
# 1. Clone the repository
git clone https://github.com/Yashrajdesai99/Lunar-Wasteland-GP.git
cd Lunar-Wasteland-GP

# 2. Install dependencies
npm install

# 3. Start the local dev server (http://localhost:3000)
npm run dev
```

### Scripts

| Command | Description |
| :--- | :--- |
| `npm run dev` | Start Vite dev server on port `3000` (`--host=0.0.0.0`) |
| `npm run lint` | Type-check the codebase with `tsc --noEmit` |
| `npm run test` | Run all **78** unit tests via `tsx --test "src/**/*.test.ts"` |
| `npm run build` | Build production bundles into `dist/` |
| `npm run preview` | Preview the production build locally |
| `npm run clean` | Remove `dist/` and temporary build output |

No API keys or environment variables are required to run locally.

---

## 🏗 Architecture

```mermaid
flowchart LR
  UI["React 19 HUD & 5-Tab Menus<br/>(src/hud/, src/App.tsx)"] --> ENG["LunarGameEngine<br/>(src/engine/gameEngine.ts)"]
  ENG --> TRK["CraterCircuit 10× Splines<br/>(src/track/circuit.ts)"]
  ENG --> PHY["PlayerVehiclePhysics<br/>(src/vehicle/playerPhysics.ts)"]
  ENG --> AI["BotController / NetworkController<br/>(src/opponents/, src/multiplayer/)"]
  ENG --> AUD["HelmetAudioEngine<br/>(src/audio/helmetAudio.ts)"]
  ENG --> WLD["World Builders<br/>(worldBuilder · mdx · frontier)"]
  WLD --> SEC["2 km Sector Streaming<br/>(src/visuals/sectorLandmarks.ts)"]
  WLD --> WRK["Web Worker Pools & IDB Cache<br/>(geometry · texture · cache)"]
```

### Directory Structure

```text
├── public/
│   ├── assets/tracks/        # Circuit preview artwork used in menus & README
│   ├── models/               # Drivable GLB vehicles & reusable hero landmark GLBs
│   └── textures/             # World PBR texture packs
├── src/
│   ├── audio/                # Procedural Web Audio engine & unit tests
│   ├── engine/               # Main Three.js loop, camera, CSM, transitions, MP sync
│   ├── game/                 # Types, presets, storage, race state & checkpoint logic
│   ├── hud/                  # Horizon-style menus, garage, explore, settings, racing HUD
│   ├── multiplayer/          # PeerJS room manager, clock sync & compact net state
│   ├── opponents/            # AI rival controllers & network interpolation
│   ├── track/                # 10× circuit math, spatial grid, mesh raycaster & tests
│   ├── vehicle/              # Vehicle physics, 7-speed gearbox, GLB adapter & builders
│   └── visuals/              # World builders, 2 km sector landmarks, shaders, workers, cache
└── package.json
```

---

## ✅ Verification & Tests

Automated checks run via Node's native test runner with `tsx`:

```bash
npm run lint && npm run test && npm run build
```

Test coverage (`78` tests) spans:
- **Tracks & Off-Roading:** 10× loop lengths, 8 ordered checkpoints, banked bowls, jump trenches, localized river crossings, spatial grid vs brute-force parity, solid collider blocking, and world boundary clamping.
- **2 km Streamed Landmarks:** exact `2,000 m` spacing, sector counts across all 7 maps, zero consecutive archetype repeats, and road clearance invariants.
- **Physics & AI:** 7-speed gearbox hysteresis, manual `Q`/`E` shifting & perfect-shift bonuses, brake-to-drift, drift-tier mini-turbo, slipstream drafting, NaN/anti-stuck recovery, suspension raycasting, difficulty scaling, ramming/blocking/rubber-banding.
- **Visuals, Audio & Net:** HDRI sky radiance, 16-tap Vogel shadow shader patch, dual-lobe SSS profiles, PBR car materials, bloom/grading, quality presets/DPR caps, procedural audio cues, room codes, clock sync, and yaw wrap interpolation.

---

## 🌐 Deployment

The project builds cleanly as a static Vite app (`dist/`). Deploy with any static host (Vercel, Netlify, Cloudflare Pages, or GitHub Pages):

```bash
npm run build
# Upload dist/ or run your host's CLI (e.g. `vercel --prod`)
```

---

## 🤝 Contributing

1. Fork the repo and create a feature branch.
2. Run `npm run lint`, `npm run test`, and `npm run build` before opening a PR.
3. Keep hot per-frame paths allocation-free and preserve road clearance margins (`halfWidth + 13.5 m` for ground props).

---

<div align="center">

Built with **Three.js r188**, **React 19**, **TypeScript**, and **Vite** · [Yashrajdesai99/Lunar-Wasteland-GP](https://github.com/Yashrajdesai99/Lunar-Wasteland-GP)

</div>
