# Changelog

All notable changes to Boxhand. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
Versions are the tags `v<version>`; changes before 0.1.0 are named by date.

## [Unreleased]

### Added

- Boxhand is licensed under the MIT license.

## [0.4.0] - 2026-12-27

Needs tsbox 0.10.1 (`github.com/rif223/tsbox v0.10.1`); works with tsboxd 0.7 or newer.

### Added

- **JavaScript runtimes (tsbox 0.10):** if the daemon allows a choice (`tsbox daemon --allow-runtime v8,quickjs,deno`),
  "Run script" and the settings of a project's box offer the runtime; without one the box gets the daemon's default.
  The box window shows the runtime of a running box, the environments page the runtimes of the image. A remote
  environment needs Boxhand-Agent 0.4.0 to run a single script with a chosen runtime.

### Changed

- The examples no longer use `Deno.*`, so they run with every runtime (also `v8`, the default of new images).
- The `tsbox` CLI that Boxhand calls (`--tsbox`) should have the version of the daemon: runtimes need 0.10.

## [0.3.0] - 2026-12-10

Needs tsbox 0.9.0 (`github.com/rif223/tsbox v0.9.0`); works with tsboxd 0.7 or newer.

### Fixed

- **Edited files take effect again with tsbox 0.9:** tsboxd 0.9 builds a box from the snapshot of its scripts'
  folder that a client uploaded (build contexts), not from the files. Updating, starting and restarting a box
  (also from schedules) now uploads the folder again first, like the tsbox CLI, so files edited in the box window
  are built. Against an older tsboxd nothing changes.

### Changed

- With a system daemon of tsbox 0.9, the `tsbox` CLI that Boxhand calls (`--tsbox`) has to be 0.9 too: an older
  CLI sends scripts by path, which that daemon refuses. The system daemon of tsbox 0.8+ also refuses the `dev`
  driver; Boxhand offers only the drivers the daemon reports as available.

## [0.2.0] - 2026-11-29

### Added

- **Every box its own folder, like a service of docker compose:** "Open files" in the box window shows only
  the folder of that box (the common directory of its entry files, e.g. `web/` with `main.ts` and `lib/…`) as a
  file tree with editor, the entry file opened first: view, edit and create the files the script imports, then
  update the box to build it again. Boxes of a project in Boxhand go through the project files (with history);
  others through `GET /api/boxes/{name}/files` and `GET`/`PUT /api/boxes/{name}/file` (admins only). Before, only
  the entry file could be opened.

### Changed

- New projects from templates and the example projects put every box in its own folder (`<box>/main.ts`, or
  `<box>/<script>.ts` for boxes with several scripts) instead of one shared `src/` folder.

## [0.1.0] - 2026-11-29

Needs tsbox 0.7.0 (`github.com/rif223/tsbox v0.7.0`).

### Added

- **Health checks (tsbox 0.5+):** health per script in the box window with "Check now"
  (`POST /api/boxes/{name}/health`), a health column and badge in the box tables, unhealthy boxes count as
  degraded on the dashboard. Health checks can be set in "Run script" and changed for a box (interval, timeout,
  retries, start period, restart when unhealthy).
- **Network page:** the gateway of tsboxd, the exposed boxes with their endpoints and URLs (copy), and the
  websites each box may reach (`GET /api/network`, also for remote environments).
- **Exposed boxes (tsbox 0.7):** "Reachable through the gateway" in "Run script" (`tsbox run --expose`) and a
  switch for incoming HTTP next to the outgoing websites of a box (`"expose"` in `tsbox.json`); the paths of a
  box (`/<box>/`, `/<box>/<endpoint>/`) show in the box window and in a Route column of the projects table.

### Changed

- The projects table follows Dockhand: columns Box, Driver, State, Health, Uptime, Restarts, CPU, RAM, Trend,
  Scripts and Route, written out without horizontal scrolling; columns that do not fit are hidden.
- CPU and RAM are shown as rings, as on the dashboard.
- The actions of a box (stop, restart, …) are always visible, not only on hover.

## 2026-11-28

### Changed

- Support tsbox 0.4.1.
- README in English.

## 2026-11-23

### Added

- First version of Boxhand.
