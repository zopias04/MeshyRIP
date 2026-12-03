# meshyRIP

<img src="extensions/firefox/logo.png" width="104" height="104" alt="meshyRIP logo">

Preview Meshy models and export them as STL, OBJ, GLB, or FBX in Chrome and Firefox. Model decoding and file conversion run locally in the browser.

## Features

- Detect models loaded in the active Meshy tab.
- Preview the selected model with drag-to-rotate, zoom, and reset controls.
- Export STL for 3D printing or OBJ, GLB, and FBX for 3D tools.
- Include embedded textures in a ZIP. OBJ archives also include a material file.
- Automatically convert embedded WebP textures to PNG.

## Installation

Download and extract the repository ZIP, or clone the repository. Open a terminal in the project folder.

### Download the decoder

The setup script downloads `mesh_loader.js` and `mesh_loader.wasm` directly from Meshy and copies them into both extension folders.

**Windows**

Open `scripts/setup-vendor.cmd` in File Explorer, or run this command in Command Prompt.

```cmd
scripts\setup-vendor.cmd
```

**macOS or Linux**

```sh
sh ./scripts/setup-vendor.sh
```

For manual setup, save [mesh_loader.js](https://www.meshy.ai/pt-BR/resource/decrypt/mesh_loader.js) and [mesh_loader.wasm](https://www.meshy.ai/pt-BR/resource/decrypt/mesh_loader.wasm) to the `vendor/` folder for the browser you use. For example, Chrome uses `extensions/chrome/vendor/`. Use **Save Link As** if the JavaScript opens as text.

### Chrome

1. Open `chrome://extensions`.
2. Turn on **Developer mode** and select **Load unpacked**.
3. Select the `extensions/chrome/` folder.

### Firefox

1. Open `about:debugging#/runtime/this-firefox` in Firefox 154 or newer.
2. Select **Load Temporary Add-on**.
3. Open `extensions/firefox/manifest.json`.

Firefox clears temporary add-ons when it restarts. Use **Reload** in `about:debugging` to apply updates during a session.

## Usage

1. Open a model on Meshy and refresh the page.
2. Open **meshyRIP** and select a detected model.
3. Choose an output format and select **Download**.

Select **Include textures (ZIP)** for OBJ, GLB, or FBX to package the model with a `textures/` folder. This option saves images embedded in the decoded model. STL stores geometry for 3D printing.

For Roblox Studio, turn on **Roblox fix** when exporting GLB, FBX, or a textured OBJ ZIP. For high-poly models, select **FBX** to split large static meshes. Leave **Merge Meshes** off in the Studio importer so it keeps the smaller parts.

## Update log

### v1.1.1

- Fixed an FBX export issue in Chrome and Firefox that could cause visible artifacts when Roblox Studio simplified oversized meshes during import.
- **Roblox fix** now splits large static FBX meshes into parts of 20,000 triangles or fewer while preserving the original triangles, normals, UVs, and material assignments.
- The exporter reports oversized meshes it cannot split, such as skinned meshes and meshes with morph targets.

### v1.1.0

- Added **Roblox UV fix** to Chrome and Firefox. This optional export setting bakes glTF texture offsets, rotation, and scale into the model's UV coordinates, so Studio can use the corrected mapping directly.
- The fix supports models that share a single static UV mapping across the textures in each material. If a material uses different mappings, turn the option off to export that model with its original mapping.

## Project structure

```text
extensions/
  chrome/      Chrome Manifest V3 extension
  firefox/     Firefox Manifest V3 extension
scripts/
  setup-vendor.cmd
  setup-vendor.sh
```

The `vendor/` directory in each extension contains the preview and export libraries. The setup scripts place the locally downloaded Meshy decoder alongside them.

## Credits

Inspired by and adapted from [Meshy AI To STL by ChesterTheCatt](https://github.com/ChesterTheCatt/meshy-ai-to-stl).
