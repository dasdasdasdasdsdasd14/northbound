import * as THREE from 'three';

const MATERIAL_CONFIG = {
  skin: { roughness: 0.53, metalness: 0, clearcoat: 0.18, clearcoatRoughness: 0.38, sheen: 0.12, sheenRoughness: 0.65 },
  fabric: { roughness: 0.87, metalness: 0, sheen: 0.22, sheenRoughness: 0.8 },
  hair: { roughness: 0.58, metalness: 0, clearcoat: 0.2, clearcoatRoughness: 0.32 },
  leather: { roughness: 0.35, metalness: 0, clearcoat: 0.45, clearcoatRoughness: 0.24 },
  eyes: { roughness: 0.09, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.04 }
};

const SURFACE_NOISE = `
float northboundHash(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}

float northboundNoise(vec3 p) {
  vec3 cell = floor(p);
  vec3 local = fract(p);
  local = local * local * (3.0 - 2.0 * local);
  float a = northboundHash(cell);
  float b = northboundHash(cell + vec3(1.0, 0.0, 0.0));
  float c = northboundHash(cell + vec3(0.0, 1.0, 0.0));
  float d = northboundHash(cell + vec3(1.0, 1.0, 0.0));
  float e = northboundHash(cell + vec3(0.0, 0.0, 1.0));
  float f = northboundHash(cell + vec3(1.0, 0.0, 1.0));
  float g = northboundHash(cell + vec3(0.0, 1.0, 1.0));
  float h = northboundHash(cell + vec3(1.0, 1.0, 1.0));
  return mix(
    mix(mix(a, b, local.x), mix(c, d, local.x), local.y),
    mix(mix(e, f, local.x), mix(g, h, local.x), local.y),
    local.z
  );
}
`;

function installMaterialShader(material, role) {
  const isWater = role === 'water';
  const isWind = role === 'wind';

  material.onBeforeCompile = (shader) => {
    if (isWater || isWind) shader.uniforms.uNorthboundTime = { value: 0 };

    shader.vertexShader = `${isWind ? 'uniform float uNorthboundTime;\n' : ''}varying vec3 vNorthboundWorldPosition;\n` + shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
${isWind ? `#ifdef USE_INSTANCING
  float northboundPhase = instanceMatrix[3].x * 0.11 + instanceMatrix[3].z * 0.07;
#else
  float northboundPhase = 0.0;
#endif
  float northboundTip = smoothstep(-0.35, 1.55, position.y);
  transformed.x += sin(uNorthboundTime * 0.75 + northboundPhase) * 0.035 * northboundTip;
  transformed.z += cos(uNorthboundTime * 0.61 + northboundPhase * 1.3) * 0.022 * northboundTip;
` : ''}#ifdef USE_INSTANCING
  vec4 northboundWorldPosition = modelMatrix * instanceMatrix * vec4(transformed, 1.0);
#else
  vec4 northboundWorldPosition = modelMatrix * vec4(transformed, 1.0);
#endif
  vNorthboundWorldPosition = northboundWorldPosition.xyz;`
    );

    shader.fragmentShader = `${isWater ? 'uniform float uNorthboundTime;\n' : ''}varying vec3 vNorthboundWorldPosition;\n${SURFACE_NOISE}` + shader.fragmentShader
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
float northboundMacro = northboundNoise(vNorthboundWorldPosition * 1.15);
float northboundGrain = sin(vNorthboundWorldPosition.x * 19.7 + sin(vNorthboundWorldPosition.z * 13.1)) * cos(vNorthboundWorldPosition.y * 17.3 + vNorthboundWorldPosition.z * 3.7);
float northboundSurfaceDetail = mix(northboundMacro, northboundGrain * 0.5 + 0.5, 0.24);
diffuseColor.rgb *= 0.96 + northboundSurfaceDetail * 0.08;`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
roughnessFactor = clamp(roughnessFactor + (northboundSurfaceDetail - 0.5) * 0.12, 0.04, 1.0);`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
vec3 northboundDpDx = dFdx(-vViewPosition);
vec3 northboundDpDy = dFdy(-vViewPosition);
float northboundDhDx = dFdx(northboundSurfaceDetail);
float northboundDhDy = dFdy(northboundSurfaceDetail);
vec3 northboundR1 = cross(northboundDpDy, normal);
vec3 northboundR2 = cross(normal, northboundDpDx);
float northboundDet = dot(northboundDpDx, northboundR1);
if (abs(northboundDet) > 0.00001) {
  normal = normalize(abs(northboundDet) * normal - sign(northboundDet) * (northboundDhDx * northboundR1 + northboundDhDy * northboundR2) * 0.008);
}
${isWater ? `float northboundWaveA = vNorthboundWorldPosition.x * 0.38 + vNorthboundWorldPosition.z * 0.27 + uNorthboundTime * 0.72;
float northboundWaveB = vNorthboundWorldPosition.x * 0.21 - vNorthboundWorldPosition.z * 0.33 - uNorthboundTime * 0.51;
float northboundSlopeX = cos(northboundWaveA) * 0.38 * 0.55 + cos(northboundWaveB) * 0.21 * 0.32;
float northboundSlopeZ = cos(northboundWaveA) * 0.27 * 0.55 - cos(northboundWaveB) * 0.33 * 0.32;
vec3 northboundAxisX = normalize((viewMatrix * vec4(1.0, 0.0, 0.0, 0.0)).xyz);
vec3 northboundAxisZ = normalize((viewMatrix * vec4(0.0, 0.0, 1.0, 0.0)).xyz);
normal = normalize(normal - northboundAxisX * northboundSlopeX * 0.22 - northboundAxisZ * northboundSlopeZ * 0.22);
float northboundFresnel = pow(clamp(1.0 - abs(dot(normalize(normal), normalize(vViewPosition))), 0.0, 1.0), 4.0);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.31, 0.48, 0.53), northboundFresnel * 0.42);
` : ''}`
      );

    material.userData.northboundShader = shader;
  };
  material.customProgramCacheKey = () => `northbound-realistic-${role}-v1`;
  material.needsUpdate = true;
}

