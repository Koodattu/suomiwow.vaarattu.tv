import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

/**
 * Neutral studio reflections. Since Three.js r187 the PMREM is a small cube render
 * target that takes ~25 ms to filter, so it is generated here instead of downloaded.
 */
export function createFigurineEnvironment(renderer: THREE.WebGLRenderer) {
  const room = new RoomEnvironment(), generator = new THREE.PMREMGenerator(renderer);
  const target = generator.fromScene(room, 0.04);
  generator.dispose(); room.dispose();
  return target;
}
