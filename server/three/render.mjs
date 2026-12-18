// CPU-only bridge. The project's own code owns every camera, object and keyframe.
import * as THREE from 'three';
import { SVGRenderer } from 'three/addons/renderers/SVGRenderer.js';
import { DOMImplementation, XMLSerializer } from '@xmldom/xmldom';
import { Resvg } from '@resvg/resvg-js';

export { THREE };

const document = new DOMImplementation().createDocument(null, null, null);
const serializer = new XMLSerializer();

// Three's SVGRenderer uses the browser document when allocating a path.
function withDocument(fn) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', { configurable: true, value: document });
  try {
    return fn();
  } finally {
    if (previous) Object.defineProperty(globalThis, 'document', previous);
    else delete globalThis.document;
  }
}

export function createRenderer(width, height) {
  if (![width, height].every(n => Number.isInteger(n) && n > 0 && n <= 8192) || width * height > 16_777_216) {
    throw new RangeError('Invalid frame dimensions');
  }
  const renderer = withDocument(() => new SVGRenderer());
  renderer.domElement.style = {};
  renderer.setSize(width, height);
  renderer.setPrecision(3);
  return (scene, camera) => {
    if (!scene?.isScene || !(camera instanceof THREE.Camera)) throw new TypeError('Expected a Three.js scene and camera');
    withDocument(() => renderer.render(scene, camera));
    const svg = serializer.serializeToString(renderer.domElement);
    return new Resvg(svg, {
      background: scene.background?.isColor ? scene.background.getStyle() : undefined,
      font: { loadSystemFonts: false },
    }).render().asPng();
  };
}
