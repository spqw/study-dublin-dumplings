import * as THREE from 'three';

// Colors inspired by Dublin architecture
const BUILDING_COLORS = [
  0xC84B31, // Georgian red brick
  0xD4A574, // Sandstone
  0x8B7355, // Brown stone
  0xA0522D, // Sienna
  0xE8D5B7, // Cream
  0x7B8B6F, // Mossy green
  0x4A6741, // Dark green door color
  0xB8860B, // Dark goldenrod
  0x8B4513, // Saddle brown
  0xCD853F, // Peru
];

const DOOR_COLORS = [
  0xFF0000, // Classic red
  0x006400, // Dublin green
  0x00008B, // Deep blue
  0x8B008B, // Purple
  0xFFD700, // Gold
  0xFF4500, // Orange red
];

export class DublinCity {
  constructor(scene: THREE.Scene) {
    this.createGeorgianStreet(scene, -12, 'left');
    this.createGeorgianStreet(scene, 12, 'right');
    this.createGeorgianStreet(scene, -12, 'top');
    this.createGeorgianStreet(scene, 12, 'bottom');
    this.createHaPennyBridge(scene);
    this.createSpire(scene);
    this.createLampPosts(scene);
    this.createTrees(scene);
    this.createRiverLiffey(scene);
  }

  private createGeorgianStreet(scene: THREE.Scene, offset: number, side: string) {
    const isHorizontal = side === 'top' || side === 'bottom';
    const count = 12;

    for (let i = 0; i < count; i++) {
      const width = 5 + Math.random() * 3;
      const height = 8 + Math.random() * 6;
      const depth = 6 + Math.random() * 3;

      const pos = (i - count / 2) * 9;

      const buildingGroup = new THREE.Group();

      // Main building
      const geo = new THREE.BoxGeometry(width, height, depth);
      const color = BUILDING_COLORS[Math.floor(Math.random() * BUILDING_COLORS.length)];
      const mat = new THREE.MeshStandardMaterial({
        color,
        roughness: 0.85,
        metalness: 0.05,
      });
      const building = new THREE.Mesh(geo, mat);
      building.position.y = height / 2;
      building.castShadow = true;
      building.receiveShadow = true;
      buildingGroup.add(building);

      // Door
      const doorGeo = new THREE.BoxGeometry(1, 2.5, 0.15);
      const doorColor = DOOR_COLORS[Math.floor(Math.random() * DOOR_COLORS.length)];
      const doorMat = new THREE.MeshStandardMaterial({
        color: doorColor,
        roughness: 0.4,
        metalness: 0.1,
      });
      const door = new THREE.Mesh(doorGeo, doorMat);
      door.position.set(0, 1.25, depth / 2 + 0.07);
      buildingGroup.add(door);

      // Door frame - Georgian fanlight
      const fanlightGeo = new THREE.CircleGeometry(0.6, 16, 0, Math.PI);
      const fanlightMat = new THREE.MeshStandardMaterial({
        color: 0xFFF8DC,
        roughness: 0.3,
        side: THREE.DoubleSide,
      });
      const fanlight = new THREE.Mesh(fanlightGeo, fanlightMat);
      fanlight.position.set(0, 2.5, depth / 2 + 0.08);
      buildingGroup.add(fanlight);

      // Windows - Georgian style grid
      const windowGeo = new THREE.BoxGeometry(0.8, 1.2, 0.1);
      const windowMat = new THREE.MeshStandardMaterial({
        color: 0x87CEEB,
        roughness: 0.1,
        metalness: 0.3,
      });

      const floors = Math.floor(height / 3);
      for (let f = 1; f <= floors; f++) {
        for (let w = -1; w <= 1; w += 2) {
          const win = new THREE.Mesh(windowGeo, windowMat);
          win.position.set(w * 1.5, f * 2.5, depth / 2 + 0.06);
          buildingGroup.add(win);
        }
      }

      // Chimney
      const chimneyGeo = new THREE.BoxGeometry(0.6, 2, 0.6);
      const chimneyMat = new THREE.MeshStandardMaterial({
        color: 0x8B4513,
        roughness: 0.9,
      });
      const chimney = new THREE.Mesh(chimneyGeo, chimneyMat);
      chimney.position.set(width / 2 - 0.5, height + 1, 0);
      chimney.castShadow = true;
      buildingGroup.add(chimney);

      // Position the building group
      if (isHorizontal) {
        buildingGroup.position.set(pos, 0, offset > 0 ? offset + depth / 2 : offset - depth / 2);
        if (offset < 0) buildingGroup.rotation.y = Math.PI;
      } else {
        buildingGroup.position.set(offset > 0 ? offset + depth / 2 : offset - depth / 2, 0, pos);
        buildingGroup.rotation.y = offset > 0 ? -Math.PI / 2 : Math.PI / 2;
      }

      scene.add(buildingGroup);
    }
  }

