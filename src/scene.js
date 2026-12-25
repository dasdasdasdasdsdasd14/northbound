// The unit of structure, and the scene manager that runs one at a time.
//
// Three.js has no scene lifecycle of its own — it gives you a scene graph and
// a render call, and nothing that says when to build, update or tear down. This
// is that missing piece, kept deliberately small.

import * as THREE from 'three';

/// One screen of the game: a menu, a level, a game-over card.
///
/// Subclass it in src/scenes/ and override what you need. `this.root` is a
/// THREE.Scene — add your objects to it and the manager renders it for you.
export class Scene {
  constructor(game) {
    this.game = game;
    this.root = new THREE.Scene();
  }

  /// Build the world. Called once, before the first frame.
  create() {}

  /// Advance the game. `dt` is seconds since the last frame, already capped.
  update(dt) {}

  /// The panel changed size. The camera has already been updated.
  resize(width, height) {}

  /// Release anything create() allocated outside the scene graph — timers,
  /// listeners, HUD elements. Geometries, materials and textures inside
  /// `this.root` are disposed for you.
  dispose() {}
}

/// Owns the renderer, the camera and the frame loop, and runs one Scene.
export class SceneManager {
  constructor(renderer, camera, stage, device = null) {
    this.renderer = renderer;
    this.camera = camera;
    this.stage = stage;
    this.device = device;
    this.clock = new THREE.Clock();
    this.scene = null;

    // Resolution budget: the frame rate is held steady by trading pixels for
    // time, never going above the device's cap.
    this.pixelRatio = renderer.getPixelRatio();
    this.maxPixelRatio = device?.maxPixelRatio ?? Math.min(window.devicePixelRatio || 1, 2);
    this.pixelCeiling = Math.max(this.maxPixelRatio, this.pixelRatio);
    this.minPixelRatio = Math.min(0.65, this.pixelRatio);
    this.frameTime = 0;
    this.sampleTimer = 0;
    this.fastSamples = 0;
    this.lastRaiseAt = -1e9;

    // The panel can be any shape, a phone's or a wide window's, and can change
    // while the game runs, so the canvas follows the element rather than the
    // window.
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(stage);
  }

  /// Replaces the running scene. Pass the class, not an instance.
  start(SceneClass, ...args) {
    if (this.scene) {
      this.scene.dispose();
      disposeSceneGraph(this.scene.root);
    }
    this.scene = new SceneClass(this, ...args);
    this.scene.create();
    this.resize();
    return this.scene;
  }

  resize() {
    const width = this.stage.clientWidth;
    const height = this.stage.clientHeight;
    if (width === 0 || height === 0) return;

    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    // Without this the new aspect never reaches the projection matrix and the
    // picture stays stretched.
    this.camera.updateProjectionMatrix();
    if (this.scene) this.scene.resize(width, height);
  }

  run() {
    // setAnimationLoop rather than requestAnimationFrame: it pauses when the
    // page is hidden, which rAF does not reliably do in a web view.
    this.renderer.setAnimationLoop(() => {
      // Capped because a backgrounded tab returns one enormous delta, and
      // anything integrating against it teleports through the world.
      const raw = this.clock.getDelta();
      const dt = Math.min(raw, 0.1);
      if (this.scene) {
        this.scene.update(dt);
        this.renderer.render(this.scene.root, this.camera);
      }
      this.adaptResolution(raw);
    });
  }

  /// Holds the display's refresh rate by trading render resolution for frame
  /// time: drop a step as soon as frames run long, climb back only after a
  /// stretch of comfortable frames, and remember a step that could not hold.
  adaptResolution(raw) {
    if (!(raw > 0) || raw > 0.25) return;
    this.frameTime = this.frameTime ? this.frameTime * 0.94 + raw * 0.06 : raw;
    this.sampleTimer += raw;
    if (this.sampleTimer < 1) return;
    this.sampleTimer = 0;
    const now = performance.now();
    if (this.frameTime > 0.019) {
      this.fastSamples = 0;
      if (this.pixelRatio > this.minPixelRatio + 0.01) {
        const lowered = Math.max(this.minPixelRatio, this.pixelRatio * 0.86);
        if (now - this.lastRaiseAt < 8000) this.pixelCeiling = Math.min(this.pixelCeiling, lowered);
        this.applyPixelRatio(lowered);
      }
      return;
    }
    if (this.frameTime < 0.0172) {
      this.fastSamples++;
      if (this.fastSamples >= 5 && this.pixelRatio < this.pixelCeiling - 0.01) {
        this.fastSamples = 0;
        this.lastRaiseAt = now;
        this.applyPixelRatio(Math.min(this.pixelCeiling, this.pixelRatio * 1.09));
      }
      return;
    }
    this.fastSamples = 0;
  }

  applyPixelRatio(ratio) {
    if (Math.abs(ratio - this.pixelRatio) < 0.008) return;
    this.pixelRatio = ratio;
    this.renderer.setPixelRatio(ratio);
  }
}

/// Frees the GPU memory behind a scene graph.
///
/// Removing a mesh from a scene does not release its geometry or its material —
/// those live on until disposed, and a game that restarts a few times without
/// this will run the device out of memory.
export function disposeSceneGraph(root) {
  root.traverse((object) => {
    if (object.geometry) object.geometry.dispose();

    const materials = Array.isArray(object.material)
      ? object.material
      : object.material ? [object.material] : [];

    for (const material of materials) {
      for (const value of Object.values(material)) {
        if (value && value.isTexture) value.dispose();
      }
      material.dispose();
    }
  });
  root.clear();
}
