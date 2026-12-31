[简体中文](README.md) | English

# Lantu · Adobe XD Plugin

Exports selected Adobe XD artboards as PNG + a text/shape layer tree and sends them to your self-hosted Lantu through `/api/plugin/designs`.

> Validation status: the conversion logic, `main.js`/`convert.js` syntax, and manifest have been verified with mock scene graphs; **it has not yet been run in real Adobe XD + UXP Developer Tool**. If you hit API differences on first install, please send the XD console error back.

## Installation

1. Install Adobe **UXP Developer Tool** (UDT) and open XD.
2. In your Lantu project, go to **project settings → Developer** and create an API token with **write** permission (`ytk_...`).
3. In UDT, choose `Add Plugin` and point to this directory's `manifest.json`.
4. Open the **Plugins → Lantu** panel in XD and fill in:
   - Server: `https://your-lantu-domain` (local debugging can use `http://127.0.0.1:8790`);
   - Write token;
   - Design name (optional; defaults to the XD document name);
   - Target design: defaults to a new design; the panel lists existing project designs and selecting one overwrites it;
   - Export scale 1x / 2x / 3x.
5. Select one or more artboards and click “Send selected artboards”; you can also click “Send all artboards”.

After sending, the plugin remembers the target design and defaults to overwriting the same one next time; the server archives the old version first, so overwrites remain recoverable.

Defaults: at most 20 artboards and 800 layers per send.

## Import fidelity

- Artboards export as PNG for the display plate; text, rectangles, ellipses, paths, groups, etc. generate annotatable layers;
- Text includes font, size, weight, line height, letter spacing, color, and alignment;
- Shapes include fill, stroke, corner radius, shadow, opacity, and rotation;
- Image fills stay in the PNG plate but are not separated into slice source files;
- Gradients are visible in the plate; layer fills may be empty (the plugin does not guess);
- Prototypes, interactions, repeat grids, and internal component instance editing are not imported.

This does not affect viewing, annotation, comments, versions, sharing, or delivery, but if image/gradient layers need separate slices, save the source image in XD or use the cleanup hints in delivery checks.

## Security

- The token is stored only in the XD plugin's local `localStorage`; it is not written into designs or sent to third parties;
- The API accepts only `Authorization: Bearer`, not browser cookies;
- Use HTTPS for remote deployments (macOS is stricter about `http://`).