  private createHaPennyBridge(scene: THREE.Scene) {
    const bridgeGroup = new THREE.Group();

    // Bridge deck - arched
    const curve = new THREE.QuadraticBezierCurve3(
      new THREE.Vector3(-8, 0.5, 0),
      new THREE.Vector3(0, 3, 0),
      new THREE.Vector3(8, 0.5, 0)
    );

    const tubeGeo = new THREE.TubeGeometry(curve, 32, 0.8, 8, false);
    const bridgeMat = new THREE.MeshStandardMaterial({
      color: 0xF5F5F5,
      roughness: 0.4,
      metalness: 0.6,
    });
    const bridgeDeck = new THREE.Mesh(tubeGeo, bridgeMat);
    bridgeDeck.castShadow = true;
    bridgeGroup.add(bridgeDeck);

    // Railings
    const railMat = new THREE.MeshStandardMaterial({
      color: 0xE8E8E8,
      roughness: 0.3,
      metalness: 0.8,
    });

    for (let i = 0; i < 10; i++) {
      const t = i / 9;
      const point = curve.getPoint(t);

      const postGeo = new THREE.CylinderGeometry(0.05, 0.05, 2, 8);

      const leftPost = new THREE.Mesh(postGeo, railMat);
      leftPost.position.set(point.x, point.y + 1, 1);
      bridgeGroup.add(leftPost);

      const rightPost = new THREE.Mesh(postGeo, railMat);
      rightPost.position.set(point.x, point.y + 1, -1);
      bridgeGroup.add(rightPost);
    }

    bridgeGroup.position.set(40, 0, 0);
    bridgeGroup.rotation.y = Math.PI / 2;
    scene.add(bridgeGroup);
  }

  private createSpire(scene: THREE.Scene) {
    // The Spire of Dublin - tall needle monument
    const spireGroup = new THREE.Group();

    const spireGeo = new THREE.ConeGeometry(0.8, 40, 16);
    const spireMat = new THREE.MeshStandardMaterial({
      color: 0xC0C0C0,
      roughness: 0.1,
      metalness: 0.95,
    });
    const spire = new THREE.Mesh(spireGeo, spireMat);
    spire.position.y = 20;
    spire.castShadow = true;
    spireGroup.add(spire);

    // Base
    const baseGeo = new THREE.CylinderGeometry(1.5, 2, 1, 16);
    const baseMat = new THREE.MeshStandardMaterial({
      color: 0x808080,
      roughness: 0.5,
      metalness: 0.5,
    });
    const base = new THREE.Mesh(baseGeo, baseMat);
    base.position.y = 0.5;
    spireGroup.add(base);

    spireGroup.position.set(0, 0, -30);
    scene.add(spireGroup);
  }

