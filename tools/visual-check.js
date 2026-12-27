/*
 * Fixed visual smoke-test viewpoints for browser verification.
 *
 * Loads a helper onto `window.__visualCheck` so a browser driver (or developer
 * console) can step through the lighting and rendering regimes that code review
 * and noon-spawn checks miss: daytime terrain, sunset, night, a sealed torchlit
 * cave (with stone, dirt, cobble, ores, water and a long tunnel), an unlit dark
 * cave, Classic graphics comparison, and surface flora/dyed wool.
 *
 * Run on a scratch port (e.g. `node tools/dev-server.mjs 8020`) so edits made
 * to carve the test cave never touch a real save:
 *
 *   const vc = await fetch('tools/visual-check.js', { cache: 'reload' })
 *     .then(r => r.text()).then(eval);
 *   await vc.show('cave-torch');
 */
(async function () {
  var v = window.__voxelcraft;
  if (!v) throw new Error('window.__voxelcraft is not ready');
  var settings = await import('/src/settings.js');

  var SCENES = [
    'noon',
    'sunset',
    'night',
    'cave-torch',
    'cave-dark',
    'cave-classic',
    'flora-wool'
  ];

  // Cave chamber coordinates: deep underground (y = 20..25), well below sea
  // level and sky-light reach, with a 32-block tunnel extending along -Z so any
  // underground valley-mist or sky-fog leak is immediately obvious.
  var CAVE_X = 40;
  var CAVE_Y = 20;
  var CAVE_Z = 40;
  var caveBuilt = false;
  var showcaseBuilt = false;

  function bootCommon() {
    v.setMuted(true);
    v.start();
    if (v.intro()) v.skipIntro();
    v.clearMobs();
    v.setTimeScale(0);
  }

  function flushAll() {
    v.flushChunks();
    v.flushLight();
    v.flushChunks();
    v.flushLight();
  }

  function nextFrame() {
    return new Promise(function (resolve) {
      requestAnimationFrame(function () {
        requestAnimationFrame(resolve);
      });
    });
  }

  function surfaceGroundY(x, z) {
    var col = v.sampleColumn(x, z);
    for (var y = Math.min(94, col.height + 6); y >= 1; y--) {
      var id = v.getBlock(x, y, z);
      var info = v.blockInfo(id);
      if (info && info.solid) return y;
    }
    return col.height;
  }

  function buildCaveChamber() {
    if (caveBuilt) return;
    // Teleport near the cave first so chunks exist before editing.
    v.teleport(CAVE_X + 0.5, CAVE_Y + 1, CAVE_Z + 0.5);
    flushAll();

    // Solid stone shell around the main room (x: -4..4, y: -1..6, z: -34..4)
    // so no stray cave opening lets sky light bleed in.
    for (var dz = -34; dz <= 4; dz++) {
      var halfW = dz < -6 ? 2 : 4;
      var ceilY = dz < -6 ? 4 : 5;
      for (var dy = -1; dy <= ceilY + 1; dy++) {
        for (var dx = -halfW - 1; dx <= halfW + 1; dx++) {
          var isShell =
            dx === -halfW - 1 || dx === halfW + 1 ||
            dy === -1 || dy === ceilY + 1 ||
            dz === -34 || dz === 4;
          v.setBlock(CAVE_X + dx, CAVE_Y + dy, CAVE_Z + dz, isShell ? 'stone' : 'air');
        }
      }
    }

    // Reference materials inside the room: dirt block on a stone ledge,
    // cobblestone, coal/iron/diamond ores, and a shallow water pool.
    v.setBlock(CAVE_X - 2, CAVE_Y, CAVE_Z - 3, 'stone');
    v.setBlock(CAVE_X - 2, CAVE_Y + 1, CAVE_Z - 3, 'dirt');
    v.setBlock(CAVE_X - 3, CAVE_Y + 1, CAVE_Z - 4, 'cobblestone');
    v.setBlock(CAVE_X - 3, CAVE_Y + 2, CAVE_Z - 4, 'coal_ore');
    v.setBlock(CAVE_X - 2, CAVE_Y + 2, CAVE_Z - 5, 'iron_ore');
    v.setBlock(CAVE_X + 2, CAVE_Y + 1, CAVE_Z - 4, 'diamond_ore');
    for (var wz = -5; wz <= -2; wz++) {
      for (var wx = 1; wx <= 2; wx++) {
        v.setBlock(CAVE_X + wx, CAVE_Y - 1, CAVE_Z + wz, 'water');
      }
    }
    caveBuilt = true;
  }

  function setCaveTorches(on) {
    v.setBlock(CAVE_X - 1, CAVE_Y + 2, CAVE_Z - 2, on ? 'torch' : 'air');
    v.setBlock(CAVE_X + 1, CAVE_Y + 2, CAVE_Z - 14, on ? 'torch' : 'air');
  }

  function buildFloraWoolShowcase() {
    if (showcaseBuilt) return;
    var bx = 2;
    var bz = 18;
    v.teleport(bx + 3.5, surfaceGroundY(bx + 3, bz + 5) + 1, bz + 5.5);
    flushAll();

    var groundY = surfaceGroundY(bx + 3, bz);
    var wools = [
      'wool', 'red_wool', 'orange_wool', 'yellow_wool', 'lime_wool', 'green_wool',
      'cyan_wool', 'light_blue_wool', 'blue_wool', 'purple_wool', 'pink_wool', 'black_wool'
    ];
    var flora = [
      'short_grass', 'fern', 'dandelion', 'poppy', 'cornflower',
      'oxeye_daisy', 'orange_tulip', 'pink_tulip', 'allium'
    ];

    // Clear a flat grassy terrace and set one row of dyed wool behind a row of flora.
    for (var x = 0; x < 12; x++) {
      for (var z = -1; z <= 3; z++) {
        v.setBlock(bx + x, groundY - 1, bz + z, 'dirt');
        v.setBlock(bx + x, groundY, bz + z, 'grass');
        for (var y = 1; y <= 6; y++) v.setBlock(bx + x, groundY + y, bz + z, 'air');
      }
      v.setBlock(bx + x, groundY + 1, bz - 1, wools[x]);
      if (x < flora.length) v.setBlock(bx + x + 1, groundY + 1, bz + 1, flora[x]);
    }
    showcaseBuilt = true;
  }

  async function show(name) {
    bootCommon();
    var mode = name === 'cave-classic' ? 'classic' : 'high';
    settings.setGraphicsQuality(mode);

    if (name === 'noon' || name === 'sunset' || name === 'night') {
      var sx = 3;
      var sz = 24;
      v.teleport(sx + 0.5, 80, sz + 0.5);
      flushAll();
      var gy = surfaceGroundY(sx, sz);
      v.teleport(sx + 0.5, gy + 1, sz + 0.5);
      var timeMap = { noon: 0.25, sunset: 0.48, night: 0.78 };
      v.setTime(timeMap[name]);
      // Look across the meadow toward the horizon so sky, clouds, water and terrain show.
      v.look(0.55, -0.06);
    } else if (name === 'cave-torch' || name === 'cave-dark' || name === 'cave-classic') {
      buildCaveChamber();
      setCaveTorches(name !== 'cave-dark');
      // Keep sunset active outside so any sky-fog or valley-mist leak into
      // underground stone is exposed immediately.
      v.setTime(0.48);
      v.teleport(CAVE_X + 0.2, CAVE_Y, CAVE_Z + 1.8);
      v.lookAt(CAVE_X - 0.5, CAVE_Y + 1.4, CAVE_Z - 6.0);
    } else if (name === 'flora-wool') {
      buildFloraWoolShowcase();
      var fy = surfaceGroundY(5, 18);
      v.setTime(0.25);
      v.teleport(7.5, fy + 1.2, 23.8);
      v.lookAt(7.5, fy + 1.2, 17.5);
    } else {
      throw new Error('Unknown visual-check scene "' + name + '". Valid: ' + SCENES.join(', '));
    }

    flushAll();
    var triangles = v.render();
    await nextFrame();

    var s = v.stats();
    var px = Math.floor(s.position[0]);
    var py = Math.floor(s.position[1]);
    var pz = Math.floor(s.position[2]);
    return {
      scene: name,
      graphics: settings.graphicsQuality(),
      clock: v.time().clock,
      position: s.position.map(function (n) { return Number(n.toFixed(2)); }),
      lightAtEye: v.getLight(px, py, pz),
      triangles: triangles
    };
  }

  window.__visualCheck = { scenes: SCENES, show: show };
  return window.__visualCheck;
})();
