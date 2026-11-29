/**
 * GLTF/GLB Parser - Xử lý chuyên sâu cho file GLTF và GLB
 * Trích xuất nodes, skins, animations, morph targets
 */
class GLTFParser {
    constructor() {
        this.bones = [];
        this.boneMap = new Map();
        this.skins = [];
        this.animations = [];
        this.metadata = {};
        this.skeletonTree = null;
    }

    /**
     * Parse GLTF object
     * @param {Object} gltf - Object từ GLTFLoader ({scene, scenes, animations, ...})
     * @returns {Object} - Dữ liệu skeleton
     */
    parse(gltf) {
        this.reset();

        this.metadata = {
            type: 'GLTF',
            hasAnimations: !!(gltf.animations && gltf.animations.length),
            animationCount: gltf.animations ? gltf.animations.length : 0,
            sceneCount: gltf.scenes ? gltf.scenes.length : 1,
            assetInfo: gltf.asset || {},
            generator: (gltf.asset && gltf.asset.generator) || 'Unknown'
        };

        // Trích xuất skins (chứa skeleton info)
        if (gltf.parser && gltf.parser.json && gltf.parser.json.skins) {
            this._extractSkins(gltf.parser.json.skins);
        }

        // Trích xuất bones từ scene
        this._extractBones(gltf.scene);

        // Xây dựng tree
        this.skeletonTree = this._buildSkeletonTree();

        // Trích xuất animations
        if (gltf.animations && gltf.animations.length) {
            this._extractAnimations(gltf.animations);
        }

        // Phân tích mesh & skinned mesh
        this._analyzeMeshes(gltf.scene);

        return {
            bones: this.bones,
            tree: this.skeletonTree,
            skins: this.skins,
            animations: this.animations,
            metadata: this.metadata
        };
    }

    reset() {
        this.bones = [];
        this.boneMap.clear();
        this.skins = [];
        this.animations = [];
        this.metadata = {};
        this.skeletonTree = null;
    }

    /**
     * Trích xuất thông tin skin từ GLTF JSON
     */
    _extractSkins(skinsData) {
        skinsData.forEach((skin, idx) => {
            this.skins.push({
                index: idx,
                name: skin.name || `Skin_${idx}`,
                jointCount: skin.joints ? skin.joints.length : 0,
                skeleton: skin.skeleton !== undefined ? skin.skeleton : null,
                hasInverseBindMatrices: skin.inverseBindMatrices !== undefined
            });
        });
        this.metadata.skinCount = this.skins.length;
    }

    /**
     * Trích xuất tất cả bones
     */
    _extractBones(root) {
        if (!root) return;

        const allBones = [];

        root.traverse(obj => {
            if (obj.isBone) allBones.push(obj);
        });

        // Fallback qua SkinnedMesh
        if (allBones.length === 0) {
            root.traverse(obj => {
                if (obj.isSkinnedMesh && obj.skeleton) {
                    obj.skeleton.bones.forEach(b => {
                        if (!allBones.includes(b)) allBones.push(b);
                    });
                }
            });
        }

        allBones.forEach((boneObj, index) => {
            this._registerBone(boneObj, index, allBones.length);
        });

        this.bones.forEach(bone => {
            bone.depth = this._calculateDepth(bone.object);
        });
    }

    _registerBone(boneObj, index, total) {
        const worldPos = new THREE.Vector3();
        const worldQuat = new THREE.Quaternion();
        const worldScale = new THREE.Vector3();
        boneObj.getWorldPosition(worldPos);
        boneObj.getWorldQuaternion(worldQuat);
        boneObj.getWorldScale(worldScale);

        const localPos = boneObj.position.clone();
        const localQuat = boneObj.quaternion.clone();
        const localScale = boneObj.scale.clone();
        const localEuler = new THREE.Euler().setFromQuaternion(localQuat, 'XYZ');
        const worldEuler = new THREE.Euler().setFromQuaternion(worldQuat, 'XYZ');

        const boneInfo = {
            uuid: boneObj.uuid,
            name: boneObj.name || `Joint_${index}`,
            index,
            totalBones: total,
            object: boneObj,
            parent: boneObj.parent
                ? (boneObj.parent.isBone ? boneObj.parent.name : 'Root')
                : 'None',
            parentUUID: boneObj.parent ? boneObj.parent.uuid : null,
            childrenCount: boneObj.children.filter(c => c.isBone).length,
            childrenNames: boneObj.children
                .filter(c => c.isBone)
                .map(c => c.name),

            localPosition: { x: localPos.x, y: localPos.y, z: localPos.z },
            localRotation: {
                x: THREE.MathUtils.radToDeg(localEuler.x),
                y: THREE.MathUtils.radToDeg(localEuler.y),
                z: THREE.MathUtils.radToDeg(localEuler.z)
            },
            localRotationQuat: {
                x: localQuat.x, y: localQuat.y,
                z: localQuat.z, w: localQuat.w
            },
            localScale: { x: localScale.x, y: localScale.y, z: localScale.z },

            position: { x: worldPos.x, y: worldPos.y, z: worldPos.z },
            rotation: {
                x: THREE.MathUtils.radToDeg(worldEuler.x),
                y: THREE.MathUtils.radToDeg(worldEuler.y),
                z: THREE.MathUtils.radToDeg(worldEuler.z)
            },
            scale: { x: worldScale.x, y: worldScale.y, z: worldScale.z },

            depth: 0
        };

        this.bones.push(boneInfo);
        this.boneMap.set(boneObj.uuid, boneInfo);
    }