  private createLampPosts(scene: THREE.Scene) {
    const lampMat = new THREE.MeshStandardMaterial({
      color: 0x2F2F2F,
      roughness: 0.4,
      metalness: 0.7,
    });

    const glowMat = new THREE.MeshStandardMaterial({
      color: 0xFFE4B5,
      emissive: 0xFFD700,
      emissiveIntensity: 0.5,
    });

    const positions = [
      [-5, 5], [-5, -5], [5, 5], [5, -5],
      [-5, 15], [-5, -15], [5, 15], [5, -15],
      [-5, 25], [-5, -25], [5, 25], [5, -25],
      [-5, 35], [-5, -35], [5, 35], [5, -35],
    ];

    for (const [x, z] of positions) {
      const group = new THREE.Group();

      // Pole
      const poleGeo = new THREE.CylinderGeometry(0.08, 0.12, 4, 8);
      const pole = new THREE.Mesh(poleGeo, lampMat);
      pole.position.y = 2;
      pole.castShadow = true;
      group.add(pole);

      // Lamp head
      const lampGeo = new THREE.SphereGeometry(0.3, 8, 8);
      const lamp = new THREE.Mesh(lampGeo, glowMat);
      lamp.position.y = 4.2;
      group.add(lamp);

      // Small point light
      const light = new THREE.PointLight(0xFFD700, 0.5, 8);
      light.position.y = 4.2;
      group.add(light);

      group.position.set(x, 0, z);
      scene.add(group);
    }
  }

  private createTrees(scene: THREE.Scene) {
    const trunkMat = new THREE.MeshStandardMaterial({
      color: 0x4A3728,
      roughness: 0.9,
    });

    const leafMat = new THREE.MeshStandardMaterial({
      color: 0x2D5A27,
      roughness: 0.8,
    });

    const positions = [
      [-20, -20], [-25, 10], [20, -15], [25, 20],
      [-30, -30], [30, 30], [-15, 40], [18, -40],
      [-35, 5], [35, -10], [-8, -50], [8, 50],
    ];

    for (const [x, z] of positions) {
      const group = new THREE.Group();

      const height = 3 + Math.random() * 2;
      const trunkGeo = new THREE.CylinderGeometry(0.2, 0.35, height, 8);
      const trunk = new THREE.Mesh(trunkGeo, trunkMat);
      trunk.position.y = height / 2;
      trunk.castShadow = true;
      group.add(trunk);

      // Foliage - multiple spheres for natural look
      const foliageCount = 2 + Math.floor(Math.random() * 3);
      for (let i = 0; i < foliageCount; i++) {
        const radius = 1.5 + Math.random();
        const leafGeo = new THREE.SphereGeometry(radius, 8, 8);
        const leaf = new THREE.Mesh(leafGeo, leafMat);
        leaf.position.set(
          (Math.random() - 0.5) * 1.5,
          height + Math.random() * 1.5,
          (Math.random() - 0.5) * 1.5
        );
        leaf.castShadow = true;
        group.add(leaf);
      }

      group.position.set(x, 0, z);
      scene.add(group);
    }
  }

  private createRiverLiffey(scene: THREE.Scene) {
    // River running through the city
    const riverGeo = new THREE.PlaneGeometry(200, 10);
    const riverMat = new THREE.MeshStandardMaterial({
      color: 0x2E5B88,
      roughness: 0.2,
      metalness: 0.3,
      transparent: true,
      opacity: 0.85,
    });
    const river = new THREE.Mesh(riverGeo, riverMat);
    river.rotation.x = -Math.PI / 2;
    river.position.set(0, 0.05, 40);
    scene.add(river);

    // River walls
    const wallGeo = new THREE.BoxGeometry(200, 1.5, 0.5);
    const wallMat = new THREE.MeshStandardMaterial({
      color: 0x696969,
      roughness: 0.8,
    });

    const wall1 = new THREE.Mesh(wallGeo, wallMat);
    wall1.position.set(0, 0.75, 35);
    scene.add(wall1);

    const wall2 = new THREE.Mesh(wallGeo, wallMat);
    wall2.position.set(0, 0.75, 45);
    scene.add(wall2);
  }
}
