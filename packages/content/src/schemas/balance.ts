import { z } from 'zod';
import { GddRef, Id, Seconds, Tiles, byPlayerCount } from './common.js';
import { EffectKey } from './effects.js';

export const NOISE_KEYS = [
  'walk',
  'run',
  'door',
  'killScream',
  'rag',
  'skeletonKey',
  'crowbar',
  'bolt',
  'lockpick',
  'hide',
  'burst',
  'oneWayDrop',
  'goat',
  'wispRattle',
  'shot',
  'shout',
  // Round 10, x2 (A253): an axe's chop and a pickaxe's smash at the tool walls (GDD 3.7, 3.14).
  'chop',
  'smash',
] as const;
export const NoiseKey = z.enum(NOISE_KEYS);
export type NoiseKey = z.infer<typeof NoiseKey>;

export const Profile = z.enum(['small', 'medium', 'large']);
export type Profile = z.infer<typeof Profile>;
export const PROFILE_RANK: Record<Profile, number> = { small: 0, medium: 1, large: 2 };

export const BalanceRow = z.strictObject({
  killCooldownS: Seconds,
  /** After any kill, no Killer may kill for this long (two-Killer games). */
  globalKillLockS: Seconds,
  discussionS: Seconds,
  tasksEach: z.number().int().positive(),
  /** `villageAtMostOne`: Cabal wins when living Village <= 1 (4-5 players). */
  cabalWin: z.enum(['parity', 'villageAtMostOne']),
  profile: Profile,
  gddRef: GddRef,
});
export type BalanceRow = z.infer<typeof BalanceRow>;

const Section = <T extends z.ZodRawShape>(shape: T) => z.strictObject({ ...shape, gddRef: GddRef });

export const NpcDifficulty = z.enum(['easy', 'normal', 'hard']);
export type NpcDifficulty = z.infer<typeof NpcDifficulty>;
const Chance = z.number().min(0).max(1);
const Frac = z.number().gt(0).lte(1);
const Count = z.number().int().positive();
export const NpcDifficultyRow = z.strictObject({
  /** A Killer NPC strikes a human alone in its scene at night with this chance per 10 s of opportunity. */
  killChancePer10s: Chance,
  reportDelayS: Seconds,
  /** False clues an Accomplice NPC plants per night. */
  plantsPerNight: z.number().int().nonnegative(),
  /** Chance an NPC votes for the top Case Board suspect rather than Skip. */
  suspectVoteChance: Chance,
});
export type NpcDifficultyRow = z.infer<typeof NpcDifficultyRow>;
/** A `{min, max}` span drawn uniformly (GDD 3.12); `validate.ts` checks min <= max. */
const Span = z.strictObject({ min: z.number().nonnegative(), max: z.number().nonnegative() });
/** A `{min, max}` span of whole tiles. */
const TileSpan = z.strictObject({ min: z.number().int().positive(), max: z.number().int().positive() });
/** A `{min, max}` span of fractions of a phase. */
const FracSpan = z.strictObject({ min: Chance, max: Chance });
/** The next activity's weights in one phase class; each row sums to 1 (validate.ts). */
const RoutineWeights = z.strictObject({ work: Chance, stroll: Chance, idle: Chance });
/**
 * One row of the damage table (GDD 3.22, round 8): the health it takes, each effect it may apply with its chance,
 * and whether zero health from it is a death (else a knockout). The effect keys are `effects.json` ids.
 */
export const DamageRow = z.strictObject({
  dmg: z.number().int().positive(),
  effects: z.record(z.string().regex(/^[a-z][A-Za-z0-9]*$/), Chance),
  kills: z.boolean(),
});
export type DamageRow = z.infer<typeof DamageRow>;
/** A mood's factors on the routine weights (round 8, GDD 3.24). */
const MoodWeights = z.strictObject({
  work: z.number().nonnegative(),
  stroll: z.number().nonnegative(),
  idle: z.number().nonnegative(),
});

