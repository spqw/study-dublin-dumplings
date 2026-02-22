import * as THREE from 'three';
import { createScene } from './scene';
import { Player } from './player';
import { DublinCity } from './dublin';
import { DumplingManager } from './dumplings';
import { InputManager } from './input';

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

// Score
let score = 0;
const scoreEl = document.getElementById('count')!;

// Clock
const clock = new THREE.Clock();

// Camera offset from player
const cameraOffset = new THREE.Vector3(0, 12, 18);
const cameraLookOffset = new THREE.Vector3(0, 2, 0);

function animate() {
  requestAnimationFrame(animate);

  const delta = Math.min(clock.getDelta(), 0.05);

  // Update player
  player.update(delta, input);

  // Update dumplings
  dumplingManager.update(delta);

  // Check dumpling collection
  const collected = dumplingManager.checkCollection(player.position, 2.5);
  if (collected > 0) {
    score += collected;
    scoreEl.textContent = String(score);
  }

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
