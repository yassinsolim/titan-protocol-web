# Titan Protocol

[![CI](https://github.com/yassinsolim/titan-protocol-web/actions/workflows/ci.yml/badge.svg)](https://github.com/yassinsolim/titan-protocol-web/actions/workflows/ci.yml)

Third-person mech combat in the browser. Build a mech, break your rival's stance, then take on GOLIATH-09 and SERAPH-X.

**Play: https://yassinsolim.github.io/titan-protocol-web/**

![A mech facing GOLIATH-09 across the arena](docs/raid.png)

- **Garage:** three frames, six arm weapons, three shoulder pods, five paints and seven accents. Weight, energy draw and plating change how the mech moves, lasts and staggers. "Share this mech" copies a link that opens the garage with the same build.
- **Ranked duels** against three rivals with their own builds and habits. They react in 170 to 260 ms, overshoot when you boost, and only know what they have seen.
- **Boss raids:** GOLIATH-09, a four-legged walker, and SERAPH-X, which flies, dives with two wing-blades and sends out four laser funnels you can shoot down. Both announce each attack and go into overdrive at half armor.
- **Endless gauntlet:** growing waves, with a boss every fifth one.
- Pillars lose their cladding panel by panel and collapse, so cover does not last.

Needs WebGL 2. The best times, high score and loadout are kept in your browser.

## Controls

| Action | Keyboard and mouse | Gamepad |
| --- | --- | --- |
| Move, look | WASD, mouse | Sticks |
| Left and right arm | Left and right button | LT, RT |
| Left and right pod | Q, E | LB, RB |
| Quick boost | Shift | B |
| Jump-jets | Space | A |
| Repair kit | R | X |
| Next target | Tab | Y |
| Photo mode | P | View |
| Pause | Esc | Menu |
| Sound | M | |

Phones get on-screen controls.

## How fights work

Hits fill the target's stagger bar. At 100% it is stunned for 2.4 seconds and takes double damage. The bar drains when you stop hitting, so keep the pressure on and save a heavy weapon for the break.

A quick boost lets shots pass through for a quarter of a second (a third for the Valkyrie) and shakes off missiles within 40 metres.

## Development

Node 24.

```sh
npm install
npm run dev
npm test                      # simulation, AI and save tests
npm run build
npx playwright install chromium
npm run test:e2e              # plays dist/ in Chromium; needs a GPU
npm run test:e2e -- --smoke   # short version for software rendering
```

The simulation in `src/combat` and `src/modes` does not touch the page or the renderer, so the tests run whole fights in Node. Models, textures and sounds are generated in code; the only bundled asset is the Saira font (SIL OFL).

## License

[MIT](LICENSE)
