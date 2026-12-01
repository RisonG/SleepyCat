#!/usr/bin/env python3
"""Inspect a .glb (glTF binary) without any dependencies: skeleton, meshes, triangle count,
textures, animations and size. Used to check AI-generated pet models before wiring them in.

usage: python3 -I scripts/inspect-glb.py path/to/model.glb
"""
import json
import struct
import sys


def main(path: str) -> None:
    data = open(path, 'rb').read()
    magic, version, length = struct.unpack_from('<4sII', data, 0)
    if magic != b'glTF':
        sys.exit(f'{path}: not a GLB file')
    chunk_len, chunk_type = struct.unpack_from('<I4s', data, 12)
    if chunk_type != b'JSON':
        sys.exit('first chunk is not JSON')
    gltf = json.loads(data[20:20 + chunk_len])

    nodes = gltf.get('nodes', [])
    meshes = gltf.get('meshes', [])
    accessors = gltf.get('accessors', [])
    print(f'file: {path}  ({len(data) / 1024 / 1024:.2f} MB, glTF {version})')
    gen = gltf.get('asset', {}).get('generator')
    if gen:
        print(f'generator: {gen}')

    tris = 0
    for m in meshes:
        for prim in m.get('primitives', []):
            if 'indices' in prim:
                tris += accessors[prim['indices']]['count'] // 3
            else:
                tris += accessors[prim['attributes']['POSITION']]['count'] // 3
    morphs = sum(len(p.get('targets', [])) for m in meshes for p in m.get('primitives', []))
    print(f'meshes: {len(meshes)}  triangles: {tris}  morph targets: {morphs}')
    for m in meshes:
        print(f'  - mesh "{m.get("name", "?")}"')

    skins = gltf.get('skins', [])
    print(f'skins: {len(skins)}')
    for s in skins:
        joints = s.get('joints', [])
        print(f'  skin "{s.get("name", "?")}": {len(joints)} joints')
        children = {}
        for j in joints:
            for c in nodes[j].get('children', []):
                children.setdefault(j, []).append(c)
        joint_set = set(joints)
        roots = [j for j in joints if not any(j in nodes[p].get('children', []) for p in joints)]

        def walk(j: int, depth: int) -> None:
            print('    ' + '  ' * depth + nodes[j].get('name', f'#{j}'))
            for c in nodes[j].get('children', []):
                if c in joint_set:
                    walk(c, depth + 1)

        for r in roots:
            walk(r, 0)

    print(f'materials: {len(gltf.get("materials", []))}  textures: {len(gltf.get("textures", []))}  images: {len(gltf.get("images", []))}')
    for img in gltf.get('images', []):
        print(f'  image: {img.get("name", "?")} {img.get("mimeType", img.get("uri", ""))}')
    anims = gltf.get('animations', [])
    print(f'animations: {len(anims)}' + (': ' + ', '.join(a.get('name', '?') for a in anims) if anims else ''))
    ext = gltf.get('extensionsUsed', [])
    if ext:
        print(f'extensions: {", ".join(ext)}')


if __name__ == '__main__':
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])
