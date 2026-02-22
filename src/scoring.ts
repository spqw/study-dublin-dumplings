// Scoring system with combo multipliers.
// Collecting dumplings within COMBO_WINDOW seconds of each other builds a combo.
// At 5x+ combo, the HUD triggers a screen-edge glow effect.

export const COMBO_WINDOW = 2; // seconds before combo resets
const HIGH_SCORE_KEY = 'dublin-dumpling-dash-highscore';

// Three dumpling varieties with distinct point values
export enum DumplingType {
  Steamed = 'steamed',
  Fried = 'fried',
  Soup = 'soup',
}

export const DUMPLING_POINTS: Record<DumplingType, number> = {
  [DumplingType.Steamed]: 10,
  [DumplingType.Fried]: 25,
  [DumplingType.Soup]: 50,
};

// Spawn weights — steamed is common, soup is rare
const DUMPLING_WEIGHTS: Record<DumplingType, number> = {
  [DumplingType.Steamed]: 0.6,
  [DumplingType.Fried]: 0.3,
  [DumplingType.Soup]: 0.1,
};

/** Pick a random dumpling type based on spawn weights */
export function randomDumplingType(): DumplingType {
  const roll = Math.random();
  if (roll < DUMPLING_WEIGHTS[DumplingType.Steamed]) return DumplingType.Steamed;
  if (roll < DUMPLING_WEIGHTS[DumplingType.Steamed] + DUMPLING_WEIGHTS[DumplingType.Fried]) return DumplingType.Fried;
  return DumplingType.Soup;
}

export class ScoringSystem {
  score = 0;
  highScore = 0;
  combo = 0;
  comboTimer = 0;

  // Stashed after each collection so the HUD can show floating "+N" text
  lastEarned = 0;
  lastMultiplier = 0;

  constructor() {
    this.highScore = this.loadHighScore();
  }

  /** Called when a dumpling is collected. Returns earned points and multiplier. */
  addCollection(basePoints: number): { earned: number; multiplier: number } {
    if (this.comboTimer > 0) {
      this.combo++;
    } else {
      this.combo = 1;
    }

    this.comboTimer = COMBO_WINDOW;

    const multiplier = this.combo;
    const earned = basePoints * multiplier;
    this.score += earned;
    this.lastEarned = earned;
    this.lastMultiplier = multiplier;

    if (this.score > this.highScore) {
      this.highScore = this.score;
      this.saveHighScore();
    }

    return { earned, multiplier };
  }

  update(delta: number) {
    if (this.comboTimer > 0) {
      this.comboTimer = Math.max(0, this.comboTimer - delta);
      if (this.comboTimer === 0) {
        this.combo = 0;
      }
    }
  }

  /** 0..1 ratio for the combo timer bar */
  get comboTimerRatio(): number {
    return this.comboTimer / COMBO_WINDOW;
  }

  /** True when combo is high enough for the screen-edge glow */
  get isHighCombo(): boolean {
    return this.combo >= 5;
  }

  private loadHighScore(): number {
    try {
      const val = localStorage.getItem(HIGH_SCORE_KEY);
      return val ? parseInt(val, 10) || 0 : 0;
    } catch {
      return 0;
    }
  }

  private saveHighScore() {
    try {
      localStorage.setItem(HIGH_SCORE_KEY, String(this.highScore));
    } catch {
      // silently ignore
    }
  }
}
