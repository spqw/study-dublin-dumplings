# Dublin Dumpling Dash - Continuous Improvement Goals

## Current State
A Three.js 3D web game where you control a little character exploring Dublin, collecting giant floating dumplings. Built with pnpm, TypeScript, and Vite.

## Tech Stack
- Three.js for 3D rendering
- TypeScript + Vite for build
- pnpm for package management

## Improvement Areas (pick the next most valuable)

### Gameplay
- Add a scoring system with combos for collecting multiple dumplings quickly
- Add a timer / survival mode / different game modes
- Add dumpling varieties (steamed, fried, soup dumplings) with different point values
- Add obstacles (delivery bikes, double-decker buses, rain puddles)
- Add power-ups (speed boost, magnet to attract dumplings, double points)
- Add levels that progressively get harder
- Add a minimap showing dumpling locations
- Add particle effects when collecting dumplings
- Add sound effects and background Irish music (Web Audio API)

### Visual Polish
- Improve the Dublin skyline with more landmarks (GPO, Trinity College, Temple Bar)
- Add animated clouds and weather effects (rain, fog - very Dublin!)
- Improve character animation (arm swing, run cycle)
- Add day/night cycle with beautiful lighting transitions
- Add reflections in the River Liffey
- Improve building textures and variety
- Add shopfront signs and details
- Add animated NPCs walking around

### Technical
- Add physics with a lightweight physics engine (cannon-es or rapier)
- Optimize rendering with instanced meshes for repeated geometry
- Add mobile touch controls
- Add procedural city generation for infinite exploration
- Add loading screen with progress bar
- Performance optimization (LOD, frustum culling)

### Fun Extras
- Add a leaderboard (localStorage)
- Add achievements ("Collect 100 dumplings", "Visit The Spire", etc.)
- Add a shop to spend dumplings on cosmetics
- Add multiplayer support (basic - show other players)
- Add photo mode to take screenshots

## Rules
- Keep it fun and whimsical
- Maintain the Dublin theme throughout
- Each approach should focus on ONE improvement area and do it well
- All changes must compile with `pnpm run build`
- Test in browser to verify visual results
- Commit working changes with descriptive messages
