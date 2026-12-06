# Forever: ideas from armorywowforever.com

Status: **partly built** (December 2026): the palette (backlog 1) and a 3D viewer prototype (backlog 3,
see "3D character" in `docs/forever.md`). The rest is deferred. This is a planning note from a review of
[armorywowforever.com](https://armorywowforever.com/) on 6 December 2026, an unofficial WoW Forever armory.
It records how their instant 3D character works, what their look does well, and which features we could
borrow. Pick items from the backlog at the end when Forever work resumes.

## 1. How their 3D character works

### Library

They use **Wowhead's own model viewer** (`ZamModelViewer`), the one on wowhead.com item and NPC pages. They
did not build a renderer.

- One file, `viewer.min.js` (about 650 KB), sets a global `ZamModelViewer`.
- It has its own WebGL renderer, not three.js (no `THREE` in the bundle).
- It needs jQuery; they load jQuery 3.7.1 from cdnjs on demand.
- The viewer expects a few Wowhead page globals. They stub them before loading the script:

```js
const WH = (window.WH ??= {});
WH.debug ??= () => {};
WH.defaultAnimation ??= "Stand";
WH.WebP ??= { getImageExtension: () => ".webp" };
await loadScript(`/modelviewer/classicplus/deployment/viewer/${version}/viewer.min.js`); // version "35ee72d"
```

They pin a viewer build hash in their config (`modelViewerVersion`), so a Wowhead update cannot break them
unannounced. The Forever environment name on Wowhead's CDN is `classicplus`.

### Construction

```js
const viewer = new window.ZamModelViewer({
  type: 2,
  contentPath: `${location.origin}/modelviewer/v2/classicplus/`,
  container: window.jQuery(el),
  aspect: el.clientWidth / el.clientHeight,
  hd: false,                                         // lighter classic models
  models: { id: c.model.modelId, type: 16 },         // 16 = character; id = race/gender model (Tauren male = 11)
  items: c.model.items,                              // [[slot, displayId], ...]
  charCustomization: { options: c.model.customizations }, // [{ choiceId, optionId }, ...]
  background: "../../../static/<hash>/stage-forever.png",  // drawn inside the canvas
  bgScale,                                           // [512 / canvas.width, 512 / canvas.height]
});
```

Details from their code worth copying:

- **Background inside the canvas.** Without it, item glow effects render as dark squares. They stretch a
  512 px stage image with `bgScale`, updated by a `ResizeObserver` on the canvas.
- **Camera.** `viewer.renderer.zoom.target = -1` pulls the camera back so every race's feet land on the floor
  drawn in the background.
- **Fist weapons.** The viewer hides sheathed fist weapons. With no two-hander equipped (slot 17 empty) they
  call `viewer.renderer.actors[0].setSheath(-1, -1)` once `actor.isLoaded()` is true.
- **Scroll.** A capture-phase `wheel` listener with `stopPropagation()` keeps the mouse wheel scrolling the
  page instead of zooming the model.

### Where the models, textures and animations come from

Everything comes from **Wowhead's CDN**, `https://wow.zamimg.com/modelviewer/classicplus/…`. Wowhead has
already converted the game files into web formats:

| Path under `contentPath` | Content |
| --- | --- |
| `meta/character/<modelId>.json` | Race/gender model description |
| `meta/charactercustomization/<modelId>.json` | Customization options and choices |
| `meta/armor/<slot>/<displayId>.json` | An armor piece's display |
| `meta/item/<displayId>.json` | A weapon or held item's display |
| `meta/itemvisual/<id>.json` | Enchant glows and other item visuals |
| `m2/<fileId>.m2` | Meshes (animations are inside these and the `.bone` files) |
| `skin/<fileId>.skin`, `bone/<fileId>.bone` | Mesh skins and skeletons |
| `textures/<fileId>.webp` | Textures |

Wowhead sends **no CORS headers**, so another site cannot load these files directly. They proxy everything
through `armorywowforever.com/modelviewer/*` behind Cloudflare. All files come back with
`Cache-Control: public, max-age=2592000, immutable` and `cf-cache-status: HIT`. The `v2` path segment is
their own cache-busting prefix, because Cloudflare had kept some models uncompressed.

Not small: the Tauren male base model `.m2` is about 13 MB compressed, and their code comment calls the
skeleton about 17 MB.

### Where the per-character data comes from

The character page embeds the whole character as JSON (`<script type="application/json">`), so the model
needs no API round trip. The `model` field:

```json
{
  "modelId": 11, "race": 6, "gender": 0,
  "customizations": [{ "choiceId": 1063, "optionId": 68 }, "…10 pairs"],
  "items": [[1, 16137], [3, 34590], [5, 16868], [6, 14853], [7, 1512], [8, 9089],
            [9, 684481], [10, 26436], [16, 23553], [17, 31613], [19, 736793]]
}
```

- **Customizations** use Blizzard's character appearance endpoint format (`choiceId` / `optionId`), so they
  most likely read it from there. Not confirmed for the Forever namespace.
- **Items** are `[slot, displayId]`, and the display id is **not** the item id. Example: Felhide Cap is
  item 18325, display 16137. Wowhead's item XML (`https://www.wowhead.com/classic/item=18325&xml`) carries
  `<icon displayId="16137">`. Their footer credits "game tables via wago.tools", so they probably map item
  to display id from the game tables (item modified appearance → item appearance → display info).

### Why it feels instant

1. **Edge and browser caching.** Model files are cached at the nearest Cloudflare server and immutably in the
   browser for 30 days. Most visitors never wait on Wowhead.
2. **Inline data.** The equipment and model description are in the HTML.
3. **Placeholder first.** The Blizzard avatar image shows at once; the canvas replaces it when ready.
4. **`hd: false`.**
5. **Viewer kept across tabs.** Switching Character/Talents re-inserts the same canvas. Reloading it made
   phones run out of memory. They only destroy the viewer (and call `WEBGL_lose_context`) when the model
   changes.
6. **Throttled drawing.** They wrap `renderer.draw`: nothing draws while the canvas is off-screen
   (`IntersectionObserver`) or detached, and touch devices (`pointer: coarse`) draw about 30 fps while idle,
   full speed while being rotated.
7. **Fallbacks.** No WebGL, or a `webglcontextlost` event, swaps in the Blizzard render image.

### What it would take for us

- **Proxy.** `/modelviewer/*` → `https://wow.zamimg.com/modelviewer/*`, with long immutable cache headers.
  The speed comes from caching near visitors, so a CDN in front matters more than the proxy itself.
- **Backend.** Store a `model` object per character: race, gender, model id, customizations from the
  appearance endpoint, and `[slot, displayId]` from an item → display id lookup (wago.tools tables or
  Wowhead item XML, cached per item in `ForeverItem`).
- **Frontend.** A client-only component on the character profile that loads jQuery and the viewer on
  demand, with our current `main-raw` render as placeholder and fallback.
- **Reference.** An open-source wrapper, `wow-model-viewer` by Miorey on GitHub, packages the same approach.
  Not reviewed yet.

**Risk.** Wowhead's viewer and converted files are not published for third-party use. armorywowforever.com
uses them anyway and credits Wowhead. Wowhead could block or break this at any time, and it puts jQuery on
the page. Decide whether that is acceptable before building.

## 2. Look and feel

Our Forever pages are dark olive and brown with gold (`--forever-gold: #d7b875` in
`frontend/src/components/forever/forever.module.css`). That reads as generic classic WoW. Their palette is
built from the WoW Forever logo, a blue gem in a gold frame:

| Role | Their tokens |
| --- | --- |
| Base, darkest to lightest | `--ink #04121c`, `--ocean-1 #062a40`, `--ocean-2 #063149`, `--ocean-3 #0a5a80` |
| Accent | `--ocean-4 #017caa`, `--glow #5fd0e0` |
| Warm contrast | `--sand #c6af8d`, `--ivory #efe3c8`, `--parch-1 #f3eee2`, `--leather #6a5634` |
| Primary buttons | `--jade #2e8474` |
| Text | `--text #e8edf0`, `--muted #a8bccb` |

What makes it feel like a game rather than a dashboard:

- **Full-width bands.** Ocean header with avatar, name, level, race, class, guild and region on the left and
  big gearscore and item level on the right; the paperdoll; a parchment-and-leather "Detailed statistics"
  sheet; a dark footer.
- **Ornaments.** A diamond emblem centred in the nav bar, divider swirls under headings, corner pieces, and a
  faint SVG `feTurbulence` grain over flat colour.
- **The character is the hero** of the profile page.

**Direction for us:** move the Forever base from brown to deep navy, use light blue for links and
interactive states, and keep gold for prestige (headings, ranks, top 3). Take the colours from the official
WoW Forever logo rather than copying their hex values. Work happens in `forever.module.css` and the other
Forever module files.

## 3. Features they have

| Feature | Notes for us |
| --- | --- |
| 3D model on the profile | Section 1 |
| Gearscore, and class rank per region and mode (e.g. "#101 druid, EU PvP") | Fits our records and boards |
| Talents tab, and a talent calculator with shareable builds | Talent layouts loaded per class |
| Detailed stats sheet with "Updated … (cached)" and a Refresh button | Their profile data includes full stats |
| Guild "Contact in game": GM and officers with Copy /w buttons | Small and handy |
| Guild recruitment posts (raid days, classes wanted) | Needs officer accounts |
| Battle.net sign-in: all your characters, one-click guild applications | Large; an authentication change |
| Recently viewed characters and a gearscore leaderboard on the home page | Easy |
| Population page filtered by region, mode, and level 60 only | Our Analytics covers most of this |
| 8 interface languages, JSON-LD breadcrumbs, descriptive page titles | SEO |

Scale: they track about 10.3 million characters (we track about 23.7 thousand), so they crawl everything
rather than a tracked list.

**Where we are ahead:** raid race and boss kills, the latest-to-60 feed, record categories (mounts,
reputations, battlegrounds and more), Twitch links, Namegame, and the Finnish community focus. They have
nothing for raids.

## 4. Backlog

All deferred. Rough size in brackets.

1. ~~Navy and light-blue Forever palette, gold kept for prestige~~ Done: navy base with a blue glow, gold for
   the frame (borders, buttons, active nav, headings, cream text), light blue for links and charts.
2. Profile header band: avatar, identity, big gearscore and item level [small].
3. 3D character viewer behind a proxy, with render placeholder and fallback. Prototype built; still missing
   customizations, transmogs and hidden slots [large; needs the risk decision before release].
4. Guild "Contact in game" with Copy /w for GM and officers [small].
5. Class rank per region and mode on the profile [medium].
6. Recently viewed characters on the Forever home [small].
7. Detailed stats sheet on the profile [medium; depends on what our profile fetch stores].
8. Talents tab and talent calculator [large].
9. Recruitment posts and Battle.net sign-in [large; authentication change, ask first].
