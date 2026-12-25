// Entry point: the renderer, the camera and the frame loop, and nothing else.
// Gameplay lives in scenes under src/scenes/.

import * as THREE from 'three';
import { SceneManager } from './scene.js';
import { NorthboundScene } from './scenes/NorthboundScene.js';
import { registerIcons } from './icons.js';
import { themeColor } from './theme.js';
import { detectDevice } from './device.js';

registerIcons(['play', 'pause', 'hand', 'box', 'rotate-ccw', 'phone', 'x', 'heart', 'eye', 'chevron-left', 'chevron-right', 'search', 'eye-off', 'radio', 'package', 'car-front', 'door-open', 'house', 'arrow-left', 'arrow-right', 'arrow-up', 'arrow-down', 'shield-check', 'shield-alert', 'book-open', 'smartphone', 'monitor-down']);

const device = detectDevice();
document.documentElement.classList.toggle('device-touch', device.touch);
document.documentElement.classList.toggle('device-tablet', device.tablet);

const stage = document.getElementById('stage');

const renderer = new THREE.WebGLRenderer({
  antialias: true,
  powerPreference: 'high-performance'
});

// Phones report a device pixel ratio of 3, which means rendering nine times the
// pixels for a difference nobody can see and a frame rate everybody can.
// The manager nudges this ratio down and up while the game runs to hold 60 Hz.
renderer.setPixelRatio(device.startPixelRatio);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.04;
renderer.setClearColor(themeColor('--bg'));
stage.appendChild(renderer.domElement);

const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 500);
camera.position.set(0, 3, 7);
camera.lookAt(0, 0, 0);

// On window so the running game can be inspected from outside the module graph.
window.game = new SceneManager(renderer, camera, stage, device);
window.game.start(NorthboundScene);
window.game.run();
