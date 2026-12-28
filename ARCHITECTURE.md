# How it's built

One Node process serves a web page and keeps everyone in a room in step over
WebSockets. There is no build step and no framework. The only dependencies are `ws`,
and `pg` for the optional high score board.

```
  Ada's browser                 server.js                  Cy's browser
 ┌───────────────┐        ┌───────────────────┐        ┌───────────────┐
 │ plays Ada's   │ board  │ rooms and seats   │ board  │ draws Ada's   │
 │ board with    │ combo  │ who rains on whom │ rain   │ board, plays  │
 │ engine.js     │ end    │ winners, clocks   │ room   │ Cy's own      │
 └───────────────┘ ─────> └───────────────────┘ ─────> └───────────────┘
```

**The main idea: each browser plays its own board, and the server referees the
rest.** Your moves never wait for the network, so a slow connection only delays
how you see other people. The price is that the server trusts what browsers
report. That is fine among family or for a stream, but a lasting public leaderboard
would need the server to check each game.

## The files

| File | What it does |
|---|---|
| `server.js` | Serves the files. Runs rooms: seats, starting, pausing, rain, winners. |
| `scores.js` | The high score boards, in Postgres or in memory. |
| `public/engine.js` | The game itself. No screen, no network. |
| `public/client.js` | Connects the engine to the server, keys, touch, sound and page. |
| `public/challenges.js` | The list of challenge modes. |
| `public/render.js` | Draws boards on canvas: what every edition shares. |
| `public/index.html` | The page, with `{{words}}` the server fills in. |
| `public/style.css` | Layout, with colors and board shape as variables. |
| `editions/<name>/` | Everything that makes one version of the game look and play its own way. |
| `test/` | `engine` and `server` for pills and rooms, `clouds` for storm clouds, `scores` for the boards. |

`docs/` has a two-part interactive guide, which GitHub Pages
publishes at https://webchick.github.io/be-good-to-each-other/. After changing code it shows, commit, then run
`node docs/build.js` to refresh it.

A room holds eight players, up to four of them on one device. With five or more, the page
gets the `crowd` class: everyone else's board is drawn small, phones show a ranking until
you're out, and pages send their boards half as often, since each goes to everybody.

## Editions

The same game comes in two versions. A server runs one of them, chosen by the
`EDITION` environment variable.

| | `pills` (default) | `clouds` |
|---|---|---|
| Run it | `npm start` | `npm run start:clouds` |
| Board | 8 × 16 | 10 × 15 |
| Pieces | Halves stay joined after landing | Kites separate on landing |
| Speeds | The original NES table | Its own curve |
| For | The family web version | The app |

Each edition folder has five files:

- `rules.js`: board size, levels and speeds
- `look.js`: how to draw one cell, and the board's background
- `words.js`: every phrase that differs
- `skin.css`: changes to the shared stylesheet
- `icon.svg`

Two rules keep editions apart:

- **A server only serves its own edition.** The storm cloud version contains none
  of the pill version's art, words or rules, and a test checks that.
- **Rooms never mix editions,** because each edition has its own server.

**Features and settings are the same in both.** A new feature goes in `public/` and
`server.js`. Only looks, wording and numbers, like the board size, belong in an
edition.

Shared code uses the first version's names: a *germ* is whatever you're
clearing (a cloud, in storm clouds) and a *bottle* is one player's board.

## Dark mode

It follows the device until the player presses the moon or sun button. Colors are CSS
variables, set in `public/style.css` and again for dark under
`:root[data-theme=dark]`. An edition that changes colors in `skin.css` should set both.

## Challenge modes

Optional twists, all off by default, so the game starts out classic. Each player picks
their own, and they work in both editions. Wind is the first.

To add one:

1. List it in `public/challenges.js`, and add its icon to `index.html`.
2. Describe it in each edition's `words.js`, under `challenges`: `short` for How to play,
   and `full` for the panel where players turn it on.
3. Make it happen in `engine.js`, where `this.challenges.has('its id')`.

The switches, the instructions and the server's checks come from that list. The server
won't start if an edition forgets to describe one. If other players should see it
happening, add what they need to `snapshot()`, and check it in `cleanSnapshot()`.

Keep them fair: anything random should come from the round's seed, so everyone who
picks a challenge faces the same one.

## Scores

Only germs score. One is worth 100 points on slow, 200 on medium and 300 on fast, and
each extra germ in the same move, chain reactions included, doubles the last, up to
the sixth. `germPoints()` in `engine.js` is the whole rule.

There can be two private high score boards, one for the family and one for a stream.
Environment variables turn them on:

| Variable | Without it |
|---|---|
| `FAMILY_KEY`: any private text of 16 characters or more | No family board, and no sign of one |
| `STREAM_KEY`: a different key, the same length or more | No stream board |
| `DATABASE_URL`: a Postgres address | Scores last until the server stops |

