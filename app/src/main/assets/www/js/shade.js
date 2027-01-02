import * as THREE from './vendor/three.module.min.js';
import { N } from './map.js';

// What all materials share: the clock, the fog of war and a noise texture. `dress` adds them to a
// built-in material of three.js, together with changes of its own.

export const fogData = new Uint8Array(N * N);
const fogTex = new THREE.DataTexture(fogData, N, N, THREE.RedFormat);
fogTex.magFilter = fogTex.minFilter = THREE.LinearFilter;
fogTex.needsUpdate = true;

export const shared = { uTime: { value: 0 }, uFog: { value: fogTex }, uNoise: { value: null } };
export const FOG_GLSL = `uniform sampler2D uFog; float fogLight(vec2 p){ float f = 1.0 - texture2D(uFog, p / ${N}.0).r; return f * f; }`;

export function dress(mat, { key = 'plain', vHead = '', vBody = '', fHead = '', parts = {} } = {}) {
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, shared);
    s.vertexShader = `varying vec3 vW; uniform float uTime;\n${vHead}\n${s.vertexShader}`
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${vBody}`)
      .replace('#include <project_vertex>', `#include <project_vertex>
        vec4 wp = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
        wp = instanceMatrix * wp;
        #endif
        vW = (modelMatrix * wp).xyz;`);
    let f = `varying vec3 vW; uniform float uTime; uniform sampler2D uNoise;\n${FOG_GLSL}\n${fHead}\n${s.fragmentShader}`;
    for (const [chunk, code] of Object.entries(parts)) f = f.replace(`#include <${chunk}>`, code.replace('@', `#include <${chunk}>`));
    s.fragmentShader = f.replace('#include <opaque_fragment>', '#include <opaque_fragment>\ngl_FragColor.rgb *= fogLight(vW.xz);');
  };
  mat.customProgramCacheKey = () => key;
  return mat;
}