export const BalanceFile = z.strictObject({
  gddRef: GddRef,
  tickHz: z.number().int().positive(),
  players: Section({ min: z.literal(4), max: z.literal(10) }),
  lobby: Section({
    nameMin: z.number().int().positive(),
    nameMax: z.number().int().positive(),
    codeLength: z.number().int().positive(),
    codeAlphabet: z.string().regex(/^[A-Z2-9]+$/),
    /** Humans needed to press Start; below `players.min` the seats are NPC-filled (GDD 3.12). */
    startMinHumans: z.number().int().min(1),
  }),
  /** Round 7 (GDD 3.21, `docs/round7/parties.md`): the device profile, the friends and invited lists, the party list. */
  party: Section({
    profileCodeLength: z.number().int().positive(),
    friendsMax: z.number().int().positive(),
    invitedMax: z.number().int().positive(),
    listMax: z.number().int().positive(),
    listRefreshS: z.number().positive(),
  }),
  phases: Section({
    roleRevealS: Seconds,
    countdownS: Seconds,
    graceS: Seconds,
    /** Round 6 (GDD 3.18): the opening cutscene's seconds, added to grace at `beginPlay` when the map has an opening. */
    openingS: Seconds,
    dayS: Seconds,
    duskS: Seconds,
    nightS: Seconds,
    voteS: Seconds,
    revealS: Seconds,
    immunityS: Seconds,
    /** The end screen holds this long, then the room returns to the lobby with the same code (A30). */
    gameOverS: Seconds,
  }),
  /** Keyed "4".."10". Cabal size and which specials play come from roles.json decks. */
  byCount: byPlayerCount(BalanceRow),
  meeting: Section({
    /** Round 8 (8L, A190): a vote cast before this many seconds of the discussion is refused (GDD 3.8). */
    minVoteS: Seconds,
    endsWhenAllVoted: z.boolean(),
    secretVotes: z.boolean(),
    skipAllowed: z.boolean(),
    wrongEjectionDiscussionBonusS: Seconds,
    /** After this many consecutive no-ejection meetings Skip is disabled for the next vote. */
    noEjectionStreak: z.number().int().positive(),
    /** With Skip disabled a player needs at least ceil(living / divisor) votes. */
    forcedVoteDivisor: z.number().int().positive(),
    presentPerPlayer: z.number().int().nonnegative(),
    suspectSetMax: z.number().int().positive(),
  }),
  finalNight: Section({
    afterCycle: z.number().int().positive(),
    huntS: Seconds,
    /** Round 8 (GDD 3.3): the discussion of the trial, the forced meeting after the hunt; longer than any meeting's. */
    trialS: Seconds,
    killCooldownS: Seconds,
    skipAllowed: z.boolean(),
    tieEjectsNobody: z.boolean(),
    /** A body report ends the Final Night hunt at once (GDD 3.3; the Bell is silent after dark). */
    reportEndsHunt: z.boolean(),
  }),
  /**
   * Impersonate (GDD 3.17): how long a requested face may wait to change unseen before it is cancelled, how long a
   * borrowed face lasts, and the cooldown from its drop.
   */
  impersonate: Section({ applyWindowS: Seconds, durationS: Seconds, cooldownS: Seconds }),
  /** Night powers (GDD 3.2): uses of each per night; whether the Watchman may watch one seat two nights running. */
  nightPowers: Section({ perNight: z.number().int().positive(), watchRepeatAllowed: z.boolean() }),
  snowball: Section({
    /** Applies when living Village <= living Cabal + margin. */
    villageMargin: z.number().int().nonnegative(),
    killCooldownPenaltyS: Seconds,
    nextKillTraitClues: z.number().int().positive(),
    /** One Killer left with at least this many alive: kill CD changes by `lastKillerCooldownDeltaS`. */
    lastKillerMinAlive: z.number().int().positive(),
    lastKillerCooldownDeltaS: z.number(),
  }),
  hunger: Section({
    cyclesWithoutKill: z.number().int().positive(),
    /** A Hungry Killer who moves leaves one glowing footprint per this many seconds (GDD 3.3). */
    trailEveryS: z.number().positive(),
  }),
  disconnect: Section({ deathAfterS: Seconds }),
  clues: Section({
    traitCluesPerKill: z.number().int().positive(),
    /** The first body of the match always spawns this many trait clues and a Dust-able print. */
    firstBodyTraitClues: z.number().int().positive(),
    capPerScene: z.number().int().positive(),
    collectHoldS: Seconds,
  }),
  /**
   * Round 8 (GDD 3.22, Session 8A; docs/round8/body.md 2-5): the body, replacing the two-hit-point `health` block.
   * Every attack is a row of `damage` (creatures carry theirs in `mobs.json`); the effects' numbers are
   * `effects.json`.
   */
  body: Section({
    maxHp: z.number().int().positive(),
    /** Health regained per second out of combat (no hit for `regenAfterS`), never while an effect blocks it. */
    regenHpPerS: z.number().positive(),
    regenAfterS: Seconds,
    maxStamina: z.number().int().positive(),
    /** Stamina running costs per second; walking and standing regain `staminaRegenPerS`. */
    runCostPerS: z.number().positive(),
    staminaRegenPerS: z.number().positive(),
    /** Fatigued ends once stamina is back over this. */
    fatigueRecover: z.number().int().positive(),
    /** Health under this is Wounded. */
    woundedBelow: z.number().int().positive(),
    /** No food for this long is Famished. */
    famishedAfterS: Seconds,
    /** A knockout lasts this long; the seat wakes at `koWakeHp`, Dazed, having dropped `koPurseShare` of its purse. */
    koS: Seconds,
    koWakeHp: z.number().int().positive(),
    koPurseShare: z.number().min(0).max(1),
    /** Stamina one strike costs. */
    strikeStamina: z.number().int().positive(),
    /** Health a medkit (`heal`) restores. */
    healHp: z.number().int().positive(),
    /** How long a dead creature's row stays in the scene before it goes (GDD 3.15, A142). */
    creatureCorpseS: Seconds,
    damage: z.strictObject({ strike: DamageRow, mugging: DamageRow, slingshot: DamageRow }),
  }),
  movement: Section({
    walkTilesPerS: z.number().positive(),
    runTilesPerS: z.number().positive(),
    sneakFactor: z.number().positive().max(1),
  }),
  vision: Section({
    dayTiles: Tiles,
    nightTiles: Tiles,
    childDeltaTiles: z.number(),
    /** Round 6 (GDD 3.15): the extra sight radius of a lit lantern or torch, both ways; 0 until Session 6G. */
    lanternTiles: Tiles,
  }),
  noise: Section({
    ...(Object.fromEntries(NOISE_KEYS.map((k) => [k, Tiles])) as Record<
      (typeof NOISE_KEYS)[number],
      typeof Tiles
    >),
    portalFactor: z.number().positive().max(1),
  }),
  doors: Section({
    swingS: Seconds,
    transitS: Seconds,
    sceneFadeS: Seconds,
    /** A door is usable from this many tiles of its tile centre (GDD 3.7). */
    reachTiles: z.number().positive(),
  }),
  /** Round 10, D9c (GDD 3.24 "Talk to a figure"): asking a townsperson, a named figure or a Constable. */
  /** Round 10, V2 (GDD 3.4): the cover-up verbs. A dragged body trails the dragger by `dragLagTicks`, lays a smear every
   *  `dragSmearEveryTiles` tiles (at most `dragSmearMax` a drag), and is hidden when dropped within `spotReachTiles` of a body spot. */
  coverup: Section({
    dragSmearEveryTiles: z.number().positive(),
    dragSmearMax: Count,
    dragLagTicks: Count,
    spotReachTiles: z.number().positive(),
  }),
  figureTalk: Section({
    /** A figure answers from this many tiles. */
    reachTiles: z.number().positive(),
    /** Every answer comes this long after the ask. */
    delayS: Seconds,
    /** Each asker may ask the same figure again after this long. */
    cooldownS: Seconds,
  }),
  tasks: Section({
    cabalFakeList: z.boolean(),
    ghostShareCap: z.number().min(0).max(1),
    /** Each real task the martyred Vicar's ghost finishes counts this many times, outside the cap (GDD 3.20). */
    martyrWeight: z.number().positive(),
    /** For this many seconds from the martyr's reveal; tasks finished later count as any ghost's (GDD 3.20). */
    martyrS: z.number().positive(),
  }),
  wolves: Section({
    count: z.number().int().nonnegative(),
    fleeLightTiles: Tiles,
    gateClearingTiles: Tiles,
    intrudersWhenFenceBroken: z.number().int().nonnegative(),
  }),
  npc: Section({
    /** Below this many NPC seats the difficulty setting is off and NPCs play `defaultDifficulty`. */
    difficultyMinNpcs: z.number().int().positive(),
    defaultDifficulty: NpcDifficulty,
    difficulty: z.strictObject({
      easy: NpcDifficultyRow,
      normal: NpcDifficultyRow,
      hard: NpcDifficultyRow,
    }),
    /**
     * The M3c walk, now only the fallback in a scene with no station and no stroll tile: a new heading every
     * `stepMinS..stepMaxS`, aimed at the nearest portal with `portalSteerChance`, a portal in reach taken with
     * `portalChance` (GDD 3.12).
     */
    wander: z.strictObject({
      stepMinS: Seconds,
      stepMaxS: Seconds,
      portalSteerChance: Chance,
      portalChance: Chance,
    }),
    /** The routine (GDD 3.12 "Routines"). */
    routine: z.strictObject({
      weights: z.strictObject({ day: RoutineWeights, night: RoutineWeights }),
      stationDwellS: Span,
      workPauseS: Span,
      idleS: Span,
      idleChanceAfterLeg: Chance,
      strollTiles: TileSpan,
      sceneDwellS: Span,
      favouriteStations: z.number().int().positive(),
      /** Walking this long without a still stretch of `idleS.min` forces an idle. */
      maxWalkS: z.number().positive(),
      /** A goal with no quarter-tile of progress in this time is dropped. */
      stuckS: z.number().positive(),
    }),
    /** Reactions (GDD 3.12): the startle at a body, the idle after a placement, the clue roll. */
    react: z.strictObject({ startleS: Span, afterPlacementIdleS: Span, collectChance: Chance }),
    /** The night rule (GDD 3.12 "Night"): the wait in an unlit scene before the walk home. */
    night: z.strictObject({ leaveDelayS: Span }),
    /** The vote tick: this fraction of the discussion plus the vote time, from the discussion's start. */
    vote: z.strictObject({ windowFrac: FracSpan }),
    /**
     * Round 10, B6d2 (GDD 3.12): an NPC seat's tick in a Tribunal's case (or defence) or the end trial's filing is this
     * fraction of the step, and the chance it presents or files when the tick comes.
     */
    trial: z.strictObject({ windowFrac: FracSpan, presentChance: Chance, fileChance: Chance }),
    /** The ready delay on the role card and in the lobby. */
    ready: z.strictObject({ delayS: Span }),
    /**
     * The kill-opportunity timer (GDD 3.12, A100): a Killer NPC alone with one seat in a room for longer than
     * `afterS` strikes it; in a room wider than the view the seat counts only within `sightTiles` and in sight.
     */
    aloneKill: z.strictObject({ afterS: Seconds, sightTiles: Tiles }),
    /** NPC night powers (GDD 3.2, 3.12): the use tick over dusk plus night, and the Last Shot delay. */
    nightPower: z.strictObject({ windowFrac: FracSpan, lastShotS: Span }),
    /**
     * Round 8 (8R, GDD 3.12 "The hive"): a reaction becomes due a `staggerS` after it is first proposed (a hash of
     * the seat and the reaction, never a draw); a heard noise, shout or bell stays on the board for `memoryS`.
     */
    hive: z.strictObject({ staggerS: Span, memoryS: Seconds }),
    /**
     * Round 8, 8R (GDD 3.12): the body bands, in tiles from the body: walk to it, shout for the Detective and the
     * Doctor, and stay to report it or run for the bell.
     */
    body: z.strictObject({ pullTiles: Tiles, shoutTiles: Tiles, bellTiles: Tiles }),
    /** Round 6 (GDD 3.19): an NPC at one goal and one tile for longer than this fails the stuck invariant. */
    stuckInvariantS: Seconds,
  }),
  /**
   * Round 8 (GDD 3.24, Session 8E): the needs and moods of NPC seats and ambient townsfolk. A need is a 0..1 level in
   * room memory; `threshold` is where it counts, `desperateNeeds` how many over it make Desperate, `moodHoldS` how long
   * a mood holds before it may change. A `riseS` or `fallS` is the time a need takes to cross the whole scale at that
   * rate; the other keys are the jump one event gives. `weights` scale the routine's draw per mood (`moodWeights`).
   */
  moods: Section({
    threshold: Chance,
    desperateNeeds: z.number().int().positive(),
    moodHoldS: Seconds,
    /** Hunger rises over `riseS` (`famishedMul` times faster under 8A's Famished), falls at home and on a meal. */
    hunger: z.strictObject({
      riseS: Seconds,
      homeFallS: Seconds,
      mealRelief: Chance,
      famishedMul: z.number().positive(),
    }),
    fear: z.strictObject({
      body: Chance,
      chase: Chance,
      struck: Chance,
      ejection: Chance,
      darkRiseS: Seconds,
      fallS: Seconds,
    }),
    anger: z.strictObject({
      struck: Chance,
      robbed: Chance,
      taxed: Chance,
      ejectionRelief: Chance,
      mealRelief: Chance,
      fallS: Seconds,
    }),
    /** `lightPurse` is in Scrip (8C's purse): below it Want rises over `lightRiseS`; Indebted (8D) over `debtRiseS`. */
    want: z.strictObject({
      lightPurse: z.number().int().nonnegative(),
      lightRiseS: Seconds,
      debtRiseS: Seconds,
      wage: Chance,
      sale: Chance,
    }),
    /**
     * The mugging (GDD 3.24): a Hungry, Angry or Desperate figure or NPC seat alone with a seat rolls each second
     * `chancePerS[band]` of the target's purse band, times `1 + moodMul * strength` (the need behind its mood), times
     * `1 - fearMul * fear`, times `nightMul` in the night class, `weakMul` for a Weakened or Fatigued target,
     * `longAloneMul` after `longAloneS` alone with a heavy purse, `lightMul` when the target's light burns. The
     * mugger walks up (`approachS` at most, within `reachTiles`), threatens for `threatS`, and the target answers
     * within `answerS`; Pay loses `share` of the purse; Flee is chased for `chaseS`. Each side waits `cooldownS`.
     */
    mug: z.strictObject({
      chancePerS: z.strictObject({ light: Chance, heavy: Chance }),
      moodMul: z.number().nonnegative(),
      fearMul: z.number().nonnegative(),
      nightMul: z.number().nonnegative(),
      weakMul: z.number().nonnegative(),
      longAloneS: Seconds,
      longAloneMul: z.number().nonnegative(),
      lightMul: z.number().nonnegative(),
      reachTiles: z.number().positive(),
      approachS: Seconds,
      threatS: Seconds,
      answerS: Seconds,
      share: Chance,
      chaseS: Seconds,
      /** Round 10, S4: a Fight lasts `fightS`; the two sides trade a blow every `fightHitS`. */
      fightS: Seconds,
      fightHitS: Seconds,
      /** Round 10, S4: the weights of an NPC seat's answer to a mugging (drawn once on its own `npcPlay` stream). */
      /** Round 10, S4: the earliest an NPC seat's answer lands after the prompt opens (a reaction floor). */
      npcAnswerMinS: Seconds,
      npcAnswer: z.strictObject({
        pay: z.number().nonnegative(),
        flee: z.number().nonnegative(),
        fight: z.number().nonnegative(),
        silent: z.number().nonnegative(),
      }),
      cooldownS: Seconds,
    }),
    weights: z.strictObject({
      hungry: MoodWeights,
      scared: MoodWeights,
      angry: MoodWeights,
      desperate: MoodWeights,
    }),
  }),
  /**
   * Round 8 (GDD 3.24, Session 8E): the ambient townsfolk. `count` is how many figures a map holds at each party
   * profile (the named figure and the stallholders of `routines.json` `townsfolk` first); a figure walks at
   * `walkTilesPerS`, works a station for `stationDwellS`, then idles for `idleS` with chance `idleChance`; `height`
   * is the trait index it is drawn at.
   */
  townsfolk: Section({
    count: z.strictObject({ small: Count, medium: Count, large: Count }),
    walkTilesPerS: z.number().positive(),
    stationDwellS: Span,
    idleS: Span,
    idleChance: Chance,
    height: z.number().int().nonnegative(),
  }),
  /** Round 6 (GDD 3.14). Each resource's own gather hold and respawn are rows of resources.json. */
  resources: Section({
    /** The share of each node pool that is active in a match. */
    poolActiveFrac: Chance,
    /**
     * Round 10, A12 (GDD 3.30): the most units of one item a slot holds, by item kind; a kind not listed holds 1.
     */
    stackMax: z.partialRecord(z.enum(['material', 'food']), z.number().int().positive()),
  }),
  /** Round 6 (GDD 3.15): placeholders until Session 6E tunes them. */
  mobs: Section({ maxPerScene: z.number().int().nonnegative(), chaseS: Seconds }),
  /** Round 6 (GDD 3.16): placeholders until Session 6E tunes them. */
  quests: Section({ maxActive: z.number().int().nonnegative() }),
  /**
   * GDD 3.16: the five station mini-games' numbers, read by `rules/minigames.ts` as `MinigameBases`. Crates: drag
   * `steps` crates, then release the needle inside a `bandFrac` band. Pour: `steps` pours filling at `ratePerS` of the
   * bowl a second, released inside `bandFrac`. Slide: `steps` bannetons. Stoke: each tap adds `stokePerTap` heat,
   * heat falls `ratePerS` a second; hold inside `bandFrac` for `holdS`. Tap (round 7, 7M): a marker sweeps the track
   * once per `periodS`; tap inside a `bandFrac` band `steps` times in a row, a miss starting the run again.
   */
  minigames: Section({
    crates: z.strictObject({ steps: Count, bandFrac: Frac }),
    pour: z.strictObject({ steps: Count, ratePerS: Frac, bandFrac: Frac }),
    slide: z.strictObject({ steps: Count }),
    stoke: z.strictObject({ stokePerTap: Frac, ratePerS: Frac, bandFrac: Frac, holdS: Seconds }),
    tap: z.strictObject({ steps: Count, periodS: Seconds, bandFrac: Frac }),
    /**
     * Round 10 (D5, GDD 3.29): the lock-pick. `pinsByTier` is the pins of a tier 1, 2 and 3 lock; a pin sets when the
     * lift is within `bandFrac` of its set point (`lowerTierBandMult` of that for a pick of a lower tier); a tension
     * of `snapAt` snaps the pick; attempts come `minAttemptS` apart at the least, at most `maxAttempts` of them.
     */
    lockpick: z.strictObject({
      pinsByTier: z.array(Count).length(3),
      bandFrac: Frac,
      lowerTierBandMult: Frac,
      snapAt: Frac,
      minAttemptS: Seconds,
      maxAttempts: Count,
    }),
    /**
     * GDD 3.35 (A620): the twelve station kinds, one block each, mirroring `@wdi/shared` `rules/minigames/bases.ts`
     * (`StationBases`), where every field is described. A kind's builder may read every field of its block; a field
     * that is missing is asked of the coordinator, who adds it here, in `bases.ts`, in `balance.json` and in the GDD.
     * `stakes` are Scrip, payouts are multiples of the stake and never above `maxPayoutMult`.
     */
    dice: z.strictObject({
      stakes: z.array(Count).min(1),
      dice: Count,
      sides: Count,
      rerolls: z.number().int().nonnegative(),
      houseExtra: z.number().int().nonnegative(),
      payoutWin: z.number().positive(),
      payoutBig: z.number().positive(),
      payoutPush: z.number().nonnegative(),
      maxPayoutMult: z.number().positive(),
      playsPerDay: Count,
      boardS: Seconds,
    }),
    cards: z.strictObject({
      stakes: z.array(Count).min(1),
      decks: Count,
      target: Count,
      dealerStandsAt: Count,
      maxHits: Count,
      payoutWin: z.number().positive(),
      payoutBig: z.number().positive(),
      payoutPush: z.number().nonnegative(),
      maxPayoutMult: z.number().positive(),
      playsPerDay: Count,
      boardS: Seconds,
    }),
    darts: z.strictObject({
      throws: Count,
      throwsDropEvery: Count,
      targetScore: Count,
      targetPerLevel: Count,
      bullFrac: Frac,
      ringFrac: Frac,
      midFrac: Frac,
      bullScore: Count,
      ringScore: Count,
      midScore: Count,
      boardScore: Count,
      gapS: Seconds,
      reach: z.number().min(1),
      swayPeriodS: Seconds,
      quickenPerLevel: Frac,
      tremorStart: Frac,
      tremorFloor: Frac,
      tremorMax: Frac,
      growPerS: Frac,
      growPerLevel: Frac,
      calmPerS: Frac,
      calmLossPerLevel: Frac,
      drainPerS: Frac,
      drainPerLevel: Frac,
      refillPerS: Frac,
      breathMin: Frac,
      timeLimitS: Seconds,
    }),
    /** The owner's table (A200): the five chances sum to 1; the price is `priceDay1`, then `priceGrowth` times the last. */
    well: z
      .strictObject({
        priceDay1: Count,
        priceGrowth: Count,
        playsPerDay: Count,
        bands: z.strictObject({
          luck: Chance,
          coinBack: Chance,
          rareItem: Chance,
          nothing: Chance,
          loitering: Chance,
        }),
        loiterSuspicion: Count,
        finds: z.array(Id).min(1),
        cardFinds: z.record(Id, Id),
        spinS: Seconds,
      })
      .refine(
        (w) => Math.abs(Object.values(w.bands).reduce((a, x) => a + x, 0) - 1) < 1e-9,
        'the well bands sum to 1',
      ),
    knead: z.strictObject({
      ringS: Seconds,
      zoneLens: z.array(Frac).length(5),
      marginShare: z.number().nonnegative(),
      zoneMin: Frac,
      zoneMax: Frac,
      goodGain: Count,
      gainLossPerLevel: z.number().int().nonnegative(),
      poorShare: Frac,
      spoilAt: Count,
    }),
    rake: z.strictObject({
      columns: Count,
      timbers: Count,
      depth: Count,
      level: Count,
      spread: Count,
      minStrokes: Count,
      tolerance: z.number().int().nonnegative(),
      tolerancePerLevel: z.number().int().nonnegative(),
      slack: z.number().int().nonnegative(),
      slackLessPerLevel: z.number().int().nonnegative(),
      spotHalf: Frac,
      narrowPerLevel: Frac,
      spares: z.number().int().nonnegative(),
    }),
    peel: z.strictObject({
      ovens: Count,
      ovensPerLevel: z.number().int().nonnegative(),
      bakeS: Seconds,
      bandFrac: Frac,
      burnAfterS: Seconds,
      bandNarrowPerLevel: Frac,
      heatSpread: Frac,
      heatSpreadPerLevel: Frac,
      travelS: Seconds,
      gapS: Seconds,
      passScores: z.array(z.number().min(0).max(100)).length(5),
      timeLimitS: Seconds,
    }),
    fishing: z.strictObject({
      biteMinS: Seconds,
      biteMaxS: Seconds,
      strikeWindowS: Seconds,
      reelTaps: Count,
      tensionPerTap: Frac,
      slackPerS: Frac,
      tensionBandFrac: Frac,
      snapAt: Frac,
      casts: Count,
      castPeriodS: Seconds,
      shoalFrac: Frac,
      shoalNarrowPerLevel: Frac,
      strikeNarrowPerLevel: Frac,
      runPerS: Frac,
      runPerLevel: Frac,
      graceS: Seconds,
      timeLimitS: Seconds,
    }),
    measure: z.strictObject({
      doses: Count,
      ratePerS: Frac,
      toleranceFrac: Frac,
      weights: z.array(Count).min(1),
      narrowPerLevel: Frac,
      timeLimitS: Seconds,
    }),
    bell: z.strictObject({
      pulls: Count,
      periodS: Seconds,
      bandFrac: Frac,
      perfectFrac: Frac,
      maxWeak: z.number().int().nonnegative(),
      spreadPerLevel: Frac,
      narrowPerLevel: Frac,
      timeLimitS: Seconds,
    }),
    safe: z.strictObject({
      wheels: Count,
      numbers: Count,
      toleranceTicks: z.number().int().nonnegative(),
      feelTicks: z.number().int().nonnegative(),
      minTurnS: Seconds,
      maxAttempts: Count,
      timeLimitS: Seconds,
    }),
    cipher: z
      .strictObject({
        wordLen: Count,
        shiftMax: Count,
        hints: z.number().int().nonnegative(),
        maxGuesses: Count,
        words: z.array(z.string().regex(/^[A-Z]+$/)).min(4),
        timeLimitS: Seconds,
      })
      .refine((c) => c.words.every((w) => w.length === c.wordLen), 'every cipher word is wordLen long'),
    /**
     * GDD 3.35: what the station rows' effects are worth. A won haggle makes the seat's purchases cost
     * `haggleWinMult` of the ask until the day ends, a lost one `haggleLoseMult`; a clean temper gives each tool
     * `temperBonusUses` uses before its wear starts; a picked or cracked container draws its loot at `lootTier`.
     */
    stations: z.strictObject({
      haggleWinMult: Frac,
      haggleLoseMult: z.number().min(1),
      temperBonusUses: Count,
      lootTier: z.number().int().min(1).max(3),
    }),
    /**
     * R13.1 (A630, GDD 3.35 "Anti-cheat"): a record may claim at most the seconds its board has been open plus
     * `graceS`; a board whose record carries no time (crates, slide, rake) is not answered sooner than its `minS`.
     * A board closes as a failure at its `maxRetries`-th wrong answer.
     */
    anticheat: z.strictObject({
      graceS: Seconds,
      minS: z.strictObject({ crates: Seconds, slide: Seconds, rake: Seconds }),
      maxRetries: Count,
    }),
    /**
     * R13.2 (A629; GDD 3.36, approved A625): the gathering games' numbers, moved from `walkPractice`. Read by the
     * walk's practice and, from R13.3, by the server (`@wdi/shared` `rules/gather/bases.ts` names every field).
     */
    gather: z.strictObject({
      tickS: z.number().positive(),
      maxS: z.number().positive(),
      minActions: Count,
      chop: z.strictObject({
        cutsPerS: z.number().positive(),
        riseS: z.number().positive(),
        riseFasterPerLevelS: Seconds,
        band: Frac,
        bandNarrowPerLevel: Chance,
        tierWiden: z.number().nonnegative(),
        sticksAt: Count,
      }),
      break: z.strictObject({
        hitsPerS: z.number().positive(),
        handHitsMult: Count,
        swingS: Seconds,
        radius: Frac,
        radiusNarrowPerLevel: Chance,
        handRadiusMult: Frac,
        wanderPerS: z.number().nonnegative(),
        wanderPerLevel: z.number().nonnegative(),
        aimPerS: z.number().positive(),
        missesAt: Count,
      }),
      pry: z.strictObject({
        nailsPerS: z.number().positive(),
        nailsPerLevel: z.number().nonnegative(),
        ratePerS: z.number().positive(),
        accelPerS: z.number().nonnegative(),
        fallPerS: z.number().nonnegative(),
        band: Frac,
        bandNarrowPerLevel: Chance,
        slipsAt: Count,
      }),
      saw: z.strictObject({
        strokesPerS: z.number().positive(),
        strokeS: z.number().positive(),
        strokeFasterPerLevelS: Seconds,
        band: Frac,
        bandNarrowPerLevel: Chance,
        handBandMult: Frac,
        jamsAt: Count,
      }),
      sharpen: z.strictObject({
        band: Frac,
        bandNarrowPerLevel: Chance,
        wobble: z.number().nonnegative(),
        wobblePerLevel: z.number().nonnegative(),
        pushPerS: z.number().positive(),
        limitMult: z.number().gt(1),
      }),
      forage: z.strictObject({
        patchMin: Count,
        patchMax: Count,
        lookAlikes: z.number().nonnegative(),
        lookAlikesPerLevel: z.number().nonnegative(),
        tell: Frac,
        tellNarrowPerLevel: Chance,
      }),
      dig: z.strictObject({
        digsPerS: z.number().positive(),
        ratePerS: z.number().positive(),
        rateJitter: Chance,
        band: Frac,
        bandNarrowPerLevel: Chance,
        breaksAt: Count,
      }),
    }),
  }),
  /**
   * Round 8 (GDD 3.26, 7M): the shelf reader. A shelf of books shows `spinesMin` to `spinesMax` spines (owner, A200
   * round 2); no page of `lore.json` is longer than `pageMaxChars`, so the first page reads whole at 1280x720 and on
   * a phone.
   */
  reader: Section({ spinesMin: Count, spinesMax: Count, pageMaxChars: Count }),
  /**
   * Round 7 (GDD 3.3): the Daily Train of a map with a `station`. It stops `arriveAtS` into each day and delivers
   * `deliveryAfterS` later; the seats of the hub within `hearTiles` of the platform hear it.
   */
  /** Round 10 (C1, GDD 3.3): `dusk.leaveAtS`, the Dusk Train's leaving, into dusk. */
  train: Section({
    arriveAtS: z.number().nonnegative(),
    deliveryAfterS: Seconds,
    hearTiles: Tiles,
    dusk: z.strictObject({ leaveAtS: z.number().nonnegative() }),
  }),
  /** Round 10 (C1, GDD 3.22): a seat the morning train brings back arrives with `hp` health. */
  /** C2 (GDD 3.23): the fare a return owes the line, the pay cut while it is owed, and the target to clear it. */
  respawn: Section({
    hp: z.number().int().positive(),
    fareDebt: z.number().int().positive(),
    wageMult: Frac,
    clearTargetDays: z.number().positive(),
    /** C2b: an owing seat's look makes its shop ask this much more; the Clerk's errand is held this long. */
    priceMult: z.number().min(1),
    errandS: z.number().positive(),
    /** C3: an owing look's stall stocks this much of its day's stock. */
    stockMult: Frac,
  }),
  /** Round 10 (C3, GDD 3.23): a stall's day's stock of each item, one per seat and at least `stallStockMin`. */
  townWork: Section({
    stallStockPerSeat: z.number().positive(),
    stallStockMin: z.number().int().nonnegative(),
  }),
  /**
   * Round 10, D6a (GDD 3.22, logic-table 8.2): armour. `tierMult` is the damage factor of an item's `armor.tier` by
   * slot; the factors of the worn items and the Lodge's `creatureDmg` perk multiply, and the damage never falls below
   * `cap` of what the row would have dealt.
   */
  armor: Section({
    tierMult: z.strictObject({
      body: z.array(Frac).min(1),
      head: z.array(Frac).min(1),
    }),
    cap: Frac,
  }),
  /**
   * Round 10 (C5, GDD 3.8): Paint The Town Red. `winUnique` is a fraction: the Killers' combined unique kills must reach
   * ceil(`winUnique` x the NPC seats at the deal), at least 1.
   */
  paintTown: Section({ winUnique: Frac }),
  /**
   * Story mode (GDD 3.34): the seconds the player must share a scene with the seat holding a card, in a world phase,
   * for `story.company` to be heard (arc E10; the shape of the conversion's shared time, 3.20).
   */
  story: Section({ companyS: z.number().positive() }),
  /**
   * Story R3 (GDD 3.20, DECISIONS A602): the Medium's rite. The Medium stands at `site` (a scene and one of its
   * spawns: data, so the map revamp moves it without code); a shade within `reachTiles` of it starts the rite, which
   * runs `holdS` and cannot be interrupted. Story R5: the returned martyr's buff until dusk multiplies its speed by
   * `buff.speedFactor` and its maximum health by `buff.maxHpFactor`. Story R6: while the dealt Vicar wears it, every
   * other seat within `aura.tiles` gains `aura.faithPerS` Faith a second.
   */
  rite: Section({
    holdS: Seconds,
    reachTiles: Tiles,
    site: z.strictObject({ scene: z.string().min(1), spawn: z.string().min(1) }),
    buff: z.strictObject({ speedFactor: z.number().min(1), maxHpFactor: z.number().min(1) }),
    aura: z.strictObject({ tiles: Tiles, faithPerS: z.number().positive() }),
  }),
  /**
   * Story I9 (GDD 3.23, DECISIONS A606; round 10 scope I9): conversion. A seat is converted once its private Faith
   * reaches `faithAt`. The Vicar's sermon is a hold of `sermonS` at the hub's bell, again `sermonCooldownS` after one ends; every other seat that
   * stands within `sermonTiles` of the bell for at least `listenS` of it gains `sermonFaith`, once a day.
   */
  conversion: Section({
    faithAt: z.number().int().positive(),
    sermonS: Seconds,
    sermonCooldownS: Seconds,
    sermonTiles: Tiles,
    listenS: Seconds,
    sermonFaith: z.number().int().positive(),
  }),
  /**
   * Round 10 (GDD 3.24, T6): the mood hooks. A seat or figure whose mood is not Calm narrows its next work trip with
   * this chance (`moodPool`): Scared to its home or a lit scene, Hungry to the bakery, Angry to the scene of the seat it
   * is angry at, Desperate to a scene nobody stands in.
   */
  moodHooks: Section({ chance: Chance }),
  /**
   * Round 10, C4 (GDD 3.33): the Hitman's arrival. By the human seats at the deal (3 to 10; fewer never draws him),
   * the chance he `comes` and, if he does, the chance the turned seat is `human`; he comes on a day in `days`
   * (inclusive, uniform), at that day's `train.delivery`. His contract stays open for `contractDays` days from the
   * turning day; with no kill by the last one's Dusk Train it lapses (C4b).
   */
  hitman: Section({
    byHumans: z.record(
      z.enum(['3', '4', '5', '6', '7', '8', '9', '10']),
      z.strictObject({ comes: Chance, human: Chance }),
    ),
    days: z.tuple([z.number().int().positive(), z.number().int().positive()]),
    contractDays: z.number().int().positive(),
    /** The turned seat's stall stocks this of a day's stock; it equals `respawn.stockMult` (F4 b1, C4c). */
    dormantOutput: Frac,
  }),
  /**
   * Round 10, C4c (GDD 3.33, F4 b2 to b5): at every morning delivery, `atOnce` (inclusive) seats wearing a stall's look
   * are struck by a hardship, each of a `kinds` row, and run thin and dear for `recoverS`, as the Hitman's turned seat.
   */
  hardship: Section({
    atOnce: z.tuple([z.number().int().nonnegative(), z.number().int().positive()]),
    recoverS: Seconds,
    kinds: z.array(z.enum(['robbed', 'harvest', 'fined', 'rent', 'illness', 'shipment'])).min(1),
    /**
     * C4d (seams.md 3 row 37): at each trip an NPC seat picks, the chance it goes to read the Clerk's rent ledger, on its
     * own stream: `before` the Hitman's arrival line has gone out, `after` it (a public trigger).
     */
    readLedger: z.strictObject({ before: Chance, after: Chance }),
  }),
  /** Round 6 (GDD 3.13, 3.18): the client's scene transitions, in seconds, the whole cover-and-lift (GDD 3.13). */
  ui: Section({
    transitionS: z.strictObject({ fade: Seconds, iris: Seconds, wipe: Seconds }),
    /** The loading screen shows only once a load has run `showAfterS`, and changes its tip every `tipEveryS`. */
    loading: z.strictObject({ showAfterS: z.number().positive(), tipEveryS: z.number().positive() }),
  }),
  ghosts: Section({ wispsPerCycle: z.number().int().nonnegative() }),
  /** Round 7 (GDD 3.20): the four vendettas' seconds and counts. */
  vendettas: Section({
    /** World-phase seconds the Zealot shares a scene with the Vicar's seat before the doubt is sown. */
    conversion: z.strictObject({ shareS: Seconds }),
    /** The Activist's still seconds at one task target, the targets wanted, the finished real tasks undone. */
    sabotage: z.strictObject({
      tamperS: Seconds,
      stations: z.number().int().positive(),
      undoTasks: z.number().int().nonnegative(),
    }),
    /** The Bandit's seconds alone at the loaded strongbox. */
    heist: z.strictObject({ crackS: Seconds }),
    /** The Knife's extra rest after a strike on anyone but a living contract target. */
    contract: z.strictObject({ offTargetRestS: Seconds }),
  }),
  /** Round 8 (GDD 3.23), 8C's keys. */
  economy: Section({
    /** A purse of this many Scrip or more reads "a heavy purse" at inspect. */
    heavyPurse: z.number().int().positive(),
    /** The wage of one finished task, real or fake alike. */
    taskWage: z.number().int().nonnegative(),
    /** The share of every bank balance a cracked strongbox carries off (rounded down per seat). */
    heistShare: z.number().min(0).max(1),
    /** The hold that picks up a coins node on the ground (all of it). */
    coinPickupS: z.number().positive(),
  }),
  chat: Section({
    /** A `chat.say` line is cut to this many characters (GDD 3.5). */
    maxChars: z.number().int().positive(),
    quickChatRadiusTiles: Tiles,
    quickChat: z.array(z.strictObject({ id: Id, text: z.string().min(1) })).min(8),
    /** A seat or figure barks at most once in this many seconds (round 10, M1; GDD 3.5), human or NPC alike. */
    quickGapS: Seconds,
  }),
  /** Round 10, M1 (GDD 3.5 "Barks"): when NPC seats and figures bark a pool line, and at what. */
  bark: Section({
    /** The gap to an idle bark, drawn per actor; its minimum is `chat.quickGapS`, so it reaches the human's rate. */
    idleGapS: z.strictObject({ min: Seconds, max: Seconds }),
    /** The chance an actor that sees a shared moment barks at it. */
    reactChance: z.number().min(0).max(1),
    /** The delay from the moment to the bark, drawn per actor. */
    reactDelayS: z.strictObject({ min: Seconds, max: Seconds }),
    /** A wolf within this many tiles of an actor is a moment. */
    wolfTiles: Tiles,
    /** Per moment, the pool ids its barks draw from. */
    moments: z.strictObject({
      bell: z.array(Id).min(1),
      wolf: z.array(Id).min(1),
      lantern: z.array(Id).min(1),
    }),
  }),
  /** Round 8 (GDD 3.8 "Meeting notes", 3.25), 8T's keys. */
  talk: Section({
    /** A seat writes at most one note in this many seconds, human or NPC alike. */
    noteGapS: Seconds,
    /** A seat writes at most this many notes in one meeting. */
    notesPerMeeting: z.number().int().positive(),
    npc: z.strictObject({
      /** The notes an NPC seat means to write in a meeting, drawn per meeting from its `talk` stream. */
      notesPerMeeting: z.strictObject({
        min: z.number().int().nonnegative(),
        max: z.number().int().nonnegative(),
      }),
      /** When they fall: fractions of the discussion plus the vote time, from the discussion's first tick. */
      windowFrac: FracSpan,
      /** Red herrings a meeting (GDD 3.25 "Misdirection"): this many living NPC seats' first notes. */
      herringsPerMeeting: z.strictObject({
        min: z.number().int().nonnegative(),
        max: z.number().int().nonnegative(),
      }),
      /** The chance that any other NPC note is small talk. */
      smallTalkChance: Chance,
    }),
    /** The model's notes (GDD 3.25 "Talk"), only with the server key: a late answer gives the template line. */
    model: z.strictObject({
      /** A call not answered in this many seconds gives the template line. */
      timeoutS: z.number().positive(),
      /** Per match, at most this many calls and this many tokens, in and out; past either, templates only. */
      callsPerMatch: z.number().int().nonnegative(),
      tokensPerMatch: z.number().int().nonnegative(),
      /** `max_tokens` of one call. */
      maxTokens: z.number().int().positive(),
      /** A line longer than this is thrown away for the template. */
      maxChars: z.number().int().positive(),
      /** The meeting so far, as the model reads it: the last this many lines. */
      transcriptLines: z.number().int().positive(),
    }),
  }),
  /**
   * Round 10, A12 (GDD 3.30): the slots of a seat's inventory. `items.inventorySlots` is the hotbar and the pack
   * together; the first `hotbar` of them are the hotbar. The `belt` slots take tools only.
   */
  inventory: Section({ hotbar: z.number().int().positive(), belt: z.number().int().nonnegative() }),
  /**
   * Round 10, B8 (GDD 3.31, seams.md 3 row 10): Walk with me. Every answer reaches the asker `answerS` after the ask,
   * whoever answers; an NPC seat or a townsperson says yes with `yesChance` (times `scaredMult` while Scared); a
   * figure partner follows within `followTiles`; a pair apart for `apartS` ends.
   */
  pairing: Section({
    answerS: Span,
    yesChance: Chance,
    scaredMult: z.number().positive(),
    followTiles: Tiles,
    apartS: Seconds,
  }),
  /**
   * Round 10, B3 (GDD 3.31, F4 2.1): petitions. A petition needs ceil(`othersPct` x the living, free humans, every
   * seat counted) other signatures within `openS`, the bar fixed at open; a lapse gives the accused and the opener
   * `cooldownS`; at most `maxEntries` entries attach; at `constableAtHumans` humans or fewer when it opens, a
   * Constable signs once on `constableMatches` backed matches.
   */
  petition: Section({
    othersPct: Chance,
    openS: Seconds,
    cooldownS: Seconds,
    maxEntries: z.number().int().positive(),
    constableAtHumans: z.number().int().positive(),
    constableMatches: z.number().int().positive(),
  }),
  /** Round 10, B4 (GDD 3.31): a manhunt runs `durationS` from the warrant's turn. */
  manhunt: Section({ durationS: Seconds }),
  /** Round 10, B5 and D8 (GDD 3.27): a cuffed seat walks `walkS` to the county jail's cell, where it may work out. */
  jail: Section({
    walkS: Seconds,
    /** D8: the gym's tap board, and the Strength it gives (damage added to a strike, for the match). */
    gym: z.strictObject({ difficulty: z.number().int().min(1).max(5), damage: z.number().int().positive() }),
    /** D8: the yard fight's crates board (right and inside `boardS` wins), what a loss costs, what a win pays. */
    yard: z.strictObject({
      difficulty: z.number().int().min(1).max(5),
      boardS: Seconds,
      maxHpLoss: z.number().int().positive(),
      maxHpFloor: z.number().int().positive(),
      purse: z.number().int().positive(),
    }),
    /** D8: scrubbing's pour board and its wage (the hour off the sentence is NFY, GDD 3.27). */
    scrub: z.strictObject({ difficulty: z.number().int().min(1).max(5), wage: z.number().int().positive() }),
  }),
  /**
   * Round 10, B6a (GDD 3.8): the Tribunal's steps (`chargeS`, `caseS`, `defenceS`, then `phases.revealS` and
   * `phases.immunityS`), the matches that prove a charge (`convictAt`) and murder (`murderAt`), the grace a dismissed
   * accused has from a new petition, and the fines a charge sets (B6a: from the charge alone).
   */
  trial: Section({
    chargeS: Seconds,
    caseS: Seconds,
    defenceS: Seconds,
    convictAt: Count,
    murderAt: Count,
    acquittalGraceS: Seconds,
    theftFine: Count,
    trespassFine: Count,
    rumourFine: Count,
  }),
  /**
   * Round 10, B1 (GDD 3.24, F4 2.2): the guard figures, the Constables and the Company Clerk. A guard walks only the
   * stations within `leashTiles` of its post and keeps after a seat that struck it for `angerS`, while that seat
   * stays within the leash.
   */
  guard: Section({ leashTiles: Tiles, angerS: Seconds }),
  /**
   * Round 10, K3 (GDD 3.5, I28, I29): Handcuffs cut a cuff hold to `handcuffsHoldMult` of `law.cuffHoldS`; an NPC seat
   * lights a light it holds a delay within `npcLightDelayS` after the rule a human would follow says to (dusk, night,
   * a dark scene), drawn on `npcTiming`.
   */
  kit: Section({ handcuffsHoldMult: Chance, npcLightDelayS: Span }),
  /**
   * Round 10, B2 (GDD 3.31): the law. The Constables verify a clue `speedMult` times a Detective's rate (its
   * `clues.collectHoldS`) and post a briefing `briefingAfterS` after it appears. A cuff is a hold of `cuffHoldS`
   * (B4); a Constable's takes `cuffHoldS / speedMult`. The Constables file their own petition on the briefings of the
   * last `fileWindowS` (B3c).
   */
  law: Section({
    speedMult: z.number().positive(),
    briefingAfterS: Seconds,
    cuffHoldS: Seconds,
    fileWindowS: Seconds,
  }),
  /** Round 10, A7 (GDD 3.32): sleeping through the night. */
  sleep: Section({
    /** Every active player asleep this long ends the night. */
    confirmS: Seconds,
    /** The tavern bed's price, paid from the purse when the sleeper lies down. */
    innBedScrip: z.number().int().nonnegative(),
    /** Round 10, A7b: the share of maximum stamina each kind of bed restores at the dawn its sleeper sleeps to. */
    restore: z.strictObject({
      bed: z.number().min(0).max(1),
      cot: z.number().min(0).max(1),
      innBed: z.number().min(0).max(1),
    }),
    /** The effects the tavern bed cures at that dawn (`effects.json` ids). */
    innBedCures: z.array(EffectKey),
    /** The Faith a night on the chapel cot gives, unless the chapel bars the sleeper. */
    cotFaith: z.number().int().nonnegative(),
    /** The last active player awake, alone this long while the rest sleep, is Exhausted the next day. */
    holdoutGraceS: Seconds,
  }),
  /**
   * Round 10, K6 (GDD 3.5, seams.md 3 row 31): a set snare is sent to its layer and to seats within `seeTiles` of it.
   * The hold is `abilities.json` `snare.params.holdS`, then Slowed.
   */
  snare: Section({
    seeTiles: Tiles,
    /**
     * K6b (GDD 3.12): an NPC seat outdoors sets the Snare it holds by `setChancePer10s`; at a stall that sells one it
     * buys a Snare by `buyChance`; it frees a held seat it sees with its Rope by `ropeChance`, one roll per held seat.
     */
    npc: z.strictObject({ setChancePer10s: z.number().min(0), buyChance: Frac, ropeChance: Frac }),
  }),
});
export type BalanceFile = z.infer<typeof BalanceFile>;
