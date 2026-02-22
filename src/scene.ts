import * as THREE from 'three';

export function createScene() {
  const scene = new THREE.Scene();

  // Sky gradient
  scene.background = new THREE.Color(0x87CEEB);
  scene.fog = new THREE.FogExp2(0xC8D8E8, 0.008);

  // Camera
  const camera = new THREE.PerspectiveCamera(
    60,
    window.innerWidth / window.innerHeight,
    0.1,
    500
  );

  // Ambient light - soft Irish daylight
  const ambient = new THREE.AmbientLight(0x8899AA, 0.6);
  scene.add(ambient);

  // Hemisphere light - sky/ground
  const hemi = new THREE.HemisphereLight(0x87CEEB, 0x556B2F, 0.4);
  scene.add(hemi);

  // Sun directional light
  const sunLight = new THREE.DirectionalLight(0xFFEECC, 1.5);
  sunLight.position.set(30, 40, 30);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.width = 2048;
  sunLight.shadow.mapSize.height = 2048;
  sunLight.shadow.camera.near = 1;
  sunLight.shadow.camera.far = 100;
  sunLight.shadow.camera.left = -40;
  sunLight.shadow.camera.right = 40;
  sunLight.shadow.camera.top = 40;
  sunLight.shadow.camera.bottom = -40;
  sunLight.shadow.bias = -0.001;
  scene.add(sunLight);
  scene.add(sunLight.target);

  // Ground plane - Irish green
  const groundGeo = new THREE.PlaneGeometry(400, 400);
  const groundMat = new THREE.MeshStandardMaterial({
    color: 0x4A7C3F,
    roughness: 0.9,
    metalness: 0.0,
  });
  const ground = new THREE.Mesh(groundGeo, groundMat);
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);

  // Cobblestone path areas
  const pathGeo = new THREE.PlaneGeometry(8, 200);
  const pathMat = new THREE.MeshStandardMaterial({
    color: 0x888888,
    roughness: 0.95,
  });

  // Main street along Z
  const path1 = new THREE.Mesh(pathGeo, pathMat);
  path1.rotation.x = -Math.PI / 2;
  path1.position.y = 0.01;
  scene.add(path1);

  // Cross street along X
  const path2 = new THREE.Mesh(pathGeo, pathMat);
  path2.rotation.x = -Math.PI / 2;
  path2.rotation.z = Math.PI / 2;
  path2.position.y = 0.01;
  scene.add(path2);

  return { scene, camera, sunLight };
}
