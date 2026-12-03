import { normalizeTextures } from "./normalize-textures.js";
import { createPreview, disposeModel, loadModel } from "./preview.js";
import { splitRobloxFbxMeshes } from "./roblox-fbx.js";
import { bakeRobloxUvs } from "./roblox-uv.js";
import { collectTextures, exportTexturedObj, zipModel } from "./texture-archive.js";
import { exportFbx } from "./vendor/preview-engine.js";

const linksSelect = document.getElementById("links");
const formatSelect = document.getElementById("format");
const scanButton = document.getElementById("scan");
const convertButton = document.getElementById("convert");
const statusEl = document.getElementById("status");
const progress = document.getElementById("progress");
const sandboxFrame = document.getElementById("sandbox");
const canvas = document.getElementById("model-canvas");
const previewStatus = document.getElementById("preview-status");
const previewDetails = document.getElementById("preview-details");
const textureStatus = document.getElementById("texture-status");
const resetView = document.getElementById("reset-view");
const includeTextures = document.getElementById("include-textures");
const robloxUvFix = document.getElementById("roblox-uv-fix");
const textureHelp = document.getElementById("texture-help");
const sandboxReady = document.readyState === "complete" ? Promise.resolve() : new Promise((resolve) => {
  window.addEventListener("load", resolve, { once: true });
});

let jobId = 0;
let previewRevision = 0;
let modelRequest;
let viewer;

function setBusy(isBusy, text) {
  scanButton.disabled = isBusy;
  linksSelect.disabled = isBusy;
  formatSelect.disabled = isBusy;
  updateFormatControls();
  convertButton.disabled = isBusy || !linksSelect.value;
  progress.hidden = !isBusy;
  statusEl.textContent = text;
}

function isMeshySite(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && (url.hostname === "meshy.ai" || url.hostname.endsWith(".meshy.ai"));
  } catch {
    return false;
  }
}

function isMeshyUrl(value) {
  if (!isMeshySite(value)) return false;
  const clean = value.split("#")[0];
  return /\.meshy(?:$|[?&])/i.test(clean) || clean.includes("misc/cdn-models");
}

function baseNameFromUrl(value) {
  try {
    const path = new URL(value).pathname.split("/").pop() || "model.meshy";
    const decoded = decodeURIComponent(path).replace(/\.meshy$/i, "");
    return decoded.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").replace(/[. ]+$/g, "") || "model";
  } catch {
    return "model";
  }
}

