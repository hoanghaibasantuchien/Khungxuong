/**
 * FBX Parser - Xử lý chuyên sâu cho file FBX
 * Trích xuất skeleton, bone hierarchy, bind pose, và animation data
 */
class FBXParser {
    constructor() {
        this.bones = [];
        this.boneMap = new Map();
        this.skeletonTree = null;
        this.animations = [];
        this.metadata = {};
    }

    /**
     * Parse FBX object (đã được THREE.FBXLoader load)
     * @param {THREE.Group} fbx - Object từ FBXLoader
     * @returns {Object} - Dữ liệu skeleton đã parse
     */
    parse(fbx) {
        this.reset();

        // Lấy metadata cơ bản
        this.metadata = {
            name: fbx.name || 'Unnamed',
            type: 'FBX',
            childrenCount: fbx.children.length
        };

        // Trích xuất bones
        this._extractBones(fbx);

        // Xây dựng hierarchy tree
        this.skeletonTree = this._buildSkeletonTree();

        // Trích xuất animations nếu có
        if (fbx.animations && fbx.animations.length) {
            this._extractAnimations(fbx.animations);
        }

        // Phân tích bind pose
        this._analyzeBindPose(fbx);

        return {
            bones: this.bones,
            tree: this.skeletonTree,
            animations: this.animations,
            metadata: this.metadata
        };
    }

    reset() {
        this.bones = [];
        this.boneMap.clear();
        this.skeletonTree = null;
        this.animations = [];
        this.metadata = {};
    }

    /**
     * Trích xuất tất cả bone trong FBX
     */
    _extractBones(root) {
        const allBones = [];

        root.traverse((obj) => {
            if (obj.isBone) {
                allBones.push(obj);
            }
        });

        // Nếu không có bone nào → thử tìm qua SkinnedMesh
        if (allBones.length === 0) {
            root.traverse((obj) => {
                if (obj.isSkinnedMesh && obj.skeleton) {
                    obj.skeleton.bones.forEach(b => {
                        if (!allBones.includes(b)) allBones.push(b);
                    });
                }
            });
        }

        // Đăng ký từng bone
        allBones.forEach((boneObj, index) => {
            this._registerBone(boneObj, index, allBones.length);
        });

        // Tính độ sâu (depth) cho từng bone
        this.bones.forEach(bone => {
            bone.depth = this._calculateDepth(bone.object);
        });
    }

    /**
     * Đăng ký thông tin chi tiết cho một bone
     */
    _registerBone(boneObj, index, total) {
        const worldPos = new THREE.Vector3();
        const worldQuat = new THREE.Quaternion();
        const worldScale = new THREE.Vector3();
        boneObj.getWorldPosition(worldPos);
        boneObj.getWorldQuaternion(worldQuat);
        boneObj.getWorldScale(worldScale);

        // Local transform (tương đối với parent)
        const localPos = boneObj.position.clone();
        const localQuat = boneObj.quaternion.clone();
        const localScale = boneObj.scale.clone();
        const localEuler = new THREE.Euler().setFromQuaternion(localQuat, 'XYZ');

        // World rotation dạng Euler
        const worldEuler = new THREE.Euler().setFromQuaternion(worldQuat, 'XYZ');

        // Bind matrix (nếu có)
        let bindMatrix = null;
        if (boneObj.isBone && boneObj.skeleton && boneObj.skeleton.boneInverses) {
            const idx = boneObj.skeleton.bones.indexOf(boneObj);
            if (idx >= 0 && boneObj.skeleton.boneInverses[idx]) {
                bindMatrix = boneObj.skeleton.boneInverses[idx].elements.slice();
            }
        }

        const boneInfo = {
            uuid: boneObj.uuid,
            name: boneObj.name || `Bone_${index}`,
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

            // Local space
            localPosition: {
                x: localPos.x, y: localPos.y, z: localPos.z
            },
            localRotation: {
                x: THREE.MathUtils.radToDeg(localEuler.x),
                y: THREE.MathUtils.radToDeg(localEuler.y),
                z: THREE.MathUtils.radToDeg(localEuler.z)
            },
            localRotationQuat: {
                x: localQuat.x, y: localQuat.y,
                z: localQuat.z, w: localQuat.w
            },
            localScale: {
                x: localScale.x, y: localScale.y, z: localScale.z
            },

            // World space
            position: {
                x: worldPos.x, y: worldPos.y, z: worldPos.z
            },
            rotation: {
                x: THREE.MathUtils.radToDeg(worldEuler.x),
                y: THREE.MathUtils.radToDeg(worldEuler.y),
                z: THREE.MathUtils.radToDeg(worldEuler.z)
            },
            scale: {
                x: worldScale.x, y: worldScale.y, z: worldScale.z
            },

            bindMatrix,
            depth: 0
        };

        this.bones.push(boneInfo);
        this.boneMap.set(boneObj.uuid, boneInfo);
    }

    /**
     * Tính độ sâu của bone trong hierarchy
     */
    _calculateDepth(boneObj) {
        let depth = 0;
        let current = boneObj.parent;
        while (current && current.isBone) {
            depth++;
            current = current.parent;
        }
        return depth;
    }

    /**
     * Xây dựng cây skeleton dạng nested object
     */
    _buildSkeletonTree() {
        const rootBones = this.bones.filter(b => !b.object.parent || !b.object.parent.isBone);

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
     * Trích xuất thông tin animation
     */
    _extractAnimations(animations) {
        animations.forEach(clip => {
            const tracks = clip.tracks.map(track => {
                const [boneName, property] = track.name.split('.');
                return {
                    boneName,
                    property,
                    times: Array.from(track.times),
                    values: Array.from(track.values),
                    keyframeCount: track.times.length,
                    duration: track.times.length > 0
                        ? track.times[track.times.length - 1]
                        : 0
                };
            });

            this.animations.push({
                name: clip.name,
                duration: clip.duration,
                trackCount: tracks.length,
                tracks,
                affectedBones: [...new Set(tracks.map(t => t.boneName))]
            });
        });
    }

    /**
     * Phân tích bind pose từ SkinnedMesh
     */
    _analyzeBindPose(root) {
        const skinnedMeshes = [];
        root.traverse(obj => {
            if (obj.isSkinnedMesh) skinnedMeshes.push(obj);
        });

        this.metadata.skinnedMeshCount = skinnedMeshes.length;

        if (skinnedMeshes.length > 0) {
            const skeleton = skinnedMeshes[0].skeleton;
            this.metadata.skeletonBoneCount = skeleton.bones.length;
            this.metadata.bindMatrixAvailable = !!skeleton.boneInverses;
        }

        // Thống kê morph targets
        let morphCount = 0;
        root.traverse(obj => {
            if (obj.isMesh && obj.morphTargetInfluences) {
                morphCount += obj.morphTargetInfluences.length;
            }
        });
        this.metadata.morphTargetCount = morphCount;
    }

    /**
     * Export sang JSON gọn nhẹ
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
            animations: parsedData.animations.map(a => ({
                name: a.name,
                duration: a.duration,
                trackCount: a.trackCount,
                affectedBones: a.affectedBones
            }))
        };
    }

    /**
     * Export sang CSV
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

window.FBXParser = FBXParser;
