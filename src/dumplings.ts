import * as THREE from 'three';

class Dumpling {
  mesh: THREE.Group;
  collected: boolean = false;
  bobPhase: number;
  rotationSpeed: number;
  glowIntensity: number = 0;

  constructor(scene: THREE.Scene, position: THREE.Vector3) {
    this.bobPhase = Math.random() * Math.PI * 2;
    this.rotationSpeed = 0.5 + Math.random() * 0.5;

    this.mesh = new THREE.Group();

    // Giant dumpling body - pleated top, round bottom
    const dumplingScale = 1.5 + Math.random() * 1.0;

    // Bottom half - smooth round
    const bottomGeo = new THREE.SphereGeometry(
      1.2 * dumplingScale,
      16,
      12,
      0,
      Math.PI * 2,
      Math.PI / 2,
      Math.PI / 2
    );
    const dumplingMat = new THREE.MeshStandardMaterial({
      color: 0xFFF5E1,
      roughness: 0.4,
      metalness: 0.05,
    });
    const bottom = new THREE.Mesh(bottomGeo, dumplingMat);
    this.mesh.add(bottom);

    // Top half - slightly squished
    const topGeo = new THREE.SphereGeometry(
      1.2 * dumplingScale,
      16,
      8,
      0,
      Math.PI * 2,
      0,
      Math.PI / 2
    );
    const top = new THREE.Mesh(topGeo, dumplingMat);
    top.scale.y = 0.6;
    this.mesh.add(top);

    // Pleats on top
    const pleatMat = new THREE.MeshStandardMaterial({
      color: 0xFFEDD5,
      roughness: 0.5,
    });

    const pleatCount = 6 + Math.floor(Math.random() * 4);
    for (let i = 0; i < pleatCount; i++) {
      const angle = (i / pleatCount) * Math.PI * 2;
      const pleatGeo = new THREE.BoxGeometry(
        0.15 * dumplingScale,
        0.3 * dumplingScale,
        0.8 * dumplingScale
      );
      const pleat = new THREE.Mesh(pleatGeo, pleatMat);
      pleat.position.set(
        Math.cos(angle) * 0.3 * dumplingScale,
        0.5 * dumplingScale,
        Math.sin(angle) * 0.3 * dumplingScale
      );
      pleat.rotation.y = -angle;
      pleat.rotation.x = -0.3;
      this.mesh.add(pleat);
    }

    // Steam particles (small spheres floating up)
    const steamMat = new THREE.MeshStandardMaterial({
      color: 0xFFFFFF,
      transparent: true,
      opacity: 0.3,
    });

    for (let i = 0; i < 3; i++) {
      const steamGeo = new THREE.SphereGeometry(0.15 + Math.random() * 0.15, 6, 6);
      const steam = new THREE.Mesh(steamGeo, steamMat);
      steam.position.set(
        (Math.random() - 0.5) * 0.5,
        1.5 * dumplingScale + i * 0.5,
        (Math.random() - 0.5) * 0.5
      );
      steam.userData.steamOffset = i * 0.7;
      steam.userData.isSteam = true;
      this.mesh.add(steam);
    }

    // Point light to make it glow
    const light = new THREE.PointLight(0xFFE4B5, 0.8, 8);
    light.position.y = 1;
    this.mesh.add(light);

    this.mesh.position.copy(position);
    this.mesh.position.y = 2;

    this.mesh.castShadow = true;
    scene.add(this.mesh);
  }

  update(delta: number, time: number) {
    if (this.collected) return;

    // Bobbing
    this.bobPhase += delta * 2;
    this.mesh.position.y = 2 + Math.sin(this.bobPhase) * 0.5;

    // Slow rotation
    this.mesh.rotation.y += this.rotationSpeed * delta;

    // Update steam
    this.mesh.children.forEach(child => {
      if (child.userData.isSteam) {
        const offset = child.userData.steamOffset;
        child.position.y += delta * 0.5;
        child.position.x = Math.sin(time + offset) * 0.3;

        // Reset steam when too high
        if (child.position.y > 5) {
          child.position.y = 2;
        }

        // Fade based on height
        const mat = (child as THREE.Mesh).material as THREE.MeshStandardMaterial;
        mat.opacity = Math.max(0, 0.4 - (child.position.y - 2) * 0.1);
      }
    });
  }

  collect(scene: THREE.Scene) {
    this.collected = true;

    // Quick scale-down animation then remove
    const shrink = () => {
      this.mesh.scale.multiplyScalar(0.85);
      this.mesh.position.y += 0.3;
      this.mesh.rotation.y += 0.5;

      if (this.mesh.scale.x > 0.05) {
        requestAnimationFrame(shrink);
      } else {
        scene.remove(this.mesh);
      }
    };
    shrink();
  }
}

export class DumplingManager {
  private dumplings: Dumpling[] = [];
  private scene: THREE.Scene;
  private spawnTimer: number = 0;
  private time: number = 0;
  private maxDumplings: number = 20;

  constructor(scene: THREE.Scene) {
    this.scene = scene;

    // Initial dumplings scattered around Dublin
    const initialPositions = [
      new THREE.Vector3(8, 0, -10),
      new THREE.Vector3(-15, 0, 5),
      new THREE.Vector3(20, 0, -20),
      new THREE.Vector3(-8, 0, 15),
      new THREE.Vector3(0, 0, -25),
      new THREE.Vector3(25, 0, 8),
      new THREE.Vector3(-25, 0, -15),
      new THREE.Vector3(10, 0, 30),
      new THREE.Vector3(-20, 0, 25),
      new THREE.Vector3(30, 0, -5),
      new THREE.Vector3(-10, 0, -35),
      new THREE.Vector3(15, 0, 20),
    ];

    for (const pos of initialPositions) {
      this.dumplings.push(new Dumpling(scene, pos));
    }
  }

  update(delta: number) {
    this.time += delta;
    this.spawnTimer += delta;

    // Update existing dumplings
    for (const d of this.dumplings) {
      d.update(delta, this.time);
    }

    // Spawn new dumplings periodically
    if (this.spawnTimer > 3) {
      this.spawnTimer = 0;

      const activeDumplings = this.dumplings.filter(d => !d.collected).length;
      if (activeDumplings < this.maxDumplings) {
        const angle = Math.random() * Math.PI * 2;
        const dist = 15 + Math.random() * 50;
        const pos = new THREE.Vector3(
          Math.cos(angle) * dist,
          0,
          Math.sin(angle) * dist
        );
        // Keep away from buildings
        pos.x = THREE.MathUtils.clamp(pos.x, -80, 80);
        pos.z = THREE.MathUtils.clamp(pos.z, -80, 80);

        this.dumplings.push(new Dumpling(this.scene, pos));
      }
    }
  }

  checkCollection(playerPos: THREE.Vector3, radius: number): number {
    let collected = 0;

    for (const d of this.dumplings) {
      if (d.collected) continue;

      const dist = playerPos.distanceTo(d.mesh.position);
      if (dist < radius + 1) {
        d.collect(this.scene);
        collected++;
      }
    }

    return collected;
  }
}