export function installNorthboundShaders(root, { waterMaterial, windMaterials = [] } = {}) {
  const windSet = new Set(windMaterials);
  const seen = new Set();
  const animated = [];

  root.traverse((object) => {
    if (!object.material) return;
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    for (const material of materials) {
      if ((!material.isMeshStandardMaterial && !material.isMeshPhysicalMaterial) || seen.has(material)) continue;
      seen.add(material);
      const role = material === waterMaterial ? 'water' : windSet.has(material) ? 'wind' : 'surface';
      installMaterialShader(material, role);
      if (role !== 'surface') animated.push(material);
    }
  });

  return (time) => {
    for (const material of animated) {
      const shader = material.userData.northboundShader;
      if (shader?.uniforms.uNorthboundTime) shader.uniforms.uNorthboundTime.value = time;
    }
  };
}

export function configureCinematicRenderer(renderer, { pixelRatio = renderer.getPixelRatio(), exposure = 1.04 } = {}) {
  renderer.setPixelRatio(Math.min(pixelRatio, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = exposure;
  return renderer;
}

export function configureCharacterMaterial(material, type) {
  if (!material) return material;
  const settings = MATERIAL_CONFIG[type];
  if (!settings) return material;

  if (material.isMeshPhysicalMaterial) Object.assign(material, settings);
  else if (material.isMeshStandardMaterial) {
    material.roughness = settings.roughness;
    material.metalness = settings.metalness;
  }
  material.needsUpdate = true;
  return material;
}

export function installCinematicSurface(material, type = 'surface') {
  if (!material?.isMeshStandardMaterial && !material?.isMeshPhysicalMaterial) return;
  installMaterialShader(material, type === 'water' || type === 'wind' ? type : 'surface');
}

export function installCharacterGraphics(character, { skin = [], hair = [], fabric = [], leather = [], eyes = [] } = {}) {
  const groups = [[skin, 'skin'], [hair, 'hair'], [fabric, 'fabric'], [leather, 'leather'], [eyes, 'eyes']];
  const seen = new Set();

  for (const [materials, type] of groups) {
    for (const material of materials) {
      if (!material || seen.has(material)) continue;
      seen.add(material);
      configureCharacterMaterial(material, type);
      if (type !== 'eyes') installCinematicSurface(material, type);
    }
  }

  character.traverse((object) => {
    if (object.isMesh && object.geometry) object.geometry.computeVertexNormals();
  });
}

export function createCinematicLighting(scene) {
  const ambient = new THREE.HemisphereLight(0xc9dcff, 0x625345, 1.15);
  const sun = new THREE.DirectionalLight(0xffe1bd, 2.4);
  sun.position.set(-35, 55, 25);
  scene.add(ambient, sun);
  return { ambient, sun };
}
