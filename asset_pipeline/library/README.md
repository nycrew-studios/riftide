# Riftide environment library

The Torch-Ink kit contains standalone GLB files. Each file has one mesh and one material.
The material uses an embedded base color map and vertex colors. Keep TEXCOORD_0 and COLOR_0 when you import or merge a mesh.
Use metre units and Y up. The pivot is the centre of the base.

## Placement

- Tile footprints measure 2 × 2 m. Place adjacent centres 2 m apart. Place the base 0.16 m below the walk plane.
- Wall sections measure 2 × 3.2 × 0.8 m in X, Y and Z. Join them along local X.
- The arch has a 2 m central opening. Check clearance before you use it in a map.
- Use the dimensions in manifest.json for props and structural pieces. The field bounds_gltf_xyz_m uses X, Y and Z order.

These assets contain no collision or gameplay rules. Use Map Studio for placement in a live map.
Use the original glTF material with GLTFLoader for a standalone preview.
Keep the material family and the texture when you instance these meshes.

## Painted surfaces

Obsidian course uses the original Riftide painting in `web/public/textures/hades_stone_albedo.png`.
The 26 stone faces follow the painted joints. Keep adjacent tiles in the same orientation.
The other models have individual UV islands on their broad faces.
The generator adds diagonal brush marks, ink contours, hatching and material wear to these faces.
All files include their textures. They require no external texture files or special viewer shaders.

## Rebuild from the repository root

1. Run `node asset_pipeline/library/build.mjs`.
2. Run `python3 -m asset_pipeline verify-measurements --manifest asset_pipeline/library/manifest.json`.
3. Run `node asset_pipeline/library/preview.mjs` to render the models and test the viewer in headless Chrome.
4. Open `build/art/library.html`. Select a model to rotate it or download a GLB.

The web project supplies the Node dependencies. The ZIP contains the models, this guide and the measurement manifest.
Use `node asset_pipeline/library/viewer.mjs` to build the viewer without the thumbnail cache. This version requires WebGL.

## Live dungeon

The ZIP includes the wall color and height maps in `textures/`.
Run `node asset_pipeline/library/wallMaterial.mjs` to rebuild only these two maps.
The wall uses staggered courses of 22 blocks. The floor keeps the original interlocking pattern.
The renderer uses both materials on the existing dungeon meshes.

## Camp and loot

1. Run `node asset_pipeline/library/campTerrain.mjs` to rebuild the camp terrain atlas.
2. Run `node asset_pipeline/library/lootPaint.mjs` to rebuild the paint mask for the loot models.
3. Run `node asset_pipeline/library/lootPreview.mjs` to build the offline viewer.
4. Open `build/art/field-gear.html`. Select a finish and adjust the lid angle.
5. Select the GLB download button to save the model with its current pose.

The viewer imports the game geometry. The chest lid pivots around its rear hinge. The satchel has no moving parts.

## Drowned Parish

1. Run `node asset_pipeline/library/shorePreview.mjs` from the repository root.
2. Open `build/art/shore-library.html`.
3. Select a model. Use Water to inspect its base.
4. Select Download GLB. Place the exported origin at the waterline.

The six examples use the same geometry builders as the live Parish.
The islands use sample sizes and planting seeds. The tower and the boat include their submerged geometry.
The preview uses a flat water disc. The GLB excludes this disc.
The game draws the lake and the foam separately. It also moves the foliage.
Use vertex colors and Y up. Set the GLB origin at Y = −2 m in the Parish.
Use Map Studio for changes to the map.