function scanPageForMeshyLinks() {
  const urls = new Set();
  const add = (value) => {
    if (!value || typeof value !== "string") return;
    try {
      const url = new URL(value, location.href);
      const clean = url.href.split("#")[0];
      if (/\.meshy(?:$|[?&])/i.test(clean) || clean.includes("misc/cdn-models")) urls.add(url.href);
    } catch {
      // Ignore invalid URLs.
    }
  };

  performance.getEntriesByType("resource").forEach((entry) => add(entry.name));
  document.querySelectorAll("a[href]").forEach((el) => add(el.getAttribute("href")));
  document.querySelectorAll("[src]").forEach((el) => add(el.getAttribute("src")));
  document.querySelectorAll("[data-src],[data-url],[data-model-url]").forEach((el) => {
    add(el.getAttribute("data-src"));
    add(el.getAttribute("data-url"));
    add(el.getAttribute("data-model-url"));
  });
  for (const match of document.documentElement.innerHTML.matchAll(/https?:\/\/[^"'<>\\\s]+(?:\.meshy|misc\/cdn-models)[^"'<>\\\s]*/gi)) {
    add(match[0]);
  }

  return [...urls].slice(0, 50);
}

async function getActiveTab() {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) throw new Error("Could not access the current tab.");
  if (!tab.url || !isMeshySite(tab.url)) throw new Error("Open your model on Meshy first.");
  return tab;
}

async function getLinksFromActiveTab() {
  const tab = await getActiveTab();
  const all = new Set();

  const remembered = await browser.runtime.sendMessage({ type: "get-meshy-requests", tabId: tab.id }).catch(() => null);
  for (const link of remembered?.links || []) all.add(link);

  try {
    const response = await browser.tabs.sendMessage(tab.id, { type: "scan-meshy-links" });
    for (const link of response?.links || []) all.add(link);
  } catch {
    const [result] = await browser.scripting.executeScript({
      target: { tabId: tab.id },
      func: scanPageForMeshyLinks,
    });
    for (const link of result?.result || []) all.add(link);
  }

  return [...all].filter(isMeshyUrl).slice(0, 50);
}

function fillLinks(links) {
  const selected = linksSelect.value;
  linksSelect.replaceChildren();
  for (const link of links) {
    const option = document.createElement("option");
    option.value = link;
    option.textContent = link;
    linksSelect.append(option);
  }
  if (links.includes(selected)) linksSelect.value = selected;
  else if (links.length) linksSelect.selectedIndex = 0;
}

async function downloadBlob(blob, filename) {
  const objectUrl = URL.createObjectURL(blob);
  try {
    await browser.downloads.download({ url: objectUrl, filename, conflictAction: "uniquify", saveAs: false });
  } finally {
    setTimeout(() => URL.revokeObjectURL(objectUrl), 60000);
  }
}

async function convertInSandbox(buffer, format, inputFormat = "meshy") {
  await sandboxReady;
  return new Promise((resolve, reject) => {
    const id = ++jobId;
    const timer = setTimeout(() => {
      window.removeEventListener("message", onMessage);
      reject(new Error("The decoder did not respond."));
    }, 60000);
    const onMessage = (event) => {
      if (event.source !== sandboxFrame.contentWindow || event.data?.id !== id) return;
      clearTimeout(timer);
      window.removeEventListener("message", onMessage);
      if (event.data.ok) resolve(event.data.output);
      else reject(new Error(event.data.error || "Conversion failed"));
    };
    window.addEventListener("message", onMessage);
    sandboxFrame.contentWindow.postMessage({ type: "convert", id, format, inputFormat, buffer }, "*", [buffer]);
  });
}

function getDecodedModel(url) {
  if (modelRequest?.url === url) return modelRequest.result;
  modelRequest?.controller.abort();

  const controller = new AbortController();
  const request = { url, controller };
  request.result = (async () => {
    const response = await fetch(url, { credentials: "include", redirect: "follow", signal: controller.signal });
    if (!response.ok) throw new Error(`Download failed: ${response.status} ${response.statusText}`);
    const buffer = await response.arrayBuffer();
    controller.signal.throwIfAborted();
    const glb = await convertInSandbox(buffer, "glb");
    controller.signal.throwIfAborted();
    return normalizeTextures(glb);
  })().catch((error) => {
    if (modelRequest === request) modelRequest = undefined;
    throw error;
  });
  modelRequest = request;
  return request.result;
}

async function updatePreview() {
  const revision = ++previewRevision;
  const url = linksSelect.value;
  viewer?.clear();
  canvas.hidden = true;
  resetView.hidden = true;
  previewDetails.hidden = true;
  previewStatus.hidden = false;
  previewStatus.textContent = url ? "Loading preview…" : "Select a model to preview.";
  if (!url) {
    modelRequest?.controller.abort();
    modelRequest = undefined;
    return;
  }

  let scene;
  try {
    const glb = await getDecodedModel(url);
    if (revision !== previewRevision) return;
    ({ scene } = await loadModel(glb));
    if (revision !== previewRevision) return;
    viewer ??= createPreview(canvas);
    canvas.hidden = false;
    const hasTextures = viewer.show(scene);
    scene = undefined;
    textureStatus.textContent = hasTextures ? "Embedded textures" : "No embedded textures";
    previewStatus.hidden = true;
    previewDetails.hidden = false;
    resetView.hidden = false;
  } catch (error) {
    if (revision !== previewRevision) return;
    canvas.hidden = true;
    previewStatus.textContent = `Preview unavailable. ${error.message}`;
  } finally {
    if (scene) disposeModel(scene);
  }
}

async function scan() {
  try {
    setBusy(true, "Searching for .meshy files in the current tab network activity...");
    const links = await getLinksFromActiveTab();
    fillLinks(links);
    statusEl.textContent = links.length
      ? `${links.length} .meshy file(s) found.`
      : "No .meshy file found. Reload the page with the extension installed and try again.";
  } catch (error) {
    statusEl.textContent = `Scan error: ${error.message}`;
  } finally {
    setBusy(false, statusEl.textContent);
  }
  void updatePreview();
}

scanButton.addEventListener("click", scan);
linksSelect.addEventListener("change", updatePreview);
resetView.addEventListener("click", () => viewer?.reset());

function updateFormatControls() {
  const format = formatSelect.value;
  const supportsTextures = format !== "stl";
  includeTextures.disabled = !supportsTextures || formatSelect.disabled;
  robloxUvFix.disabled = includeTextures.disabled || (format === "obj" && !includeTextures.checked);
  textureHelp.textContent = format === "obj" && !includeTextures.checked
    ? "Choose Include textures to export OBJ UVs and materials."
    : format === "fbx" && robloxUvFix.checked
      ? "Splits large static meshes at 20,000 triangles and bakes UV transforms."
      : supportsTextures
        ? "Adds a textures folder for images embedded in the model."
        : "STL does not support textures.";
  const suffix = supportsTextures && includeTextures.checked ? " ZIP" : "";
  convertButton.textContent = `Download ${format.toUpperCase()}${suffix}`;
}

formatSelect.addEventListener("change", updateFormatControls);
includeTextures.addEventListener("change", updateFormatControls);
robloxUvFix.addEventListener("change", updateFormatControls);

convertButton.addEventListener("click", async () => {
  const url = linksSelect.value;
  if (!url) {
    statusEl.textContent = "No .meshy file selected.";
    return;
  }

  try {
    const format = formatSelect.value;
    const asZip = includeTextures.checked && format !== "stl";
    const fixUvs = robloxUvFix.checked && !robloxUvFix.disabled;
    const baseName = baseNameFromUrl(url);
    setBusy(true, `Preparing ${format.toUpperCase()}${asZip ? " ZIP" : ""}…`);
    const decoded = await getDecodedModel(url);
    const glb = fixUvs ? await bakeRobloxUvs(decoded) : decoded;
    let output = glb;
    let textureCount = 0;
    let meshSplit;
    if (format === "fbx" || asZip) {
      const model = await loadModel(glb);
      try {
        if (format === "fbx") {
          if (fixUvs) meshSplit = splitRobloxFbxMeshes(model.scene);
          output = await exportFbx(model.scene, model.animations);
        }
        if (asZip) {
          const textures = await collectTextures(model.parser);
          textureCount = textures.size;
          const files = format === "obj"
            ? exportTexturedObj(model, textures, baseName)
            : { [`${baseName}.${format}`]: new Uint8Array(output) };
          output = zipModel(files, textures);
        }
      } finally {
        disposeModel(model.scene);
      }
    } else if (format !== "glb") {
      output = await convertInSandbox(glb.slice(0), format, "glb");
    }
    const mimeTypes = { stl: "model/stl", obj: "model/obj", glb: "model/gltf-binary", fbx: "application/octet-stream" };
    const mimeType = asZip ? "application/zip" : mimeTypes[format];
    await downloadBlob(new Blob([output], { type: mimeType }), `${baseName}.${asZip ? "zip" : format}`);
    const result = asZip
      ? `ZIP generated with ${textureCount} embedded texture file(s).`
      : `${format.toUpperCase()} generated.`;
    const splitNote = meshSplit?.extraParts ? ` Added ${meshSplit.extraParts} mesh parts for Roblox.` : "";
    const skippedNote = meshSplit?.skipped ? ` ${meshSplit.skipped} mesh(es) still exceed Roblox's triangle limit.` : "";
    statusEl.textContent = result + splitNote + skippedNote;
  } catch (error) {
    statusEl.textContent = `Error: ${error.message}`;
  } finally {
    setBusy(false, statusEl.textContent);
  }
});

document.addEventListener("DOMContentLoaded", scan);
