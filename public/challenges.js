// Optional twists. Every one is off until a player turns it on for themselves.
//
// To add one:
//   1. List it here, with an icon from index.html.
//   2. Describe it in each edition's words.js, under `challenges`, `short` and `full`.
//   3. Make it happen in engine.js, where `this.challenges.has('its id')`.
// The switches, instructions and server checks all come from this list.
export const CHALLENGES = {
  wind: { name: 'Wind', icon: 'wind' },
};
