/*
 * Pace estimate: what each beacon should cost a player, from the game's own
 * numbers, set beside what this world's playtest log measured.
 *
 * Run it in a page with the game booted (any world; the monuments are a pure
 * function of the seed and SP0, so a fresh world is fine):
 *
 *   fetch('tools/pace-estimate.js').then(r => r.text()).then(eval)
 *
 * Pass assumptions by setting `window.paceAssumptions` first, for example
 * `{ secondsPerHit: 1.2, overheadPerKill: 15 }`. It prints a table and returns
 * the rows.
 *
 * The model, one row per beacon. Beacon 1 is a walk: the purse starts with
 * its price. Every later beacon is lit with essence hunted in the zone of the
 * beacon before it, with the best sword that beacon's recipes allow, against
 * that night's mix of hostiles at that zone's difficulty:
 *
 * - animalKills, animalEssence: the animals hunted by day, `animalsPerDay`
 *   for each of the beacon's days (one per night), at the mean yield of the
 *   four animals on that ground. Animals pay a little essence too, so a
 *   player who hunts meat between nights needs fewer hostiles. The herd is
 *   thin and grows back about once a day, so keep the assumption modest; 0
 *   leaves animals out
 * - killsNeeded: what the animals leave of the price, over the mean essence
 *   per hostile kill, less the share assumed lost to fading
 * - fightMinutes: kills times (blows to kill times seconds per blow, plus a
 *   fixed overhead per kill for finding the next one and running over the
 *   bubbles), plus the same for the animals
 * - nights: how many nights that fighting fills. Hostiles only crowd in after
 *   dark, so each of these is a whole day/night cycle on the calendar. The
 *   fewest nights whose days' animals leave a hunt that fits in them
 * - floorMinutes: the walk plus the fighting, with nothing else done. No real
 *   player gets near it
 * - nightBoundMinutes: the nights as whole cycles, plus the walk. The honest
 *   estimate for a player who fights only at night and uses each day to mine,
 *   craft and build. Sleeping through a night pushes it out by a cycle
 *
 * The model is for the world's current difficulty setting (Normal halves a
 * hostile's health, so the blows per kill drop); `difficultySetting` in the
 * report says which, and each measured row's `normalMinutes` says how much of
 * it was played on Normal. Pass `window.paceAssumptions = { setting: 'hard' }`
 * to model the other one.
 *
 * Left out on purpose: essence from ore (it only helps), damage taken, armour,
 * deaths, and the time it takes to find iron and diamonds. The measured
 * column is where those show up. Set beside the model, the gap says how much
 * of a beacon goes on things other than the hunt.
 */
