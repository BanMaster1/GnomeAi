export const DEFAULT_ROW_MAP = {
  walking: [0, 1, 2, 3],
  idle: [4],
  jumping: [5],
  falling: [5],
  dragging: [6, 7],
  chatting: [4],
  sleeping: [4],
  talking: [4],
  thinking: [4],
  happy: [4],
  coding: [0, 1, 2, 3],
  approval: [4],
  error: [4],
  success: [4],
};

export const ANIMATION_STATES = Object.keys(DEFAULT_ROW_MAP);

export function readAnimationConfigs(settings) {
  try {
    const data = JSON.parse(settings.get_string("character-animation-configs") || "{}");
    return data && typeof data === "object" ? data : {};
  } catch (e) {
    return {};
  }
}

export function getSpriteAnimationConfig(settings, characterId) {
  const all = readAnimationConfigs(settings);
  const config = all[characterId] || {};
  const rowMap = { ...DEFAULT_ROW_MAP };
  if (config.rowMap && typeof config.rowMap === "object") {
    for (const state of ANIMATION_STATES) {
      if (Array.isArray(config.rowMap[state])) {
        rowMap[state] = config.rowMap[state].filter(
          (index) => Number.isInteger(index) && index >= 0,
        );
      }
    }
  }
  return {
    frameCount: Math.max(1, Math.min(256, Number(config.frameCount) || 8)),
    speedTicks: Math.max(1, Math.min(60, Number(config.speedTicks) || 4)),
    rowMap,
  };
}

export function setSpriteAnimationConfig(settings, characterId, config) {
  const all = readAnimationConfigs(settings);
  all[characterId] = {
    frameCount: Math.max(1, Math.min(256, Number(config.frameCount) || 8)),
    speedTicks: Math.max(1, Math.min(60, Number(config.speedTicks) || 4)),
    rowMap: config.rowMap || {},
  };
  settings.set_string("character-animation-configs", JSON.stringify(all));
}

export class SpriteAnimationConfig {
  constructor(settings, characterId, onChange = null) {
    this._settings = settings;
    this._characterId = characterId;
    this._onChange = onChange;
    this._config = getSpriteAnimationConfig(settings, characterId);
    this._settingsChangedId = settings.connect(
      "changed::character-animation-configs",
      () => {
        this._config = getSpriteAnimationConfig(settings, characterId);
        if (this._onChange) this._onChange();
      },
    );
  }

  getFrameSequence(state, frameCount, fallback = []) {
    const candidate = this._config.rowMap[state] || fallback;
    const valid = candidate.filter((index) => index < frameCount);
    return valid.length > 0 ? valid : fallback.filter((index) => index < frameCount);
  }

  getSpeedTicks() {
    return this._config.speedTicks;
  }

  getFrameCount() {
    return this._config.frameCount;
  }

  destroy() {
    if (this._settingsChangedId) {
      this._settings.disconnect(this._settingsChangedId);
      this._settingsChangedId = 0;
    }
    this._onChange = null;
  }
}
