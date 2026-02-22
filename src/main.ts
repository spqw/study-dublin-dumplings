import * as THREE from 'three';
import { createScene } from './scene';
import { Player } from './player';
import { DublinCity } from './dublin';
import { DumplingManager } from './dumplings';
import { InputManager } from './input';
import { ScoringSystem } from './scoring';
import { HUD } from './hud';

// Setup renderer
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.2;
document.body.appendChild(renderer.domElement);

// Setup scene
const { scene, camera, sunLight } = createScene();

// Setup camera
camera.position.set(0, 15, 20);
camera.lookAt(0, 0, 0);

// Create game objects
const dublin = new DublinCity(scene);
const player = new Player(scene);
const dumplingManager = new DumplingManager(scene);
const input = new InputManager();
const scoring = new ScoringSystem();
const hud = new HUD();

// Initialize HUD with saved high score
hud.updateHighScore(scoring.highScore);

// Clock
const clock = new THREE.Clock();

// Camera offset from player
const cameraOffset = new THREE.Vector3(0, 12, 18);
const cameraLookOffset = new THREE.Vector3(0, 2, 0);

// Suppress unused variable warning — dublin is constructed for side effects
void dublin;

function animate() {
  requestAnimationFrame(animate);

  const delta = Math.min(clock.getDelta(), 0.05);

  // Update player
  player.update(delta, input);

  // Update dumplings
  dumplingManager.update(delta);

  // Update scoring timers
  scoring.update(delta);

  // Check dumpling collection — now returns rich info per dumpling
  const collected = dumplingManager.checkCollection(player.position, 2.5);
  for (const c of collected) {
    const { earned, multiplier } = scoring.addCollection(c.points);

    // Show floating score text at the dumpling's world position
    hud.showFloatingScore(c.worldPosition, camera, earned, multiplier, c.type);

    // Pulse combo display on each collection
    if (multiplier >= 2) {
      hud.pulseCombo();
    }
  }

  // Update HUD every frame
  hud.updateScore(scoring.score);
  hud.updateHighScore(scoring.highScore);
  hud.updateCombo(scoring.combo, scoring.comboTimerRatio);

  // Smooth camera follow
  const targetCamPos = player.position.clone().add(cameraOffset);
  camera.position.lerp(targetCamPos, 3 * delta);

  const lookTarget = player.position.clone().add(cameraLookOffset);
  camera.lookAt(lookTarget);

  // Update sun to follow player (keeps shadows nice)
  sunLight.position.set(
    player.position.x + 30,
    40,
    player.position.z + 30
  );
  sunLight.target.position.copy(player.position);
  sunLight.target.updateMatrixWorld();

  renderer.render(scene, camera);
}

// Handle resize
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

animate();
