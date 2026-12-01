// The mini-games of the main mode's task stations (GDD 3.16). They came from the quick mode's station rooms,
// which left the game with it (DECISIONS A115). Since 7M's PR 5 the nouns are the station's
// (`minigames.json` `skin`): {station} is its object, {piece} what the hands move.

export const MINIGAME_COPY = {
  'minigame.crates.hint':
    'Drag each {piece} onto the {station} ({steps} in all), then stop the needle in the band.',
  'minigame.crates.dial': 'Stop the needle',
  'minigame.crates.load': 'Load a {piece}',
  'minigame.crates.stop': 'Stop',
  'minigame.pour.hint': 'Hold to pour. Let go with the level inside the line.',
  'minigame.pour.spilled': 'Too much. The bowl is empty again.',
  'minigame.pour.hold': 'Hold to pour',
  'minigame.slide.hint': 'Slide each {piece} into the glowing slot ({steps} in all).',
  'minigame.slide.next': 'Slide in the next {piece}',
  'minigame.stoke.hint': 'Tap to feed the fire. Hold the needle in the band for {holdS} s.',
  'minigame.stoke.tap': 'Feed {piece}',
  'minigame.stoke.progress': '{s} s held',
  // Round 7 (7M, GDD 3.16): the tap.
  'minigame.tap.hint': 'Tap as the marker crosses the band, {steps} times running.',
  'minigame.tap.tap': 'Tap',
  'minigame.tap.progress': '{hits} of {steps}',
  'minigame.tap.miss': 'Missed. From the top.',
  // Round 10 (D5b, GDD 3.29): the lock-pick.
  'minigame.lockpick.hint':
    'Choose a pin, lift it, then press the pick lightly and let go when you feel a click. Press too hard and the pick snaps.',
  'minigame.lockpick.press': 'Hold the pick',
  'minigame.lockpick.progress': '{set} of {pins} pins set',
  'minigame.lockpick.miss': 'It slips back.',
  'minigame.lockpick.snap': 'The pick snaps.',
  // GDD 3.35 (A620): the station kinds. Phase 1 gives each a hint and one control; the kind's builder asks the
  // coordinator for more lines (SHARED FILE: builders do not edit it).
  'minigame.dice.hint': 'Lay {stake} Scrip and throw against the house. You cannot lose more than you lay.',
  'minigame.dice.act': 'Throw the dice',
  'minigame.dice.won': 'The house pays.',
  'minigame.dice.lost': 'The house takes it.',
  'minigame.cards.hint': 'Lay {stake} Scrip and turn against the house. You cannot lose more than you lay.',
  'minigame.cards.act': 'Turn your hand',
  'minigame.cards.won': 'The house pays.',
  'minigame.cards.lost': 'The house takes it.',
  'minigame.well.hint': 'Drop a coin and watch the meter. This one costs {price} Scrip.',
  'minigame.well.act': 'Drop the coin',
  'minigame.well.won': 'Something comes up with the bucket.',
  'minigame.well.lost': 'The water keeps it.',
  'minigame.darts.hint': 'Throw each {piece} at the {station} and reach the score.',
  'minigame.darts.act': 'Throw',
  'minigame.knead.hint': 'Push and fold the {piece} in the {station}. Rush it and it tears.',
  'minigame.knead.act': 'Push and fold',
  'minigame.rake.hint': 'Rake the bed of the {station} flat, then set each billet on the glow.',
  'minigame.rake.act': 'Rake and set',
  'minigame.peel.hint': 'Slide each {piece} into the {station} and pull it before it burns.',
  'minigame.peel.act': 'Slide and pull',
  'minigame.fishing.hint': 'Watch the {piece}. Strike when it dips, then reel without snapping the line.',
  'minigame.fishing.act': 'Strike and reel',
  'minigame.measure.hint': 'Pour each {piece} onto the {station}, to the mark and no further.',
  'minigame.measure.act': 'Pour the dose',
  'minigame.bell.hint': 'Pull the {piece} on the swing. A short pull is a weak clang.',
  'minigame.bell.act': 'Pull',
  'minigame.safe.hint': 'Turn the {station} and feel each {piece} set.',
  'minigame.safe.act': 'Turn the dial',
  'minigame.cipher.hint':
    'Turn the wheels until the pencilled {piece} shows and the word reads true, then send it in clear.',
  'minigame.cipher.act': 'Send in clear',
} as const;

export type MinigameCopyId = keyof typeof MINIGAME_COPY;
