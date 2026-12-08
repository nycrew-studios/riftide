"""Shared Blender 5.3.0 procedural material families & neutral PBR Cycles baker."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import bpy
import numpy as np


def hex_to_linear_rgb(hex_str: str) -> tuple[float, float, float]:
    h = hex_str.lstrip("#")
    r, g, b = (int(h[i : i + 2], 16) / 255.0 for i in (0, 2, 4))

    def srgb_to_lin(c: float) -> float:
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4

    return (srgb_to_lin(r), srgb_to_lin(g), srgb_to_lin(b))


def load_style_configs(repo_root: Path) -> tuple[dict[str, Any], dict[str, Any]]:
    cfg_path = repo_root / "asset_pipeline/config.json"
    palette_rel = "asset_pipeline/style/palette_hades_v3.json"
    families_rel = "asset_pipeline/style/material_families_v3.json"
    if cfg_path.is_file():
        cfg = json.loads(cfg_path.read_text(encoding="utf-8"))
        palette_rel = cfg.get("default_palette", palette_rel)
        families_rel = cfg.get("material_families", families_rel)
    palette_path = repo_root / palette_rel
    families_path = repo_root / families_rel
    return (
        json.loads(palette_path.read_text(encoding="utf-8")),
        json.loads(families_path.read_text(encoding="utf-8")),
    )


def ensure_gltf_material_output_group() -> bpy.types.NodeTree:
    """Create the standard Blender glTF Material Output node group for ORM AO export."""
    name = "glTF Material Output"
    if name in bpy.data.node_groups:
        return bpy.data.node_groups[name]
    group = bpy.data.node_groups.new(name, "ShaderNodeTree")
    group.interface.new_socket(name="Occlusion", in_out="INPUT", socket_type="NodeSocketFloat")
    return group


def build_procedural_material(
    family_name: str,
    palette: dict[str, Any],
    families: dict[str, Any],
    seed: int = 42,
) -> bpy.types.Material:
    """Create a shared procedural Blender material preserving node graphs for .blend authoring."""
    mat_name = f"mat_{family_name}"
    if mat_name in bpy.data.materials:
        bpy.data.materials.remove(bpy.data.materials[mat_name], do_unlink=True)

    mat = bpy.data.materials.new(name=mat_name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()

    colors = palette["colors"]
    fam = families["families"][family_name]

    # Store glTF extras so Three.js maps directly to the shared material family without guessing
    mat["material_family"] = family_name
    mat["style_version"] = "2.0"
    mat["biome_palette"] = palette["id"]
    mat["orm_channels"] = "R=AO,G=Roughness,B=Metallic"

    out = nt.nodes.new("ShaderNodeOutputMaterial")
    out.location = (700, 0)

    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.location = (380, 0)
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    tex_coord = nt.nodes.new("ShaderNodeTexCoord")
    tex_coord.location = (-900, 100)

    geom = nt.nodes.new("ShaderNodeNewGeometry")
    geom.location = (-900, -240)

    base_rgb = hex_to_linear_rgb(colors[fam["paletteRole"]])
    recess_rgb = hex_to_linear_rgb(colors[fam["recessRole"]])
    hi_rgb = hex_to_linear_rgb(colors[fam["highlightRole"]])
    moss_rgb = hex_to_linear_rgb(colors[fam["mossRole"]]) if fam.get("mossRole") else base_rgb

    # Low-frequency noise for calm painterly tonal patches (NO micro-speckle!)
    noise_broad = nt.nodes.new("ShaderNodeTexNoise")
    noise_broad.location = (-640, 220)
    noise_broad.inputs["Scale"].default_value = 1.6 if "stone" in family_name else 2.8
    noise_broad.inputs["Detail"].default_value = 2.0
    noise_broad.inputs["Roughness"].default_value = 0.45
    noise_broad.inputs["Distortion"].default_value = 0.15
    nt.links.new(tex_coord.outputs["Object"], noise_broad.inputs["Vector"])

    # Gentle warm/cool patch blend (neutral, zero directional shadow baking)
    mix_patch = nt.nodes.new("ShaderNodeMix")
    mix_patch.data_type = "RGBA"
    mix_patch.location = (-360, 240)
    mix_patch.inputs["A"].default_value = (*base_rgb, 1.0)
    mix_patch.inputs["B"].default_value = (
        base_rgb[0] * 0.86 + recess_rgb[0] * 0.14,
        base_rgb[1] * 0.86 + recess_rgb[1] * 0.14,
        base_rgb[2] * 0.86 + recess_rgb[2] * 0.14,
        1.0,
    )
    nt.links.new(noise_broad.outputs["Fac"], mix_patch.inputs["Factor"])

    color_out = mix_patch.outputs["Result"]

    # Wood planks: broad directional grain lines (sparse graphic lines, Death's Door style)
    if family_name == "wood_planks":
        mapping = nt.nodes.new("ShaderNodeMapping")
        mapping.location = (-720, -40)
        mapping.inputs["Scale"].default_value = (1.0, 6.5, 1.0)
        nt.links.new(tex_coord.outputs["Object"], mapping.inputs["Vector"])

        wave = nt.nodes.new("ShaderNodeTexNoise")
        wave.location = (-520, -40)
        wave.inputs["Scale"].default_value = 3.2
        wave.inputs["Detail"].default_value = 2.5
        wave.inputs["Roughness"].default_value = 0.4
        nt.links.new(mapping.outputs["Vector"], wave.inputs["Vector"])

        ramp = nt.nodes.new("ShaderNodeValToRGB")
        ramp.location = (-320, -40)
        ramp.color_ramp.elements[0].position = 0.38
        ramp.color_ramp.elements[0].color = (0.0, 0.0, 0.0, 1.0)
        ramp.color_ramp.elements[1].position = 0.68
        ramp.color_ramp.elements[1].color = (0.28, 0.28, 0.28, 1.0)
        nt.links.new(wave.outputs["Fac"], ramp.inputs["Fac"])

        mix_wood = nt.nodes.new("ShaderNodeMix")
        mix_wood.data_type = "RGBA"
        mix_wood.location = (-100, 180)
        mix_wood.inputs["B"].default_value = (
            base_rgb[0] * 0.62,
            base_rgb[1] * 0.58,
            base_rgb[2] * 0.54,
            1.0,
        )
        nt.links.new(ramp.outputs["Color"], mix_wood.inputs["Factor"])
        nt.links.new(color_out, mix_wood.inputs["A"])
        color_out = mix_wood.outputs["Result"]

    # Upward-facing moss cap on stone_moss / subtle on stone_ruin + organic lichen flecks on stone_stack
    if family_name == "stone_stack":
        # 1. Subtle horizontal chartreuse-olive lichen streaks & clustered flecks matching stacked-rock reference
        lichen_map = nt.nodes.new("ShaderNodeMapping")
        lichen_map.location = (-780, -320)
        lichen_map.inputs["Scale"].default_value = (1.6, 1.6, 5.2)  # Slight horizontal streak elongation
        nt.links.new(tex_coord.outputs["Object"], lichen_map.inputs["Vector"])

        lichen_n1 = nt.nodes.new("ShaderNodeTexNoise")
        lichen_n1.location = (-580, -300)
        lichen_n1.inputs["Scale"].default_value = 3.8
        lichen_n1.inputs["Detail"].default_value = 4.0
        lichen_n1.inputs["Roughness"].default_value = 0.62
        nt.links.new(lichen_map.outputs["Vector"], lichen_n1.inputs["Vector"])

        lichen_n2 = nt.nodes.new("ShaderNodeTexNoise")
        lichen_n2.location = (-580, -500)
        lichen_n2.inputs["Scale"].default_value = 11.5
        lichen_n2.inputs["Detail"].default_value = 3.0
        lichen_n2.inputs["Roughness"].default_value = 0.55
        nt.links.new(tex_coord.outputs["Object"], lichen_n2.inputs["Vector"])

        lichen_mul = nt.nodes.new("ShaderNodeMath")
        lichen_mul.operation = "MULTIPLY"
        lichen_mul.location = (-360, -380)
        nt.links.new(lichen_n1.outputs["Fac"], lichen_mul.inputs[0])
        nt.links.new(lichen_n2.outputs["Fac"], lichen_mul.inputs[1])

        lichen_ramp = nt.nodes.new("ShaderNodeValToRGB")
        lichen_ramp.location = (-160, -380)
        lichen_ramp.color_ramp.elements[0].position = 0.36
        lichen_ramp.color_ramp.elements[0].color = (0.0, 0.0, 0.0, 1.0)
        lichen_ramp.color_ramp.elements[1].position = 0.48
        lichen_ramp.color_ramp.elements[1].color = (0.72, 0.72, 0.72, 1.0)
        nt.links.new(lichen_mul.outputs["Value"], lichen_ramp.inputs["Fac"])

        mix_lichen = nt.nodes.new("ShaderNodeMix")
        mix_lichen.data_type = "RGBA"
        mix_lichen.location = (60, 220)
        mix_lichen.inputs["B"].default_value = (*moss_rgb, 1.0)
        nt.links.new(lichen_ramp.outputs["Color"], mix_lichen.inputs["Factor"])
        nt.links.new(color_out, mix_lichen.inputs["A"])
        color_out = mix_lichen.outputs["Result"]

        # 2. Slight dark crevice darkening in concave junctions (Pointiness < 0.49)
        cav_ramp = nt.nodes.new("ShaderNodeValToRGB")
        cav_ramp.location = (-160, -560)
        cav_ramp.color_ramp.elements[0].position = 0.43
        cav_ramp.color_ramp.elements[0].color = (0.58, 0.58, 0.58, 1.0)
        cav_ramp.color_ramp.elements[1].position = 0.495
        cav_ramp.color_ramp.elements[1].color = (0.0, 0.0, 0.0, 1.0)
        nt.links.new(geom.outputs["Pointiness"], cav_ramp.inputs["Fac"])

        mix_cav = nt.nodes.new("ShaderNodeMix")
        mix_cav.data_type = "RGBA"
        mix_cav.location = (130, 220)
        mix_cav.inputs["B"].default_value = (*recess_rgb, 1.0)
        nt.links.new(cav_ramp.outputs["Color"], mix_cav.inputs["Factor"])
        nt.links.new(color_out, mix_cav.inputs["A"])
        color_out = mix_cav.outputs["Result"]
    elif fam.get("mossStrength", 0.0) > 0.01:
        sep_n = nt.nodes.new("ShaderNodeSeparateXYZ")
        sep_n.location = (-640, -240)
        nt.links.new(geom.outputs["Normal"], sep_n.inputs["Vector"])

        moss_noise = nt.nodes.new("ShaderNodeTexNoise")
        moss_noise.location = (-640, -420)
        moss_noise.inputs["Scale"].default_value = 2.2
        moss_noise.inputs["Detail"].default_value = 2.5
        nt.links.new(tex_coord.outputs["Object"], moss_noise.inputs["Vector"])

        math_sub = nt.nodes.new("ShaderNodeMath")
        math_sub.operation = "SUBTRACT"
        math_sub.location = (-420, -280)
        nt.links.new(sep_n.outputs["Z"], math_sub.inputs[0])

        math_mul_n = nt.nodes.new("ShaderNodeMath")
        math_mul_n.operation = "MULTIPLY"
        math_mul_n.location = (-460, -440)
        math_mul_n.inputs[1].default_value = 0.30
        nt.links.new(moss_noise.outputs["Fac"], math_mul_n.inputs[0])
        nt.links.new(math_mul_n.outputs["Value"], math_sub.inputs[1])

        moss_ramp = nt.nodes.new("ShaderNodeValToRGB")
        moss_ramp.location = (-220, -280)
        bias = fam.get("mossUpBias", 0.65)
        moss_ramp.color_ramp.elements[0].position = max(0.05, bias - 0.14)
        moss_ramp.color_ramp.elements[0].color = (0.0, 0.0, 0.0, 1.0)
        moss_ramp.color_ramp.elements[1].position = min(0.95, bias + 0.10)
        moss_ramp.color_ramp.elements[1].color = (fam["mossStrength"], fam["mossStrength"], fam["mossStrength"], 1.0)
        nt.links.new(math_sub.outputs["Value"], moss_ramp.inputs["Fac"])

        mix_moss = nt.nodes.new("ShaderNodeMix")
        mix_moss.data_type = "RGBA"
        mix_moss.location = (60, 220)
        mix_moss.inputs["B"].default_value = (*moss_rgb, 1.0)
        nt.links.new(moss_ramp.outputs["Color"], mix_moss.inputs["Factor"])
        nt.links.new(color_out, mix_moss.inputs["A"])
        color_out = mix_moss.outputs["Result"]

    # Subtle edge/bevel highlight catch via Pointiness (gentle, NOT white outlines!)
    if fam.get("edgeCatchStrength", 0.0) > 0.01:
        edge_ramp = nt.nodes.new("ShaderNodeValToRGB")
        edge_ramp.location = (-220, -60)
        edge_ramp.color_ramp.elements[0].position = 0.515
        edge_ramp.color_ramp.elements[0].color = (0.0, 0.0, 0.0, 1.0)
        edge_ramp.color_ramp.elements[1].position = 0.62
        edge_val = min(0.32, fam["edgeCatchStrength"])
        edge_ramp.color_ramp.elements[1].color = (edge_val, edge_val, edge_val, 1.0)
        nt.links.new(geom.outputs["Pointiness"], edge_ramp.inputs["Fac"])

        mix_edge = nt.nodes.new("ShaderNodeMix")
        mix_edge.data_type = "RGBA"
        mix_edge.location = (200, 180)
        mix_edge.inputs["B"].default_value = (*hi_rgb, 1.0)
        nt.links.new(edge_ramp.outputs["Color"], mix_edge.inputs["Factor"])
        nt.links.new(color_out, mix_edge.inputs["A"])
        color_out = mix_edge.outputs["Result"]

    # Hades / Chiaroscuro v3 hand-inked cavity lines + top-down painterly value gradient
    ink_strength = float(fam.get("inkCavityStrength", 0.0))
    if ink_strength > 0.01:
        ink_ramp = nt.nodes.new("ShaderNodeValToRGB")
        ink_ramp.location = (-220, -420)
        ink_ramp.color_ramp.elements[0].position = 0.445
        ink_ramp.color_ramp.elements[0].color = (min(0.92, ink_strength), min(0.92, ink_strength), min(0.92, ink_strength), 1.0)
        ink_ramp.color_ramp.elements[1].position = 0.492
        ink_ramp.color_ramp.elements[1].color = (0.0, 0.0, 0.0, 1.0)
        nt.links.new(geom.outputs["Pointiness"], ink_ramp.inputs["Fac"])

        ink_rgb = hex_to_linear_rgb(colors.get("stone_crevice", "#0c0e1c"))
        mix_ink = nt.nodes.new("ShaderNodeMix")
        mix_ink.data_type = "RGBA"
        mix_ink.location = (250, 220)
        mix_ink.inputs["B"].default_value = (*ink_rgb, 1.0)
        nt.links.new(ink_ramp.outputs["Color"], mix_ink.inputs["Factor"])
        nt.links.new(color_out, mix_ink.inputs["A"])
        color_out = mix_ink.outputs["Result"]

    grad_strength = float(fam.get("topDownGradient", 0.0))
    if grad_strength > 0.01:
        sep_pos = nt.nodes.new("ShaderNodeSeparateXYZ")
        sep_pos.location = (-440, 420)
        nt.links.new(tex_coord.outputs["Generated"], sep_pos.inputs["Vector"])

        grad_map = nt.nodes.new("ShaderNodeMapRange")
        grad_map.location = (-220, 420)
        grad_map.inputs["From Min"].default_value = 0.0
        grad_map.inputs["From Max"].default_value = 1.0
        grad_map.inputs["To Min"].default_value = max(0.45, 1.0 - grad_strength)
        grad_map.inputs["To Max"].default_value = 1.0 + grad_strength * 0.35
        nt.links.new(sep_pos.outputs["Z"], grad_map.inputs["Value"])

        mix_grad = nt.nodes.new("ShaderNodeMix")
        mix_grad.data_type = "RGBA"
        mix_grad.blend_type = "MULTIPLY"
        mix_grad.location = (300, 220)
        mix_grad.inputs["Factor"].default_value = 1.0
        nt.links.new(color_out, mix_grad.inputs["A"])
        nt.links.new(grad_map.outputs["Result"], mix_grad.inputs["B"])
        color_out = mix_grad.outputs["Result"]

    nt.links.new(color_out, bsdf.inputs["Base Color"])

    # Controlled roughness variation (calm matte finish)
    rough_map = nt.nodes.new("ShaderNodeMapRange")
    rough_map.location = (60, -80)
    base_r = fam["baseRoughness"]
    rough_map.inputs["From Min"].default_value = 0.0
    rough_map.inputs["From Max"].default_value = 1.0
    rough_map.inputs["To Min"].default_value = max(0.12, base_r - 0.07)
    rough_map.inputs["To Max"].default_value = min(0.98, base_r + 0.06)
    nt.links.new(noise_broad.outputs["Fac"], rough_map.inputs["Value"])
    nt.links.new(rough_map.outputs["Result"], bsdf.inputs["Roughness"])

    bsdf.inputs["Metallic"].default_value = fam["baseMetalness"]

    # Very subtle low-frequency bump for stone/wood/cloth/chitin (restrained normal detail)
    if family_name in ("stone_stack", "stone_crevice", "stone_moss", "stone_ruin", "wood_planks", "cloth_canvas", "cloth_cloak", "enemy_chitin"):
        bump = nt.nodes.new("ShaderNodeBump")
        bump.location = (140, -280)
        bump.inputs["Strength"].default_value = 0.08 if "stone" in family_name or "chitin" in family_name else 0.05
        bump.inputs["Distance"].default_value = 0.015
        nt.links.new(noise_broad.outputs["Fac"], bump.inputs["Height"])
        nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])

    # Emissive setup for crystals & amber lanterns
    if fam.get("emissiveIntensity", 0.0) > 0.01:
        em_role = fam.get("emissiveRole", fam["paletteRole"])
        em_rgb = hex_to_linear_rgb(colors[em_role])
        bsdf.inputs["Emission Color"].default_value = (*em_rgb, 1.0)
        bsdf.inputs["Emission Strength"].default_value = fam["emissiveIntensity"]

    return mat


def _create_bake_image(name: str, res: int, colorspace: str = "sRGB") -> bpy.types.Image:
    if name in bpy.data.images:
        bpy.data.images.remove(bpy.data.images[name], do_unlink=True)
    img = bpy.data.images.new(name=name, width=res, height=res, alpha=False)
    img.colorspace_settings.name = colorspace
    return img


def bake_asset_materials(
    mesh_objects: list[bpy.types.Object],
    asset_id: str,
    textures_dir: Path,
    families: dict[str, Any],
    res: int = 512,
) -> dict[str, dict[str, str]]:
    """Bake portable neutral PBR maps per unique material slot via Cycles CPU.

    Produces:
      - basecolor (sRGB, strictly diffuse color only — zero baked shadows/lights)
      - orm (Linear, R=AO, G=Roughness, B=Metallic)
      - normal (Linear, OpenGL tangent-space)
      - emissive (sRGB, only for emissive families)
    Rewires materials to use these portable textures + glTF Material Output (Occlusion).
    """
    textures_dir.mkdir(parents=True, exist_ok=True)
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 16
    scene.cycles.use_denoising = False
    scene.render.bake.margin = max(6, res // 64)
    scene.render.bake.use_clear = True

    # Collect unique materials across mesh objects
    mat_to_objs: dict[bpy.types.Material, list[bpy.types.Object]] = {}
    for obj in mesh_objects:
        for slot in obj.material_slots:
            if slot.material:
                mat_to_objs.setdefault(slot.material, []).append(obj)

    baked_manifest: dict[str, dict[str, str]] = {}

    for mat, objs in mat_to_objs.items():
        family_name = str(mat.get("material_family", "stone_moss"))
        fam = families["families"].get(family_name, families["families"]["stone_moss"])
        nt = mat.node_tree

        bpy.ops.object.select_all(action="DESELECT")
        for o in objs:
            o.select_set(True)
        bpy.context.view_layer.objects.active = objs[0]

        def bake_pass(img_name: str, bake_type: str, colorspace: str, pass_filter=None) -> np.ndarray:
            img = _create_bake_image(img_name, res, colorspace)
            tex_node = nt.nodes.new("ShaderNodeTexImage")
            tex_node.image = img
            nt.nodes.active = tex_node
            for n in nt.nodes:
                n.select = False
            tex_node.select = True

            if bake_type == "DIFFUSE":
                scene.render.bake.use_pass_direct = False
                scene.render.bake.use_pass_indirect = False
                scene.render.bake.use_pass_color = True
                bpy.ops.object.bake(type="DIFFUSE", pass_filter={"COLOR"})
            elif bake_type == "AO":
                bpy.ops.object.bake(type="AO")
            elif bake_type == "ROUGHNESS":
                bpy.ops.object.bake(type="ROUGHNESS")
            elif bake_type == "NORMAL":
                scene.render.bake.normal_space = "TANGENT"
                scene.render.bake.normal_r = "POS_X"
                scene.render.bake.normal_g = "POS_Y"
                scene.render.bake.normal_b = "POS_Z"
                bpy.ops.object.bake(type="NORMAL")
            elif bake_type == "EMIT":
                bpy.ops.object.bake(type="EMIT")

            px = np.array(img.pixels[:], dtype=np.float32).reshape((res, res, 4))
            nt.nodes.remove(tex_node)
            return px, img

        # 1. BaseColor (sRGB, neutral diffuse albedo only)
        _, img_base = bake_pass(f"{asset_id}_{family_name}_basecolor", "DIFFUSE", "sRGB")
        base_path = textures_dir / f"{asset_id}_{family_name}_basecolor.png"
        img_base.filepath_raw = str(base_path)
        img_base.file_format = "PNG"
        img_base.save()

        # 2. AO (Linear) + Roughness (Linear) -> pack ORM (R=AO, G=Roughness, B=Metallic)
        px_ao, img_ao = bake_pass(f"{asset_id}_{family_name}_ao_tmp", "AO", "Non-Color")
        px_rough, img_rough = bake_pass(f"{asset_id}_{family_name}_rough_tmp", "ROUGHNESS", "Non-Color")

        orm_px = np.ones((res, res, 4), dtype=np.float32)
        orm_px[:, :, 0] = np.clip(px_ao[:, :, 0], 0.15, 1.0)
        orm_px[:, :, 1] = np.clip(px_rough[:, :, 0], 0.08, 0.98)
        orm_px[:, :, 2] = float(fam["baseMetalness"])
        orm_px[:, :, 3] = 1.0

        img_orm = _create_bake_image(f"{asset_id}_{family_name}_orm", res, "Non-Color")
        img_orm.pixels.foreach_set(orm_px.ravel())
        orm_path = textures_dir / f"{asset_id}_{family_name}_orm.png"
        img_orm.filepath_raw = str(orm_path)
        img_orm.file_format = "PNG"
        img_orm.save()

        bpy.data.images.remove(img_ao, do_unlink=True)
        bpy.data.images.remove(img_rough, do_unlink=True)

        # 3. Tangent-space Normal (OpenGL +Y)
        _, img_norm = bake_pass(f"{asset_id}_{family_name}_normal", "NORMAL", "Non-Color")
        norm_path = textures_dir / f"{asset_id}_{family_name}_normal.png"
        img_norm.filepath_raw = str(norm_path)
        img_norm.file_format = "PNG"
        img_norm.save()

        # 4. Optional Emissive
        em_path = None
        img_em = None
        if fam.get("emissiveIntensity", 0.0) > 0.01:
            _, img_em = bake_pass(f"{asset_id}_{family_name}_emissive", "EMIT", "sRGB")
            em_path = textures_dir / f"{asset_id}_{family_name}_emissive.png"
            img_em.filepath_raw = str(em_path)
            img_em.file_format = "PNG"
            img_em.save()

        # Rewire material to portable baked glTF PBR graph (preserving custom extras)
        nt.nodes.clear()
        out = nt.nodes.new("ShaderNodeOutputMaterial")
        out.location = (520, 0)
        bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
        bsdf.location = (220, 0)
        nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

        # Base color image
        n_base = nt.nodes.new("ShaderNodeTexImage")
        n_base.location = (-360, 260)
        img_base_loaded = bpy.data.images.load(str(base_path), check_existing=True)
        img_base_loaded.colorspace_settings.name = "sRGB"
        n_base.image = img_base_loaded
        nt.links.new(n_base.outputs["Color"], bsdf.inputs["Base Color"])

        # Packed ORM image -> Roughness (G), Metallic (B), glTF Material Output Occlusion (R)
        n_orm = nt.nodes.new("ShaderNodeTexImage")
        n_orm.location = (-360, -20)
        img_orm_loaded = bpy.data.images.load(str(orm_path), check_existing=True)
        img_orm_loaded.colorspace_settings.name = "Non-Color"
        n_orm.image = img_orm_loaded

        sep_orm = nt.nodes.new("ShaderNodeSeparateColor")
        sep_orm.location = (-60, -20)
        nt.links.new(n_orm.outputs["Color"], sep_orm.inputs["Color"])
        nt.links.new(sep_orm.outputs["Green"], bsdf.inputs["Roughness"])
        nt.links.new(sep_orm.outputs["Blue"], bsdf.inputs["Metallic"])

        gltf_out_group = ensure_gltf_material_output_group()
        n_gltf_out = nt.nodes.new("ShaderNodeGroup")
        n_gltf_out.node_tree = gltf_out_group
        n_gltf_out.location = (220, -280)
        nt.links.new(sep_orm.outputs["Red"], n_gltf_out.inputs["Occlusion"])

        # Tangent Normal map
        n_norm_tex = nt.nodes.new("ShaderNodeTexImage")
        n_norm_tex.location = (-360, -320)
        img_norm_loaded = bpy.data.images.load(str(norm_path), check_existing=True)
        img_norm_loaded.colorspace_settings.name = "Non-Color"
        n_norm_tex.image = img_norm_loaded

        n_norm_map = nt.nodes.new("ShaderNodeNormalMap")
        n_norm_map.location = (-60, -320)
        n_norm_map.inputs["Strength"].default_value = 0.65
        nt.links.new(n_norm_tex.outputs["Color"], n_norm_map.inputs["Color"])
        nt.links.new(n_norm_map.outputs["Normal"], bsdf.inputs["Normal"])

        # Emissive
        if em_path is not None:
            n_em = nt.nodes.new("ShaderNodeTexImage")
            n_em.location = (-360, -600)
            img_em_loaded = bpy.data.images.load(str(em_path), check_existing=True)
            img_em_loaded.colorspace_settings.name = "sRGB"
            n_em.image = img_em_loaded
            nt.links.new(n_em.outputs["Color"], bsdf.inputs["Emission Color"])
            bsdf.inputs["Emission Strength"].default_value = float(fam.get("emissiveIntensity", 1.0))

        baked_manifest[family_name] = {
            "basecolor": str(base_path),
            "orm": str(orm_path),
            "normal": str(norm_path),
            **({"emissive": str(em_path)} if em_path else {}),
        }

    return baked_manifest
