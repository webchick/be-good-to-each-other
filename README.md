<img src="editions/pills/icon.svg" width="64" height="64" alt="">

# Be Good to Each Other

A falling-capsule puzzle game for two to eight players, or one on
your own, in the browser. Line up
four of a color to clear the germs in your bottle. First to zero wins, and
everyone else gets to finish. If everyone else tops out first, the last player
standing wins and can choose to finish their bottle. Players who are out can click
a bottle to watch it up close.

Once two players are ready, the rest have 30 seconds. Then the round starts, and
anyone who isn't ready sits it out.

Before each round, every player picks their own germ count, speed and weather.
Speeds follow the original NES game, getting faster every ten capsules unless a
player turns that off.

- **Rain:** when another player clears two or more lines in one go, loose halves can
  fall on you.
- **Umbrella:** keeps you dry. Your own big clears still rain on anyone who chose rain.

Every germ scores points: more at faster speeds, and double for each extra one in the
same move. A family can keep its own private high score board.

**Challenge modes** are optional twists, off by default. Each player picks their own:

- **Wind:** after every eighth piece, a gust pushes the loose piece on top of each
  column one step sideways. An arrow shows which way it will blow.

Got a zany idea for another? [ARCHITECTURE.md](ARCHITECTURE.md#challenge-modes) shows
how to add one.

## Run it

Needs Node 20 or newer.

    npm install
    npm start

Open http://localhost:3000, start a room and share the invite link. To play with
other devices, open the site at an address they can reach, not `localhost`.

## Controls

| Player on this device | Move | Turn |
|---|---|---|
| 1 | ← ↓ → | ↑ or / |
| 2 | A S D | W or Q |
| 3 | J K L | I or U |
| 4 | Numpad 4 5 6 | Numpad 8 or 7 |

Esc pauses for everyone. Phones get on-screen buttons. Game controllers map to
players in order, though they haven't been tried on real hardware yet.

## Host it on Render

Create a Web Service from this repo with build command `npm install` and start
command `npm start`. Keep it to one instance: rooms live in memory, so a restart
clears rooms and win counts.

For a high score board, add two environment variables:

- `FAMILY_KEY`: a long random password. `openssl rand -hex 16` makes a good one.
- `DATABASE_URL`: the address of a Postgres database, such as a free one from
  [Neon](https://neon.com). Render's own free database is deleted after a month or so.

Then open `https://your-site/#family=<the key>` on each family member's device, once.

To show the game in public, add a different key as `STREAM_KEY`. `https://your-site/#stream=<the key>`
has its own board, and changing the key starts an empty one.

## Two editions

- **Pill bottle** (`npm start`) is the one described above.
- **Storm clouds** (`npm run start:clouds`) has kites, clouds and a wider sky.

They share every feature and setting. See [ARCHITECTURE.md](ARCHITECTURE.md) for how it all
fits together, and `npm test` to check it.

For a hands-on version, download [docs/under-the-hood.html](docs/under-the-hood.html) and open
it in a browser. It runs the real engine, with code to poke at. Part two is
[docs/dropouts-and-weather.html](docs/dropouts-and-weather.html).

## License

Copyright (C) 2026 Angie Byron and contributors.

This is free software under the [GNU Affero General Public License](LICENSE),
version 3 or later. You can use, change, share and sell it. If you share a changed
version, or let people play one online, you must offer them its source code under
the same license.

The license covers the code and art, not the name. If you publish your own version,
please call it something else.

Want to help? See [CONTRIBUTING.md](CONTRIBUTING.md).
