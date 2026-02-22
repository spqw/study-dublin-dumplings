export class InputManager {
  private keys: Record<string, boolean> = {};

  constructor() {
    window.addEventListener('keydown', (e) => {
      this.keys[e.code] = true;
    });

    window.addEventListener('keyup', (e) => {
      this.keys[e.code] = false;
    });
  }

  isDown(action: string): boolean {
    switch (action) {
      case 'forward':
        return !!(this.keys['KeyW'] || this.keys['ArrowUp']);
      case 'backward':
        return !!(this.keys['KeyS'] || this.keys['ArrowDown']);
      case 'left':
        return !!(this.keys['KeyA'] || this.keys['ArrowLeft']);
      case 'right':
        return !!(this.keys['KeyD'] || this.keys['ArrowRight']);
      case 'jump':
        return !!(this.keys['Space']);
      default:
        return false;
    }
  }
}
