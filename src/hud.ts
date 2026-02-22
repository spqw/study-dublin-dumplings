import * as THREE from 'three';

// HUD manages all on-screen UI: score, combo, timer bar, and floating text.
// It works purely with DOM elements layered over the Three.js canvas.

export class HUD {
  private scoreEl: HTMLElement;
  private highScoreEl: HTMLElement;
  private comboEl: HTMLElement;
  private comboBarFill: HTMLElement;
  private comboContainer: HTMLElement;
  private floatingContainer: HTMLElement;
  private glowEl: HTMLElement;

  constructor() {
    // Build the HUD DOM structure
    const hud = document.getElementById('hud')!;

    // Score row
    const scoreRow = document.createElement('div');
    scoreRow.id = 'hud-score';
    scoreRow.innerHTML = 'Score: <span id="hud-score-val">0</span>';
    hud.appendChild(scoreRow);

    // High score row
    const highRow = document.createElement('div');
    highRow.id = 'hud-highscore';
    highRow.innerHTML = 'Best: <span id="hud-highscore-val">0</span>';
    hud.appendChild(highRow);

    // Combo section (hidden until first combo)
    this.comboContainer = document.createElement('div');
    this.comboContainer.id = 'hud-combo-container';
    this.comboContainer.style.opacity = '0';

    const comboLabel = document.createElement('div');
    comboLabel.id = 'hud-combo';
    comboLabel.innerHTML = 'COMBO <span id="hud-combo-val">x1</span>';
    this.comboContainer.appendChild(comboLabel);

    // Combo timer bar
    const comboBar = document.createElement('div');
    comboBar.id = 'hud-combo-bar';
    const comboBarFill = document.createElement('div');
    comboBarFill.id = 'hud-combo-bar-fill';
    comboBar.appendChild(comboBarFill);
    this.comboContainer.appendChild(comboBar);

    hud.appendChild(this.comboContainer);

    // Floating score text container (full-screen overlay)
    this.floatingContainer = document.createElement('div');
    this.floatingContainer.id = 'floating-scores';
    document.body.appendChild(this.floatingContainer);

    // Cache element references
    this.scoreEl = document.getElementById('hud-score-val')!;
    this.highScoreEl = document.getElementById('hud-highscore-val')!;
    this.comboEl = document.getElementById('hud-combo-val')!;
    this.comboBarFill = comboBarFill;
    this.glowEl = document.getElementById('combo-glow')!;
  }

  updateScore(score: number) {
    this.scoreEl.textContent = score.toLocaleString();
  }

  updateHighScore(highScore: number) {
    this.highScoreEl.textContent = highScore.toLocaleString();
  }

  updateCombo(multiplier: number, timerRatio: number) {
    if (multiplier >= 2) {
      this.comboContainer.style.opacity = '1';
      this.comboEl.textContent = `x${multiplier}`;
      this.comboBarFill.style.width = `${timerRatio * 100}%`;

      // Color the bar based on combo level
      if (multiplier >= 5) {
        this.comboBarFill.style.background = 'linear-gradient(90deg, #ff2d2d, #ff8800)';
      } else if (multiplier >= 3) {
        this.comboBarFill.style.background = 'linear-gradient(90deg, #ff8800, #ffcc00)';
      } else {
        this.comboBarFill.style.background = 'linear-gradient(90deg, #00cc66, #66ff99)';
      }
    } else if (timerRatio > 0) {
      // Show the bar draining even at x1 (so player sees the window)
      this.comboContainer.style.opacity = '0.6';
      this.comboEl.textContent = 'x1';
      this.comboBarFill.style.width = `${timerRatio * 100}%`;
      this.comboBarFill.style.background = 'linear-gradient(90deg, #00cc66, #66ff99)';
    } else {
      this.comboContainer.style.opacity = '0';
    }

    // Screen-edge glow at 5x+ combo
    if (multiplier >= 5 && timerRatio > 0) {
      this.glowEl.classList.add('active');
    } else {
      this.glowEl.classList.remove('active');
    }
  }

  // Animate the combo text with a scale pulse
  pulseCombo() {
    this.comboContainer.classList.remove('combo-pulse');
    // Force reflow to restart animation
    void this.comboContainer.offsetWidth;
    this.comboContainer.classList.add('combo-pulse');
  }

  // Show floating score text at a screen-space position derived from a 3D world point
  showFloatingScore(
    worldPos: THREE.Vector3,
    camera: THREE.Camera,
    earned: number,
    multiplier: number,
    dumplingType: string
  ) {
    // Project world position to screen coordinates
    const projected = worldPos.clone().project(camera);
    const x = (projected.x * 0.5 + 0.5) * window.innerWidth;
    const y = (-projected.y * 0.5 + 0.5) * window.innerHeight;

    // Don't show if behind camera
    if (projected.z > 1) return;

    const el = document.createElement('div');
    el.className = 'floating-score';

    // Build display text
    let text = `+${earned}`;
    if (multiplier >= 2) {
      text += ` COMBO x${multiplier}!`;
    }

    // Color based on dumpling type
    const colors: Record<string, string> = {
      steamed: '#fff5e1',
      fried: '#ffd700',
      soup: '#ff6b4a',
    };
    el.style.color = colors[dumplingType] || '#ffffff';
    el.textContent = text;

    // Position on screen
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;

    this.floatingContainer.appendChild(el);

    // Remove after animation completes (1s)
    setTimeout(() => {
      el.remove();
    }, 1000);
  }
}
