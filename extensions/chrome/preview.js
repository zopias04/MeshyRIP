import {
  Box3, DirectionalLight, GLTFLoader, HemisphereLight, LoadingManager,
  MeshoptDecoder, OrbitControls, PerspectiveCamera, Scene, Sphere, Vector3, WebGLRenderer,
} from "./vendor/preview-engine.js";

export function loadModel(glb) {
  const manager = new LoadingManager().setURLModifier((url) => {
    if (/^(blob:|data:)/i.test(url)) return url;
    throw new Error("The model refers to files outside the GLB.");
  });
  return new GLTFLoader(manager).setMeshoptDecoder(MeshoptDecoder).parseAsync(glb, "");
}

export function disposeModel(model) {
  const geometries = new Set();
  const materials = new Set();
  const textures = new Set();
  const images = new Set();

  model.traverse((object) => {
    if (object.geometry) geometries.add(object.geometry);
    if (object.material) {
      for (const material of [object.material].flat()) materials.add(material);
    }
  });
  for (const material of materials) {
    for (const value of Object.values(material)) {
      if (value?.isTexture) textures.add(value);
    }
    material.dispose();
  }
  for (const texture of textures) {
    if (texture.image?.close) images.add(texture.image);
    texture.dispose();
  }
  for (const image of images) image.close();
  for (const geometry of geometries) geometry.dispose();
}

export function createPreview(canvas) {
  let renderer;
  try {
    renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true });
  } catch {
    throw new Error("WebGL is unavailable in this Firefox window.");
  }
  const scene = new Scene();
  const camera = new PerspectiveCamera(38);
  const controls = new OrbitControls(camera, canvas);
  const keyLight = new DirectionalLight(0xfff5e7, 2.5);
  const fillLight = new DirectionalLight(0xdbeaff, 1.6);
  let model;

  keyLight.position.set(4, 6, 5);
  fillLight.position.set(-4, 2, -4);
  scene.add(new HemisphereLight(0xffffff, 0x7d8c9a, 2.2), keyLight, fillLight);
  controls.enablePan = false;
  controls.addEventListener("change", render);

  function render() {
    if (!model || canvas.hidden) return;
    renderer.render(scene, camera);
  }

  function clear() {
    if (!model) return;
    scene.remove(model);
    disposeModel(model);
    model = undefined;
  }

  return {
    clear,
    reset() {
      controls.reset();
    },
    show(nextModel) {
      const bounds = new Box3().setFromObject(nextModel);
      if (bounds.isEmpty()) throw new Error("No mesh geometry was found.");
      const { center, radius } = bounds.getBoundingSphere(new Sphere());
      if (!Number.isFinite(radius) || radius <= 0) throw new Error("The model has invalid dimensions.");

      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.near = radius / 100;
      camera.far = radius * 30;
      camera.updateProjectionMatrix();
      const halfFov = Math.atan(Math.tan(Math.PI * camera.fov / 360) * Math.min(camera.aspect, 1));
      const distance = radius * 1.16 / Math.sin(halfFov);
      const angle = new Vector3(1, 0.6, 1.7).normalize();
      camera.position.copy(center).addScaledVector(angle, distance);
      controls.target.copy(center);
      controls.minDistance = radius * 1.05;
      controls.maxDistance = radius * 12;

      clear();
      model = nextModel;
      scene.add(model);
      controls.update();
      controls.saveState();
      render();

      let hasTextures = false;
      model.traverse((object) => {
        if (!object.material) return;
        hasTextures ||= [object.material].flat().some((material) => (
          Object.values(material).some((value) => value?.isTexture)
        ));
      });
      return hasTextures;
    },
  };
}
