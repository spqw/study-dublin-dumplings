import * as THREE from 'three';
import { InputManager } from './input';

export class Player {
  mesh: THREE.Group;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  isGrounded: boolean;

  private moveSpeed = 12;
  private jumpForce = 15;
  private gravity = -35;
  private facing = new THREE.Vector3(0, 0, -1);
  private bobPhase = 0;

  constructor(scene: THREE.Scene) {
    this.position = new THREE.Vector3(0, 0, 0);
    this.velocity = new THREE.Vector3(0, 0, 0);
    this.isGrounded = true;

    this.mesh = new THREE.Group();

    // Body - a cute round character
    const bodyGeo = new THREE.CapsuleGeometry(0.6, 0.8, 8, 16);
    const bodyMat = new THREE.MeshStandardMaterial({
      color: 0xFF6B35,
      roughness: 0.6,
      metalness: 0.1,
    });
    const body = new THREE.Mesh(bodyGeo, bodyMat);
    body.position.y = 1.2;
    body.castShadow = true;
    this.mesh.add(body);

    // Head
    const headGeo = new THREE.SphereGeometry(0.5, 16, 16);
    const headMat = new THREE.MeshStandardMaterial({
      color: 0xFFD4B8,
      roughness: 0.7,
    });
    const head = new THREE.Mesh(headGeo, headMat);
    head.position.y = 2.3;
    head.castShadow = true;
    this.mesh.add(head);

    // Eyes
    const eyeGeo = new THREE.SphereGeometry(0.1, 8, 8);
    const eyeMat = new THREE.MeshStandardMaterial({ color: 0x222222 });

    const leftEye = new THREE.Mesh(eyeGeo, eyeMat);
    leftEye.position.set(-0.18, 2.38, 0.4);
    this.mesh.add(leftEye);

    const rightEye = new THREE.Mesh(eyeGeo, eyeMat);
    rightEye.position.set(0.18, 2.38, 0.4);
    this.mesh.add(rightEye);

    // Hat - a little flat cap (very Dublin)
    const hatGeo = new THREE.CylinderGeometry(0.55, 0.45, 0.2, 16);
    const hatMat = new THREE.MeshStandardMaterial({
      color: 0x2C3E50,
      roughness: 0.8,
    });
    const hat = new THREE.Mesh(hatGeo, hatMat);
    hat.position.y = 2.75;
    hat.castShadow = true;
    this.mesh.add(hat);

    // Hat brim
    const brimGeo = new THREE.CylinderGeometry(0.65, 0.65, 0.05, 16);
    const brim = new THREE.Mesh(brimGeo, hatMat);
    brim.position.set(0, 2.65, 0.15);
    this.mesh.add(brim);

    // Legs
    const legGeo = new THREE.CylinderGeometry(0.15, 0.18, 0.6, 8);
    const legMat = new THREE.MeshStandardMaterial({ color: 0x2C3E50 });

    const leftLeg = new THREE.Mesh(legGeo, legMat);
    leftLeg.position.set(-0.25, 0.3, 0);
    leftLeg.castShadow = true;
    this.mesh.add(leftLeg);

    const rightLeg = new THREE.Mesh(legGeo, legMat);
    rightLeg.position.set(0.25, 0.3, 0);
    rightLeg.castShadow = true;
    this.mesh.add(rightLeg);

    scene.add(this.mesh);
  }

  update(delta: number, input: InputManager) {
    // Movement direction
    const moveDir = new THREE.Vector3();

    if (input.isDown('forward')) moveDir.z -= 1;
    if (input.isDown('backward')) moveDir.z += 1;
    if (input.isDown('left')) moveDir.x -= 1;
    if (input.isDown('right')) moveDir.x += 1;

    if (moveDir.length() > 0) {
      moveDir.normalize();
      this.facing.copy(moveDir);

      // Walking bob
      this.bobPhase += delta * 12;
    }

    // Apply horizontal movement
    this.velocity.x = moveDir.x * this.moveSpeed;
    this.velocity.z = moveDir.z * this.moveSpeed;

    // Jump
    if (input.isDown('jump') && this.isGrounded) {
      this.velocity.y = this.jumpForce;
      this.isGrounded = false;
    }

    // Gravity
    if (!this.isGrounded) {
      this.velocity.y += this.gravity * delta;
    }

    // Update position
    this.position.x += this.velocity.x * delta;
    this.position.y += this.velocity.y * delta;
    this.position.z += this.velocity.z * delta;

    // Ground collision
    if (this.position.y <= 0) {
      this.position.y = 0;
      this.velocity.y = 0;
      this.isGrounded = true;
    }

    // Keep in bounds
    this.position.x = THREE.MathUtils.clamp(this.position.x, -90, 90);
    this.position.z = THREE.MathUtils.clamp(this.position.z, -90, 90);

    // Update mesh
    this.mesh.position.copy(this.position);

    // Walking bob animation
    if (moveDir.length() > 0 && this.isGrounded) {
      this.mesh.position.y += Math.sin(this.bobPhase) * 0.1;
    }

    // Face movement direction
    if (moveDir.length() > 0) {
      const angle = Math.atan2(this.facing.x, this.facing.z);
      this.mesh.rotation.y = angle;
    }
  }
}