    _calculateDepth(boneObj) {
        let depth = 0;
        let current = boneObj.parent;
        while (current && current.isBone) {
            depth++;
            current = current.parent;
        }
        return depth;
    }

    _buildSkeletonTree() {
        const rootBones = this.bones.filter(
            b => !b.object.parent || !b.object.parent.isBone
        );

        const buildNode = (boneInfo) => {
            const childBones = this.bones.filter(
                b => b.parentUUID === boneInfo.uuid
            );
            return {
                name: boneInfo.name,
                uuid: boneInfo.uuid,
                children: childBones.map(buildNode)
            };
        };

        return rootBones.map(buildNode);
    }

    /**
     * Trích xuất animation từ GLTF clips
     */
    _extractAnimations(clips) {
        clips.forEach(clip => {
            const tracks = clip.tracks.map(track => {
                // GLTF track.name có dạng "boneName.position" hoặc "boneName.quaternion"
                const parts = track.name.split('.');
                const boneName = parts[0];
                const property = parts[1] || 'unknown';

                return {
                    boneName,
                    property,
                    keyframeCount: track.times.length,
                    duration: track.times.length > 0
                        ? track.times[track.times.length - 1]
                        : 0,
                    valueSize: track.values.length / (track.times.length || 1)
                };
            });

            this.animations.push({
                name: clip.name || `Animation_${this.animations.length}`,
                duration: clip.duration,
                trackCount: tracks.length,
                affectedBones: [...new Set(tracks.map(t => t.boneName))],
                properties: [...new Set(tracks.map(t => t.property))],
                tracks
            });
        });
    }

    /**
     * Phân tích meshes, skinning, morph targets
     */
    _analyzeMeshes(root) {
        if (!root) return;

        let meshCount = 0;
        let skinnedMeshCount = 0;
        let vertexCount = 0;
        let triangleCount = 0;
        let morphTargetTotal = 0;
        let materialSet = new Set();

        root.traverse(obj => {
            if (obj.isMesh) {
                meshCount++;
                if (obj.isSkinnedMesh) skinnedMeshCount++;

                if (obj.geometry) {
                    const pos = obj.geometry.attributes.position;
                    if (pos) vertexCount += pos.count;

                    const idx = obj.geometry.index;
                    if (idx) triangleCount += idx.count / 3;
                    else if (pos) triangleCount += pos.count / 3;
                }

                if (obj.morphTargetInfluences) {
                    morphTargetTotal += obj.morphTargetInfluences.length;
                }

                if (obj.material) {
                    const mats = Array.isArray(obj.material)
                        ? obj.material : [obj.material];
                    mats.forEach(m => materialSet.add(m.uuid));
                }
            }
        });

        this.metadata.meshCount = meshCount;
        this.metadata.skinnedMeshCount = skinnedMeshCount;
        this.metadata.vertexCount = vertexCount;
        this.metadata.triangleCount = Math.floor(triangleCount);
        this.metadata.morphTargetCount = morphTargetTotal;
        this.metadata.materialCount = materialSet.size;
    }

    /**
     * Export JSON
     */
    static toJSON(parsedData) {
        return {
            metadata: parsedData.metadata,
            boneCount: parsedData.bones.length,
            bones: parsedData.bones.map(b => ({
                name: b.name,
                parent: b.parent,
                index: b.index,
                depth: b.depth,
                localPosition: b.localPosition,
                localRotation: b.localRotation,
                localScale: b.localScale,
                position: b.position,
                rotation: b.rotation,
                scale: b.scale,
                childrenCount: b.childrenCount
            })),
            tree: parsedData.tree,
            skins: parsedData.skins,
            animations: parsedData.animations.map(a => ({
                name: a.name,
                duration: a.duration,
                trackCount: a.trackCount,
                affectedBones: a.affectedBones
            }))
        };
    }

    /**
     * Export CSV
     */
    static toCSV(parsedData) {
        const headers = [
            'Index', 'Name', 'Parent', 'Depth',
            'LocalPosX', 'LocalPosY', 'LocalPosZ',
            'LocalRotX', 'LocalRotY', 'LocalRotZ',
            'LocalScaleX', 'LocalScaleY', 'LocalScaleZ',
            'WorldPosX', 'WorldPosY', 'WorldPosZ',
            'ChildrenCount'
        ];

        const rows = parsedData.bones.map(b => [
            b.index,
            `"${b.name}"`,
            `"${b.parent}"`,
            b.depth,
            b.localPosition.x.toFixed(4),
            b.localPosition.y.toFixed(4),
            b.localPosition.z.toFixed(4),
            b.localRotation.x.toFixed(2),
            b.localRotation.y.toFixed(2),
            b.localRotation.z.toFixed(2),
            b.localScale.x.toFixed(4),
            b.localScale.y.toFixed(4),
            b.localScale.z.toFixed(4),
            b.position.x.toFixed(4),
            b.position.y.toFixed(4),
            b.position.z.toFixed(4),
            b.childrenCount
        ]);

        return [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
    }
}

window.GLTFParser = GLTFParser;
