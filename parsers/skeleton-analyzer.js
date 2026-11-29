/**
 * SkeletonAnalyzer - Lọc và phân tích CHỈ CÁC NHÁNH XƯƠNG LỚN
 */
class SkeletonAnalyzer {
    constructor(options = {}) {
        this.config = {
            maxDepth: options.maxDepth || 3,
            excludeKeywords: options.excludeKeywords || [
                'finger', 'thumb', 'index', 'middle', 'ring', 'pinky',
                'toe', 'phalanx', 'jaw', 'tongue', 'eye', 'eyelid', 
                'lip', 'twist', 'helper', 'ik_', '_ik', 'hair', 'cloth'
            ]
        };
        this.allBones = [];
        this.majorBones = [];
        this.tree = null;
        this.stats = {};
    }

    analyze(root) {
        this._collectAllBones(root);
        this._computeBoneMetrics();
        this._filterMajorBones();
        this._buildMajorTree();
        this._computeStats();
        return {
            majorBones: this.majorBones,
            tree: this.tree,
            stats: this.stats
        };
    }

    _collectAllBones(root) {
        this.allBones = [];
        root.traverse(obj => {
            if (!obj.isBone) return;
            const wPos = new THREE.Vector3();
            obj.getWorldPosition(wPos);
            this.allBones.push({
                uuid: obj.uuid,
                name: obj.name || 'Unnamed',
                object: obj,
                worldPosition: { x: wPos.x, y: wPos.y, z: wPos.z },
                parentUUID: obj.parent && obj.parent.isBone ? obj.parent.uuid : null,
                parentName: obj.parent && obj.parent.isBone ? obj.parent.name : 'Root',
                childrenUUIDs: obj.children.filter(c => c.isBone).map(c => c.uuid)
            });
        });

        if (this.allBones.length === 0) {
            root.traverse(obj => {
                if (obj.isSkinnedMesh && obj.skeleton) {
                    obj.skeleton.bones.forEach(b => {
                        if (this.allBones.find(x => x.uuid === b.uuid)) return;
                        const wPos = new THREE.Vector3();
                        b.getWorldPosition(wPos);
                        this.allBones.push({
                            uuid: b.uuid,
                            name: b.name || 'Unnamed',
                            object: b,
                            worldPosition: { x: wPos.x, y: wPos.y, z: wPos.z },
                            parentUUID: b.parent && b.parent.isBone ? b.parent.uuid : null,
                            parentName: b.parent && b.parent.isBone ? b.parent.name : 'Root',
                            childrenUUIDs: b.children.filter(c => c.isBone).map(c => c.uuid)
                        });
                    });
                }
            });
        }
    }

    _computeBoneMetrics() {
        const boneMap = new Map();
        this.allBones.forEach(b => boneMap.set(b.uuid, b));

        this.allBones.forEach(b => {
            let depth = 0;
            let cur = b.parentUUID ? boneMap.get(b.parentUUID) : null;
            while (cur) { depth++; cur = cur.parentUUID ? boneMap.get(cur.parentUUID) : null; }
            b.depth = depth;
            b.childCount = b.childrenUUIDs.length;
        });
    }

    _filterMajorBones() {
        this.majorBones = this.allBones.filter(b => {
            const name = b.name.toLowerCase();
            if (b.depth === 0) return true; // Luôn giữ root
            for (const kw of this.config.excludeKeywords) {
                if (name.includes(kw)) return false;
            }
            if (b.depth <= this.config.maxDepth && b.childCount >= 1) return true;
            return false;
        });
    }

    _buildMajorTree() {
        const majorMap = new Map();
        this.majorBones.forEach(b => majorMap.set(b.uuid, b));

        const findMajorAncestor = (bone) => {
            let cur = bone;
            while (cur && cur.parentUUID) {
                const parent = this.allBones.find(b => b.uuid === cur.parentUUID);
                if (majorMap.has(parent.uuid)) return parent;
                cur = parent;
            }
            return null;
        };

        this.majorBones.forEach(b => {
            const parent = findMajorAncestor(b);
            b.majorParentUUID = parent ? parent.uuid : null;
            b.majorParentName = parent ? parent.name : 'Root';
        });

        const roots = this.majorBones.filter(b => !b.majorParentUUID);
        const buildNode = (bone) => ({
            name: bone.name,
            uuid: bone.uuid,
            depth: bone.depth,
            worldPosition: bone.worldPosition,
            childCount: bone.childCount,
            children: this.majorBones
                .filter(c => c.majorParentUUID === bone.uuid)
                .map(buildNode)
        });
        this.tree = roots.map(buildNode);
    }

    _computeStats() {
        this.stats = {
            totalBones: this.allBones.length,
            majorBones: this.majorBones.length,
            removedBones: this.allBones.length - this.majorBones.length
        };
    }
}
window.SkeletonAnalyzer = SkeletonAnalyzer;