(async function paceEstimate() {
  const v = window.__voxelcraft;
  if (!v) throw new Error('pace-estimate: the game is not booted on this page');

  const [config, beacons, mob, combat, sky, setting] = await Promise.all([
    import('/src/config.js'), import('/src/beacons.js'), import('/src/mob.js'),
    import('/src/combat.js'), import('/src/sky.js'), import('/src/difficulty.js')
  ]);

  const assume = Object.assign({
    // Blows rarely land on the cooldown: knockback sends the mob off a pace.
    secondsPerHit: Math.max(combat.ATTACK_COOLDOWN, 0.9),
    // Finding the next hostile, closing on it, and running over its bubbles.
    overheadPerKill: 12,
    // Essence that fades in the dark before anyone reaches it.
    fadedShare: 0.15,
    // How much farther than the straight line the walk turns out.
    detour: 1.6,
    // Animals killed for meat each day, between nights. The herd is about 8
    // for one walker and a chunk's herd grows back once a day.
    animalsPerDay: 4,
    // The difficulty setting modelled: the world's own unless asked for.
    setting: setting.worldDifficulty()
  }, window.paceAssumptions || {});
  const healthFactor = setting.mobHealthFactorOf(assume.setting);

  // How much of a cycle the sky calls night, sampled from the sky itself.
  const savedTime = sky.dayTime;
  let nightSamples = 0;
  const SAMPLES = 480;
  for (let i = 0; i < SAMPLES; i++) {
    sky.setDayTime(i / SAMPLES);
    sky.applyDayNight();
    if (sky.isNight()) nightSamples++;
  }
  sky.setDayTime(savedTime);
  sky.applyDayNight();
  const cycleMinutes = config.DAY_LENGTH_SECONDS / 60;
  const nightSeconds = config.DAY_LENGTH_SECONDS * (nightSamples / SAMPLES);

  const SWORD_BY_LIT = { 1: 'wood', 2: 'stone', 3: 'iron', 4: 'diamond' };
  // Animals toughen with the ground like hostiles, but the setting leaves
  // them alone (see spawnMob).
  const animals = Object.values(mob.MOB_DEFS).filter((def) => !def.hostile && def.essence);
  const measured = v.pacing().beacons;
  const round1 = (n) => Math.round(n * 10) / 10;

  const rows = beacons.beaconSites().map((site, index) => {
    const walkMinutes = (site.hop * assume.detour) / config.WALK_SPEED / 60;
    const log = measured[index] || {};
    const row = {
      beacon: index + 1,
      hop: site.hop,
      cost: site.cost,
      walkMinutes: round1(walkMinutes)
    };
    if (index === 0) {
      Object.assign(row, {
        floorMinutes: round1(walkMinutes),
        nightBoundMinutes: round1(walkMinutes)
      });
    } else {
      const from = beacons.beaconSites()[index - 1];
      const difficulty = beacons.difficultyAt(from.x, config.SEA_LEVEL, from.z);
      const lit = index; // beacons running while this one is hunted for
      const sword = SWORD_BY_LIT[lit];
      const damage = combat.SWORD_DAMAGE[sword];
      let essencePerKill = 0;
      let secondsPerKill = 0;
      for (const [type, share] of mob.hostileMix(lit)) {
        const def = mob.MOB_DEFS[type];
        const health = Math.max(1, Math.round(
          def.health * (1 + config.DIFFICULTY_HEALTH_SCALE * difficulty) * healthFactor));
        const hits = Math.ceil(health / damage);
        const essence = ((def.essence.min + def.essence.max) / 2) *
          (1 + config.DIFFICULTY_ESSENCE_SCALE * difficulty);
        essencePerKill += share * essence;
        secondsPerKill += share * (hits * assume.secondsPerHit + assume.overheadPerKill);
      }
      // The animals, weighted alike: chickens are commoner than any one of
      // the others but pay less, and the grassy biomes' mixes differ.
      let essencePerAnimal = 0;
      let secondsPerAnimal = 0;
      for (const def of animals) {
        const health = Math.max(1, Math.round(
          def.health * (1 + config.DIFFICULTY_HEALTH_SCALE * difficulty)));
        essencePerAnimal += ((def.essence.min + def.essence.max) / 2) *
          (1 + config.DIFFICULTY_ESSENCE_SCALE * difficulty) / animals.length;
        secondsPerAnimal += (Math.ceil(health / damage) * assume.secondsPerHit +
          assume.overheadPerKill) / animals.length;
      }
      const perKillKept = essencePerKill * (1 - assume.fadedShare);
      // Each night brings a day of animals with it, so find the fewest nights
      // whose days leave a hostile hunt short enough to fit in them.
      let nights = 1;
      let kills;
      let animalKills;
      for (;;) {
        animalKills = Math.round(nights * assume.animalsPerDay);
        const animalEssence = Math.min(site.cost, animalKills * essencePerAnimal);
        kills = Math.ceil((site.cost - animalEssence) / perKillKept);
        if (kills * secondsPerKill <= nights * nightSeconds) break;
        nights++;
      }
      const animalEssence = animalKills * essencePerAnimal;
      const fightMinutes = (kills * secondsPerKill + animalKills * secondsPerAnimal) / 60;
      Object.assign(row, {
        difficulty: round1(difficulty),
        sword,
        essencePerKill: round1(essencePerKill),
        animalKills,
        animalEssence: Math.round(animalEssence),
        killsNeeded: kills,
        fightMinutes: round1(fightMinutes),
        nights,
        floorMinutes: round1(walkMinutes + fightMinutes),
        nightBoundMinutes: round1(walkMinutes + nights * cycleMinutes)
      });
    }
    row.measuredMinutes = log.status === 'lit' || log.status === 'open' ? log.minutes : null;
    row.measuredNormalMinutes = log.status === 'lit' || log.status === 'open' ? (log.normalMinutes ?? 0) : null;
    row.measured = log.status || null;
    return row;
  });

  const total = (key) => round1(rows.reduce((sum, row) => sum + (row[key] || 0), 0));
  const report = {
    assumptions: { ...assume, nightMinutes: round1(nightSeconds / 60), cycleMinutes },
    difficultySetting: assume.setting,
    rows,
    totals: {
      floorMinutes: total('floorMinutes'),
      nightBoundMinutes: total('nightBoundMinutes'),
      measuredMinutes: total('measuredMinutes')
    },
    assisted: v.pacing().assisted
  };
  console.table(rows);
  console.log('pace-estimate', JSON.stringify(report.totals), 'assumptions', JSON.stringify(report.assumptions));
  if (report.assisted) console.log('pace-estimate: this world\'s log is assisted', report.assisted);
  return report;
})();
