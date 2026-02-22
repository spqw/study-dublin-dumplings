# Dublin Dumpling Dash

## Project Structure
```
src/
  main.ts      - Entry point, game loop, camera, renderer
  scene.ts     - Scene setup (lights, ground, sky, fog)
  player.ts    - Player character (movement, jumping, mesh)
  dublin.ts    - Dublin city generation (buildings, landmarks, river)
  dumplings.ts - Dumpling spawning, collection, animation
  input.ts     - Keyboard input handling
```

## Tech Stack
- **3D**: Three.js
- **Build**: Vite + TypeScript
- **Package Manager**: pnpm

## Commands
- `pnpm run dev` - Start dev server (port 5173, --host 0.0.0.0)
- `pnpm run build` - Type-check + build for production
- `pnpm run preview` - Preview production build

## Conventions
- All game objects are classes in separate files
- Scene management: objects add themselves to the scene in constructors
- Animation: update(delta) pattern with THREE.Clock
- Irish/Dublin theme throughout (Georgian architecture, green colors, landmarks)
- Keep Three.js geometry procedural (no external model files needed)

## Key Design Decisions
- Procedural geometry only (no GLTF/OBJ loading) for simplicity
- Third-person camera with smooth follow
- Arcade-style movement (WASD + space to jump)
- Dumplings float, bob, rotate, and emit steam particles
