import GLib from "gi://GLib";

const APPLICATION_STATE_PRIORITY = [
  "error",
  "approval",
  "coding",
  "thinking",
  "success",
];

export function getExpressionStorageDirectory() {
  return GLib.build_filenamev([
    GLib.get_user_data_dir(),
    "ai-gnomepets",
    "expressions",
  ]);
}

/**
 * Owns expression metadata and runtime state selection for a character type.
 * Sprite-sheet frames remain independent and are only used when this controller
 * has no applicable static expression.
 */
export class ExpressionManager {
  constructor(settings, characterId, onChange = null) {
    this._settings = settings;
    this._characterId = characterId;
    this._onChange = onChange;
    this._config = ExpressionManager.getCharacterConfig(settings, characterId);
    this._applicationStates = new Map();
    this._aiExpressionId = null;
    this._aiExpressionExpiresAt = 0;
    this._settingsChangedId = settings.connect(
      "changed::character-expressions",
      () => {
        this._config = ExpressionManager.getCharacterConfig(
          this._settings,
          this._characterId,
        );
        this._changed();
      },
    );
  }

  static readAll(settings) {
    try {
      const data = JSON.parse(settings.get_string("character-expressions") || "{}");
      return data && typeof data === "object" ? data : {};
    } catch (e) {
      return {};
    }
  }

  static writeAll(settings, data) {
    settings.set_string("character-expressions", JSON.stringify(data));
  }

  static getCharacterConfig(settings, characterId) {
    const all = ExpressionManager.readAll(settings);
    const config = all[characterId] || {};
    return {
      idleExpressionId: config.idleExpressionId || "",
      displayDurationMs: Number(config.displayDurationMs) || 5000,
      expressions: Array.isArray(config.expressions) ? config.expressions : [],
    };
  }

  static setCharacterConfig(settings, characterId, config) {
    const all = ExpressionManager.readAll(settings);
    all[characterId] = {
      idleExpressionId: config.idleExpressionId || "",
      displayDurationMs: Number(config.displayDurationMs) || 5000,
      expressions: Array.isArray(config.expressions) ? config.expressions : [],
    };
    ExpressionManager.writeAll(settings, all);
  }

  getConfig() {
    return this._config;
  }

  setApplicationState(state, durationMs = 0) {
    if (state === "idle") {
      this.clearApplicationStates();
      return;
    }
    if (!APPLICATION_STATE_PRIORITY.includes(state)) return;
    this._applicationStates.set(
      state,
      durationMs > 0 ? Date.now() + durationMs : Number.POSITIVE_INFINITY,
    );
    this._changed();
  }

  clearApplicationState(state) {
    if (state) this._applicationStates.delete(state);
    else this._applicationStates.clear();
    this._changed();
  }

  clearApplicationStates() {
    this._applicationStates.clear();
    this._changed();
  }

  requestAIExpression(expressionId, durationMs = 0) {
    const expression = this.getConfig().expressions.find(
      (item) => item.id === expressionId,
    );
    if (!expression) return false;
    const config = this._config;
    const duration =
      Number(durationMs) || Number(expression.durationMs) || config.displayDurationMs;
    this._aiExpressionId = expressionId;
    this._aiExpressionExpiresAt = Date.now() + Math.max(1000, duration);
    this._changed();
    return true;
  }

  getActiveExpression(motionState) {
    const activeApplicationState = this.getActiveApplicationState();
    const config = this._config;

    // An active application state always blocks an AI expression, even when
    // the user has not assigned artwork to that particular state yet.
    if (activeApplicationState) {
      return (
        config.expressions.find((item) => item.id === activeApplicationState) ||
        null
      );
    }

    const now = Date.now();
    if (this._aiExpressionId && this._aiExpressionExpiresAt > now) {
      return (
        config.expressions.find((item) => item.id === this._aiExpressionId) || null
      );
    }
    this._aiExpressionId = null;
    this._aiExpressionExpiresAt = 0;

    if (motionState === "IDLE" || motionState === "CHATTING") {
      return (
        config.expressions.find((item) => item.id === config.idleExpressionId) ||
        null
      );
    }
    return null;
  }

  getActiveApplicationState() {
    const now = Date.now();
    for (const [state, expiresAt] of this._applicationStates) {
      if (expiresAt <= now) this._applicationStates.delete(state);
    }
    return APPLICATION_STATE_PRIORITY.find((state) =>
      this._applicationStates.has(state),
    );
  }

  _changed() {
    if (this._onChange) this._onChange();
  }

  destroy() {
    if (this._settingsChangedId) {
      this._settings.disconnect(this._settingsChangedId);
      this._settingsChangedId = 0;
    }
    this._onChange = null;
    this._applicationStates.clear();
    this._aiExpressionId = null;
  }
}
