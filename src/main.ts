import './style.css';
import { Engine } from './core/Engine';
import { HudOverlay } from './ui/HudOverlay';
import { BootstrapScene } from './world/BootstrapScene';

const canvasMount = document.getElementById('canvas-mount');
const hudRoot = document.getElementById('hud-root');

if (!canvasMount || !hudRoot) {
  throw new Error('Failed to mount Tengah Island: missing #canvas-mount or #hud-root element.');
}

const hud = new HudOverlay(hudRoot);
const world = new BootstrapScene();
const engine = new Engine({
  container: canvasMount,
  world,
  onFps: (fps) => {
    hud.setFps(fps);
  },
});

engine.start();

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    engine.dispose();
    hud.dispose();
  });
}
