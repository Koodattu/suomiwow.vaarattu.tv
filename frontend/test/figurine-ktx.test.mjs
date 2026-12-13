import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import test from "node:test";

test("served models belong to active catalogs or world loader registries", async () => {
  const root = new URL("../public/figurines/", import.meta.url);
  const expected = new Set();
  for (const filename of (await fs.readdir(new URL("../src/data/figurines/", import.meta.url))).filter(name => /^community-\d+\.json$/.test(name))) {
    const catalog = JSON.parse(await fs.readFile(new URL(`../src/data/figurines/${filename}`, import.meta.url)));
    for (const figure of catalog.characters) expected.add(figure.model.split("?")[0].replace("/figurines/", ""));
  }
  for (const filename of ["figurine-forest.ts", "figurine-props.ts"]) {
    const source = await fs.readFile(new URL(`../src/lib/${filename}`, import.meta.url), "utf8");
    for (const match of source.matchAll(/"\/figurines\/(world\/models\/[^"\s]+\.glb)"/g)) expected.add(match[1]);
  }
  const gifts = await fs.readFile(new URL("../src/lib/figurine-gift.ts", import.meta.url), "utf8");
  for (const match of gifts.matchAll(/"\/figurines\/(gifts\/[^"?\s]+\.glb)/g)) expected.add(match[1]);
  const served = (await fs.readdir(root, { recursive: true })).filter(file => file.endsWith(".glb")).map(file => file.replaceAll("\\", "/"));
  assert.deepEqual(served.sort(), [...expected].sort(), "remove retired assets and register new models before serving them");
});

test("all public GLBs use embedded ETC1S with mipmaps and bounded texture payloads", async () => {
  const root = new URL("../public/", import.meta.url);
  const files = (await fs.readdir(root, { recursive: true })).filter(file => file.endsWith(".glb"));
  assert.ok(files.length >= 112);
  for (const file of files) {
    const bytes = await fs.readFile(new URL(file.replaceAll("\\", "/"), root)), length = bytes.readUInt32LE(12);
    const doc = JSON.parse(bytes.subarray(20, 20 + length)), bin = bytes.subarray(28 + length);
    if (doc.images?.length) assert.ok(doc.extensionsRequired.includes("KHR_texture_basisu"), file);
    for (const texture of doc.textures ?? []) {
      assert.ok(Number.isInteger(texture.extensions?.KHR_texture_basisu?.source), `${file}: BasisU texture source`);
      assert.equal(texture.source, undefined, `${file}: no uncompressed fallback`);
      assert.equal(texture.extensions?.EXT_texture_webp, undefined, `${file}: no WebP fallback`);
    }
    let residentBytes = 0;
    for (const image of doc.images ?? []) {
      assert.equal(image.mimeType, "image/ktx2", file); assert.equal(image.uri, undefined);
      const view = doc.bufferViews[image.bufferView], data = bin.subarray(view.byteOffset, view.byteOffset + view.byteLength);
      assert.deepEqual([...data.subarray(0, 12)], [171, 75, 84, 88, 32, 50, 48, 187, 13, 10, 26, 10]);
      assert.equal(data.readUInt32LE(44), 1, `${file}: ETC1S BasisLZ supercompression`);
      assert.equal(data[data.readUInt32LE(48) + 12], 163, `${file}: ETC1S color model`);
      const width = data.readUInt32LE(20), height = data.readUInt32LE(24), levels = data.readUInt32LE(40);
      assert.equal(width & (width - 1), 0, `${file}: compatible compressed mip width`);
      assert.equal(height & (height - 1), 0, `${file}: compatible compressed mip height`);
      assert.equal(levels, Math.floor(Math.log2(Math.max(width, height))) + 1, file);
      for (let level = 0; level < levels; level++) residentBytes += Math.ceil(Math.max(1, width >> level) / 4) * Math.ceil(Math.max(1, height >> level) / 4) * 16;
    }
    if (/^figurines[\\/](community-|prototype-series-)/.test(file)) assert.ok(residentBytes <= 32 * 1024 * 1024, `${file}: 8-bpp GPU texture budget`);
  }
});

test("baked box textures have GPU-compatible dimensions throughout their mip chains", async () => {
  const manifest = JSON.parse(await fs.readFile(new URL("../src/data/figurines/packaging.json", import.meta.url)));
  const files = new Map(Object.values(manifest.designs).flatMap(sizes => Object.entries(sizes).flatMap(([density,maps]) => Object.values(maps).map(file => [file,density]))));
  for (const [file,density] of files) {
    const bytes = await fs.readFile(new URL(`../public/figurines/packaging/${file}`, import.meta.url));
    const width = bytes.readUInt32LE(20), height = bytes.readUInt32LE(24), levels = bytes.readUInt32LE(40);
    const closeUp = density === "500";
    assert.equal(bytes.readUInt32LE(44), closeUp ? 2 : 1, `${file}: close-up Zstd / shelf BasisLZ`);
    const descriptor = bytes.readUInt32LE(48);
    assert.equal(bytes[descriptor + 12], closeUp ? 166 : 163, `${file}: close-up UASTC / shelf ETC1S`);
    assert.equal(levels, Math.floor(Math.log2(Math.max(width, height))) + 1, file);
    for (let level = 0; level < levels; level++) {
      for (const dimension of [Math.max(1, width >> level), Math.max(1, height >> level)]) {
        assert.ok(dimension === 1 || dimension === 2 || dimension % 4 === 0, `${file}: mip ${level} has invalid compressed dimension ${dimension}`);
      }
    }
  }
});

test("the self-hosted KTX2 transcoder matches the installed Three.js decoder", async () => {
  for (const name of ["basis_transcoder.js", "basis_transcoder.wasm"]) {
    const [served, dependency] = await Promise.all([
      fs.readFile(new URL(`../public/figurines/basis/r187/${name}`, import.meta.url)),
      fs.readFile(new URL(`../node_modules/three/examples/jsm/libs/basis/${name}`, import.meta.url)),
    ]);
    assert.deepEqual(served, dependency, `${name}: update the versioned public decoder when upgrading Three.js`);
  }
});

test("the town bell keeps the rig the game swings it by", async () => {
  const file = await fs.readFile(new URL("../public/figurines/world/models/town-bell.glb", import.meta.url));
  const { nodes, skins } = JSON.parse(file.subarray(20, 20 + file.readUInt32LE(12)).toString("utf8"));
  const names = nodes.map(({ name }) => name);
  assert.ok(skins?.length, "the bell is skinned");
  for (const bone of ["bone_5", "bone_5_p", "bone_6", "bone_6_p"]) assert.ok(names.includes(bone), bone);
});

test("the gift figure's size and cache version match its served model", async () => {
  const source = await fs.readFile(new URL("../src/lib/figurine-gift.ts", import.meta.url), "utf8");
  const [, file, version] = /"\/figurines\/(gifts\/[^"?]+\.glb)\?v=([0-9a-f]{12})"/.exec(source);
  const bytes = await fs.readFile(new URL(`../public/figurines/${file}`, import.meta.url));
  assert.equal(Number(/bytes: ([\d_]+)/.exec(source)[1].replaceAll("_", "")), bytes.length);
  assert.equal(createHash("sha256").update(bytes).digest("hex").slice(0, 12), version);
});
