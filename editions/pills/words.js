// Every phrase that differs between editions. index.html uses these as {{name}}.
export default {
  title: 'Be Good to Each Other',
  themeColor: '#c3d5e1',
  lede: 'Two to four players, one bottle of germs each. First to clear them all wins.',
  ruleMatch: 'Line up four or more of a color, across or down. Germs and capsule halves both count.',
  ruleFall: 'Loose halves fall after a clear, and can set off another one.',
  ruleWin: "Clear every germ first, or be the last one standing, to win. If your bottle fills to the neck, you're out.",
  ruleRain: 'Clear two or more lines in one go and loose halves fall on another player. Theirs can fall on you.',
  ruleUmbrella: 'No rain in, no rain out. Just you and the germs. Everyone picks for themselves.',
  challenges: {
    wind: {
      short: 'Every eighth capsule, a gust pushes loose top halves one step.',
      full: 'Every eighth capsule, a gust blows across your bottle. If the top of a column is a loose half, it slides one step sideways, if there’s room. Whole capsules and germs stay put. An arrow above your bottle shows which way the wind will blow, and counts down to it.',
    },
  },
  germ: 'germ',
  germs: 'germs',
  germsLabel: 'Germs',
  bottle: 'bottle',
  allClear: 'Every last germ is gone.',
};
