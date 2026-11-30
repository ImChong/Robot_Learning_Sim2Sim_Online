/** Neutral, violet-free obstacle preset colors shared by Playground composer & studio visuals. */
export const OBSTACLE_PRESET_COLORS = Object.freeze({
  box: '#4a4f57',
  sphere: '#3b82f6',
  cylinder: '#5a6370',
  capsule: '#4f5b66',
  ramp: '#7a6b54',
  stairs: '#686c73',
  hurdle: '#c95a49',
  mesh: '#3b6fb6',
});

export function normalizeSimulationThemeName(name) {
  return name === 'dark' ? 'dark' : 'light';
}

export function getSimulationThemeSettings(name) {
  const themeName = normalizeSimulationThemeName(name);
  if (themeName === 'dark') {
    // Proposal B: Notion Charcoal & Dot-Matrix (aligned with Robotics_Notebooks Dark)
    return {
      themeName,
      lightIntensityScale: 0,
      ambientIntensity: 0,
      sonicHemiIntensity: 0,
      sonicFillIntensity: 0,
      sonicRimIntensity: 0,
      backgroundRgb: [0.022, 0.022, 0.022],
      fogRgb: [0.106, 0.106, 0.106],
      fogDensity: 0.05,
      toneMappingExposure: 1.04,
      parkour: {
        backgroundRgb: [0.014, 0.014, 0.014],
        ambientIntensity: 0.22,
        sonicHemiSky: 0xd4d6d8,
        sonicHemiGround: 0x1f1f1f,
        sonicHemiIntensity: 0.44,
        sonicFillColor: 0xe6ecf5,
        sonicFillIntensity: 0.56,
        sonicRimColor: 0xf4f6fa,
        sonicRimIntensity: 0.4,
        lightIntensityScale: 1,
      },
      floor: {
        style: 'dot-matrix',
        base: '#171717',
        grid: '#232322',
        dotMinor: '#42423f',
        dotMajor: '#696864',
        roughness: 0.78,
        metalness: 0.0,
        reflectivity: 0.13,
        envMapIntensity: 0.08,
        fadeNear: 1.0,
        fadeFar: 12.0,
        spotlight: { color: '#8ab8fa', opacity: 0.026 },
      },
      robot: {
        shell: { color: '#e6e5e0', metalness: 0.24, roughness: 0.34, envMapIntensity: 0.88 },
        frame: { color: '#1f1f1f', metalness: 0.16, roughness: 0.52, envMapIntensity: 0.65 },
        visor: { color: '#181818', metalness: 0.24, roughness: 0.28, envMapIntensity: 0.85 },
        accent: { color: '#5b9cf6', metalness: 0.3, roughness: 0.3, envMapIntensity: 0.95 },
        chromatic: { metalness: 0.22, roughness: 0.36, envMapIntensity: 0.85 },
        translucent: { metalness: 0.1, roughness: 0.25, envMapIntensity: 0.6 },
      },
      obstacles: {
        structuralA: { color: '#363634', metalness: 0.12, roughness: 0.68, envMapIntensity: 0.55 },
        structuralB: { color: '#4b4b48', metalness: 0.16, roughness: 0.6, envMapIntensity: 0.6 },
        focal: { color: '#5b9cf6', metalness: 0.28, roughness: 0.3, envMapIntensity: 0.92 },
        custom: { metalness: 0.18, roughness: 0.48, envMapIntensity: 0.72 },
      },
      lights: {
        key: { color: '#fffcf7', intensity: 1.85 },
        fill: { color: '#dce4ef', intensity: 0.48 },
        rim: { color: '#f4f6fa', intensity: 0.92 },
        hemi: { sky: '#d4d6d8', ground: '#1f1f1f', intensity: 0.38 },
      },
      ibl: {
        room: '#161616',
        ceiling: '#dcddd9',
        key: '#fffbf4',
        fill: '#b8c4d4',
        rim: '#eef2f8',
      },
    };
  }

  // Light Mode: Proposal D (Warm Paper & Cobalt Lab) with Proposal B's dot-matrix floor pattern
  return {
    themeName,
    lightIntensityScale: 0,
    ambientIntensity: 0,
    sonicHemiIntensity: 0,
    sonicFillIntensity: 0,
    sonicRimIntensity: 0,
    backgroundRgb: [0.9, 0.885, 0.845],
    fogRgb: [0.925, 0.918, 0.894],
    fogDensity: 0.044,
    toneMappingExposure: 1.0,
    parkour: {
      backgroundRgb: [0.945, 0.935, 0.905],
      ambientIntensity: 0.22,
      sonicHemiSky: 0xffffff,
      sonicHemiGround: 0xc2beb4,
      sonicHemiIntensity: 0.5,
      sonicFillColor: 0xe4ecf8,
      sonicFillIntensity: 0.46,
      sonicRimColor: 0xffffff,
      sonicRimIntensity: 0.42,
      lightIntensityScale: 0.75,
    },
    floor: {
      style: 'dot-matrix',
      base: '#a7a399',
      grid: '#959086',
      dotMinor: '#7f7a70',
      dotMajor: '#5c574e',
      roughness: 0.84,
      metalness: 0.0,
      reflectivity: 0.1,
      envMapIntensity: 0.08,
      fadeNear: 1.0,
      fadeFar: 12.0,
      spotlight: null,
    },
    robot: {
      shell: { color: '#c4c9d1', metalness: 0.38, roughness: 0.3, envMapIntensity: 0.92 },
      frame: { color: '#191c22', metalness: 0.22, roughness: 0.46, envMapIntensity: 0.65 },
      visor: { color: '#14171c', metalness: 0.26, roughness: 0.28, envMapIntensity: 0.85 },
      accent: { color: '#1947c2', metalness: 0.26, roughness: 0.3, envMapIntensity: 0.88 },
      chromatic: { metalness: 0.22, roughness: 0.36, envMapIntensity: 0.85 },
      translucent: { metalness: 0.1, roughness: 0.25, envMapIntensity: 0.6 },
    },
    obstacles: {
      structuralA: { color: '#8f8c84', metalness: 0.06, roughness: 0.76, envMapIntensity: 0.42 },
      structuralB: { color: '#737069', metalness: 0.08, roughness: 0.72, envMapIntensity: 0.45 },
      focal: { color: '#1947c2', metalness: 0.24, roughness: 0.3, envMapIntensity: 0.88 },
      custom: { metalness: 0.14, roughness: 0.56, envMapIntensity: 0.62 },
    },
    lights: {
      key: { color: '#fffdf8', intensity: 1.38 },
      fill: { color: '#e4ecf8', intensity: 0.44 },
      rim: { color: '#ffffff', intensity: 0.56 },
      hemi: { sky: '#ffffff', ground: '#c2beb4', intensity: 0.64 },
    },
    ibl: {
      room: '#c9c5bc',
      ceiling: '#ffffff',
      key: '#fffdf8',
      fill: '#e4ecf8',
      rim: '#ffffff',
    },
  };
}