- **The family link** is the site's address with `#family=<the key>`. The page keeps the
  key on that device and removes it from the address bar, so room invites don't carry
  it. Browsers never send the part after `#`, so it stays out of server logs.
- **The stream board** works the same way, with `#stream=<the key>`, so the game can be
  shown in public without the family's names. Each new `STREAM_KEY` starts an empty
  board. A device plays for one board at a time: the last link it opened.
- **Who counts:** a player's score is saved if their own device has the key. Others in
  the same room play as usual.
- **To lock out an old link,** change `FAMILY_KEY` and share the new one. Scores stay.
- **When a round ends** for a player, the server saves their score and sends back its
  rank. It skips scores that are impossible for the germs cleared or the time taken,
  but a determined cheat could still send a believable one.
- **If the database is down,** games go on. Saving is retried for a few seconds.
- Each edition has its own boards. They all share one table.

## The engine

`createEngine(rules)` returns a `Bottle` class. A bottle is a small state machine
that moves on by one tick, 60 times a second:

```
 fall ──lands──> settle ──> any lines? ──yes──> burst ──> settle ...
  ^                              │ no
  │                              v
  └──── next piece <── gust <── rain        (each at most once a turn, if due)
```

- **The board** is a flat array. Each cell is one number holding its kind (germ,
  single, half of a pair, bursting) and its color.
- **Fairness comes from the seed.** The server sends one random seed per round, so
  everyone gets the same pieces and the same wind.
- **Events** (`combo`, `rain`, `gust`, `cleared`, `out` and so on) are how the
  engine tells the client that something happened.
- **`snapshot()`** is the small bundle other screens need to draw the board.

With the wind challenge on, a gust blows after every eighth piece. It moves the top piece of each column one step if there's room, then things
fall as usual. Lines it makes count toward a combo. Lines made by someone else's
rain don't, so rain can't bounce back and forth.

## A round, start to finish

1. **Getting ready.** The round starts when everyone is ready. Once two are, the
   rest have 30 seconds, then sit out. A solo room can start with one.
2. **Playing.** Browsers send board snapshots, at most 20 a second, or
   10 with five or more players. Clearing two or
   more lines sends `combo`, and the server passes the rain to the next player who
   has rain on, taking turns so nobody is singled out.
3. **Finishing.** The first to clear wins. If everyone else is out first, the last
   player wins and has 20 seconds to choose whether to play on.
4. **Results.** When nobody is still playing, everyone sees the result and the room
   goes back to getting ready.

### Messages

All are JSON with a `t` for type.

| Browser to server | Meaning |
|---|---|
| `join` | Enter or create a room, with a board's key if there is one |
| `add`, `remove` | Another player on this device |
| `set` | Name, level, speed, speeding up, rain, challenges, ready |
| `board` | A snapshot of my board |
| `combo` | I cleared two or more lines |
| `end` | I cleared everything, or I'm out |
| `decide` | Last one standing: play on, or stop |
| `pause` | Pause or resume for everyone |

| Server to browser | Meaning |
|---|---|
| `welcome` | Your connection's id |
| `room` | The whole state of the room, sent on every change |
| `start` | Begin, with this seed |
| `board` | Someone else's snapshot |
| `rain` | Who rained on whom, and the colors |
| `scored` | Where your score landed on your board |
| `error` | Couldn't join, and why |

The server checks the shape and range of what it receives, and that a player only
acts for their own seats.

## When someone disconnects

- The server pings every 10 seconds, so a sleeping laptop is noticed within about 20.
- **Mid-round, their place is held:** 30 seconds if others are playing, 5 minutes if
  they're alone. Their page keeps the game paused, reconnects, and picks up where it
  was. After that, or if they left on purpose, their seat goes and the round carries
  on without them.
- The winner is remembered separately from the seats, so a winner who drops out has
  still won.
- The page keeps trying to reconnect. A private key held by each browser tab lets a
  returning player get their seat and win count back.
- Rooms live in memory. An empty one is kept for 5 minutes. **Restarting or deploying
  the server ends rounds between several players and clears win counts.** Solo games
  carry on, because the page has everything they need. High scores are safe. This is
  also why it must run as a single instance.

## Hosting

The family version runs on Render, which deploys every push to `main`. Storm clouds
would be a second Render service from this same repo, with `EDITION=clouds`. Both
would then update together from one push.

## Tests

`npm test` runs everything in a few seconds. The engine tests include random play
that checks the board never becomes inconsistent. The server tests start a real
server and connect real sockets to it. To test the scores against Postgres as well, give
it an empty database: `TEST_DATABASE_URL=postgres://... npm test`.
