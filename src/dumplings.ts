import * as THREE from 'three';

// Three dumpling varieties with distinct visuals and point values
export type DumplingType = 'steamed' | 'fried' | 'soup';

export interface CollectedDumpling {
  points: number;
  worldPosition: THREE.Vector3; // for floating score text placement
  type: DumplingType;
}

const DUMPLING_CONFIG: Record<DumplingType, { points: number; weight: number }> = {
  steamed: { points: 10, weight: 60 },  // common
  fried:   { points: 25, weight: 30 },  // uncommon
  soup:    { points: 50, weight: 10 },  // rare
};

function pickRandomType(): DumplingType {
  const roll = Math.random() * 100;
  if (roll < DUMPLING_CONFIG.soup.weight) return 'soup';       // 0-10
  if (roll < DUMPLING_CONFIG.soup.weight + DUMPLING_CONFIG.fried.weight) return 'fried'; // 10-40
  return 'steamed'; // 40-100
}

// --- Steamed dumpling: classic white/cream, round with pleats (original look) ---
function buildSteamedMesh(group: THREE.Group, scale: number) {
  const mat = new THREE.MeshStandardMaterial({ color: 0xFFF5E1, roughness: 0.4, metalness: 0.05 });

  // Bottom half
  const bottomGeo = new THREE.SphereGeometry(1.2 * scale, 16, 12, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2);
  group.add(new THREE.Mesh(bottomGeo, mat));

  // Top half, squished
  const topGeo = new THREE.SphereGeometry(1.2 * scale, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2);
  const top = new THREE.Mesh(topGeo, mat);
  top.scale.y = 0.6;
  group.add(top);

  // Pleats
  const pleatMat = new THREE.MeshStandardMaterial({ color: 0xFFEDD5, roughness: 0.5 });
  const pleatCount = 6 + Math.floor(Math.random() * 4);
  for (let i = 0; i < pleatCount; i++) {
    const angle = (i / pleatCount) * Math.PI * 2;
    const pleatGeo = new THREE.BoxGeometry(0.15 * scale, 0.3 * scale, 0.8 * scale);
    const pleat = new THREE.Mesh(pleatGeo, pleatMat);
    pleat.position.set(Math.cos(angle) * 0.3 * scale, 0.5 * scale, Math.sin(angle) * 0.3 * scale);
    pleat.rotation.y = -angle;
    pleat.rotation.x = -0.3;
    group.add(pleat);
  }

  // Glow light (warm white)
  const light = new THREE.PointLight(0xFFE4B5, 0.6, 8);
  light.position.y = 1;
  group.add(light);
}

// --- Fried dumpling (gyoza): golden, flat crescent shape ---
function buildFriedMesh(group: THREE.Group, scale: number) {
  const mat = new THREE.MeshStandardMaterial({ color: 0xDAA520, roughness: 0.5, metalness: 0.15 });

  // Flattened ellipsoid body — use a sphere scaled on Y to make it flat
  const bodyGeo = new THREE.SphereGeometry(1.3 * scale, 16, 12);
  const body = new THREE.Mesh(bodyGeo, mat);
  body.scale.y = 0.4;
  group.add(body);

  // Crispy golden-brown bottom
  const bottomMat = new THREE.MeshStandardMaterial({ color: 0xB8860B, roughness: 0.7, metalness: 0.1 });
  const bottomGeo = new THREE.CylinderGeometry(1.2 * scale, 1.2 * scale, 0.08 * scale, 16);
  const bottom = new THREE.Mesh(bottomGeo, bottomMat);
  bottom.position.y = -0.45 * scale;
  group.add(bottom);

  // Crimped edge along the top — a torus arc
  const crimpMat = new THREE.MeshStandardMaterial({ color: 0xF5DEB3, roughness: 0.5 });
  const crimpGeo = new THREE.TorusGeometry(1.1 * scale, 0.12 * scale, 8, 20, Math.PI);
  const crimp = new THREE.Mesh(crimpGeo, crimpMat);
  crimp.position.y = 0.15 * scale;
  crimp.rotation.x = Math.PI / 2;
  group.add(crimp);

  // Glow light (golden)
  const light = new THREE.PointLight(0xFFD700, 0.7, 8);
  light.position.y = 0.5;
  group.add(light);
}

