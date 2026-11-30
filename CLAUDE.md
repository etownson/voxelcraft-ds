# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

The project's instructions live in `AGENTS.md` and apply here in full: the
layout, the architecture, the checks, the snapshot guard, the save rules and
the commit style. This file only adds what is specific to Claude Code.

@AGENTS.md

## Claude Code specifics

- `./tools/check-syntax.sh` fails inside the Claude Code sandbox ("Operation
  not permitted"); run it with the sandbox disabled.
- `.claude/launch.json` defines the dev server for the preview pane
  (`voxelcraft` on 8010, `voxelcraft-8000` on 8000, `voxelcraft-scratch` on
  8020). If the port is already taken by this repo's own server, navigate the
  pane to it instead of starting another. Run the snapshot guard on the scratch
  server: its save is throwaway, so `wipeSave()` there never touches a real one.
- The preview pane keeps its own localStorage per port. Before running the
  snapshot guard there, check for a save under `SAVE_KEY` (from `src/save.js`) and back
  it up if it matters.
- Keep the game muted in any preview-pane tab you drive. Once the game has
  booted on a port, call `window.__voxelcraft.setMuted(true)`. The mute is
  stored in that port's localStorage (`voxelcraft:audio:v1:muted`), so later
  reloads and `wipeSave()` keep it, but a port you haven't used yet starts
  with sound on: check `window.__voxelcraft.audio().muted` before you begin.
  Unmute with `setMuted(false)` only when the check is about sound itself (a
  new or changed sound, the music, the voice limit), and mute again as soon as
  it is done. Muting changes nothing that the snapshot guard, the save check
  or the pace estimate compares.
