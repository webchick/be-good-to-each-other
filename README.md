<img src="editions/pills/icon.svg" width="64" height="64" alt="">

# Be Good to Each Other

A falling-capsule puzzle game for two to four players, or one on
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

- **Rain:** clear two or more lines in one go and loose halves fall on another
  rain player. Theirs can fall on you.
- **Umbrella:** no rain in, no rain out. Just you and the germs.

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

## Code

- `public/engine.js`: the rules, with no DOM or network
- `public/client.js`, `public/render.js`: rooms, controls and drawing
- `server.js`: static files, rooms, rain routing and results
- `npm test`: rules and server tests