// --- Soup dumpling (xiao long bao): larger, translucent pinkish, visible "soup" inside ---
function buildSoupMesh(group: THREE.Group, scale: number) {
  // Slightly larger than others
  const s = scale * 1.2;

  // Outer skin — translucent
  const skinMat = new THREE.MeshStandardMaterial({
    color: 0xFFE8D6,
    roughness: 0.3,
    metalness: 0.05,
    transparent: true,
    opacity: 0.7,
  });

  const skinGeo = new THREE.SphereGeometry(1.2 * s, 20, 16);
  const skin = new THREE.Mesh(skinGeo, skinMat);
  skin.scale.y = 0.75;
  group.add(skin);

  // Inner "soup" — a smaller, deeply colored sphere visible through the skin
  const soupMat = new THREE.MeshStandardMaterial({
    color: 0xE05A33,
    roughness: 0.2,
    metalness: 0.1,
    emissive: 0xE05A33,
    emissiveIntensity: 0.15,
  });
  const soupGeo = new THREE.SphereGeometry(0.85 * s, 12, 10);
  const soup = new THREE.Mesh(soupGeo, soupMat);
  soup.scale.y = 0.65;
  soup.position.y = -0.15 * s;
  group.add(soup);

  // Top knot
  const knotMat = new THREE.MeshStandardMaterial({ color: 0xFFE0C0, roughness: 0.4 });
  const knotGeo = new THREE.SphereGeometry(0.3 * s, 10, 8);
  const knot = new THREE.Mesh(knotGeo, knotMat);
  knot.position.y = 0.8 * s;
  knot.scale.y = 0.6;
  group.add(knot);

  // Pleats radiating from knot
  const pleatMat = new THREE.MeshStandardMaterial({ color: 0xFFD8B8, roughness: 0.5 });
  for (let i = 0; i < 8; i++) {
    const angle = (i / 8) * Math.PI * 2;
    const pleatGeo = new THREE.BoxGeometry(0.1 * s, 0.15 * s, 0.6 * s);
    const pleat = new THREE.Mesh(pleatGeo, pleatMat);
    pleat.position.set(Math.cos(angle) * 0.35 * s, 0.65 * s, Math.sin(angle) * 0.35 * s);
    pleat.rotation.y = -angle;
    pleat.rotation.x = -0.4;
    group.add(pleat);
  }

  // Glow light (warm reddish)
  const light = new THREE.PointLight(0xFF8C60, 0.9, 10);
  light.position.y = 0.5;
  group.add(light);
}

class Dumpling {
  mesh: THREE.Group;
  collected: boolean = false;
  bobPhase: number;
  rotationSpeed: number;
  type: DumplingType;
  points: number;

  constructor(scene: THREE.Scene, position: THREE.Vector3, type: DumplingType) {
    this.type = type;
    this.points = DUMPLING_CONFIG[type].points;
    this.bobPhase = Math.random() * Math.PI * 2;
    this.rotationSpeed = 0.5 + Math.random() * 0.5;

    this.mesh = new THREE.Group();
    const scale = 1.5 + Math.random() * 0.5;

    // Build type-specific geometry
    switch (type) {
      case 'steamed': buildSteamedMesh(this.mesh, scale); break;
      case 'fried':   buildFriedMesh(this.mesh, scale); break;
      case 'soup':    buildSoupMesh(this.mesh, scale); break;
    }

    // Steam particles — all types emit steam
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
        1.5 * scale + i * 0.5,
        (Math.random() - 0.5) * 0.5
      );
      steam.userData.steamOffset = i * 0.7;
      steam.userData.isSteam = true;
      this.mesh.add(steam);
    }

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

        if (child.position.y > 5) {
          child.position.y = 2;
        }

        const mat = (child as THREE.Mesh).material as THREE.MeshStandardMaterial;
        mat.opacity = Math.max(0, 0.4 - (child.position.y - 2) * 0.1);
      }
    });
  }

  collect(scene: THREE.Scene) {
    this.collected = true;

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
      this.dumplings.push(new Dumpling(scene, pos, pickRandomType()));
    }
  }

  update(delta: number) {
    this.time += delta;
    this.spawnTimer += delta;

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
        pos.x = THREE.MathUtils.clamp(pos.x, -80, 80);
        pos.z = THREE.MathUtils.clamp(pos.z, -80, 80);

        this.dumplings.push(new Dumpling(this.scene, pos, pickRandomType()));
      }
    }
  }

  // Returns an array of collected dumpling info (points + world position) instead of a count
  checkCollection(playerPos: THREE.Vector3, radius: number): CollectedDumpling[] {
    const results: CollectedDumpling[] = [];

    for (const d of this.dumplings) {
      if (d.collected) continue;

      const dist = playerPos.distanceTo(d.mesh.position);
      if (dist < radius + 1) {
        results.push({
          points: d.points,
          worldPosition: d.mesh.position.clone(),
          type: d.type,
        });
        d.collect(this.scene);
      }
    }

    return results;
  }
}
