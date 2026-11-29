/**
 * OBJ Parser - Xử lý file OBJ
 * OBJ không có skeleton, nhưng có thể phân tích mesh geometry,
 * material, groups, và đôi khi có vertex groups giả lập "bone regions"
 */
class OBJParser {
    constructor() {
        this.metadata = {};
        this.groups = [];
        this.materials = [];
        this.geometryStats = null;
        this.vertexGroups = [];
    }

    /**
     * Parse OBJ object (đã load qua OBJLoader)
     * @param {THREE.Group} obj - Object từ OBJLoader
     * @param {string} rawText - Raw OBJ text (optional, để đọc tags bổ sung)
     * @returns {Object}
     */
    parse(obj, rawText = null) {
        this.reset();

        this.metadata = {
            type: 'OBJ',
            hasSkeleton: false,
            note: 'OBJ không chứa dữ liệu xương (bone/skeleton). ' +
                  'Nếu cần skeleton, hãy dùng FBX hoặc GLTF.'
        };

        // Phân tích geometry
        this._analyzeGeometry(obj);

        // Phân tích groups & materials
        this._analyzeGroups(obj);

        // Parse raw text nếu có (đọc mtllib, groups, comments)
        if (rawText) {
            this._parseRawText(rawText);
        }

        return {
            bones: [], // OBJ không có bones
            tree: [],
            groups: this.groups,
            materials: this.materials,
            geometryStats: this.geometryStats,
            metadata: this.metadata
        };
    }

    reset() {
        this.metadata = {};
        this.groups = [];
        this.materials = [];
        this.geometryStats = null;
        this.vertexGroups = [];
    }

    /**
     * Phân tích geometry: số đỉnh, mặt, bounding box
     */
    _analyzeGeometry(root) {
        let meshCount = 0;
        let vertexCount = 0;
        let faceCount = 0;
        let normalCount = 0;
        let uvCount = 0;

        const bbox = new THREE.Box3();

        root.traverse(obj => {
            if (obj.isMesh && obj.geometry) {
                meshCount++;
                const geo = obj.geometry;

                const pos = geo.attributes.position;
                if (pos) {
                    vertexCount += pos.count;

                    // Cập nhật bounding box
                    for (let i = 0; i < pos.count; i++) {
                        bbox.expandByPoint(new THREE.Vector3(
                            pos.getX(i), pos.getY(i), pos.getZ(i)
                        ));
                    }
                }

                const idx = geo.index;
                if (idx) faceCount += idx.count / 3;
                else if (pos) faceCount += pos.count / 3;

                if (geo.attributes.normal) normalCount += geo.attributes.normal.count;
                if (geo.attributes.uv) uvCount += geo.attributes.uv.count;

                obj.updateMatrixWorld(true);
            }
        });

        const size = bbox.getSize(new THREE.Vector3());
        const center = bbox.getCenter(new THREE.Vector3());

        this.geometryStats = {
            meshCount,
            vertexCount,
            faceCount: Math.floor(faceCount),
            normalCount,
            uvCount,
            boundingBox: {
                min: { x: bbox.min.x, y: bbox.min.y, z: bbox.min.z },
                max: { x: bbox.max.x, y: bbox.max.y, z: bbox.max.z },
                size: { x: size.x, y: size.y, z: size.z },
                center: { x: center.x, y: center.y, z: center.z }
            }
        };

        Object.assign(this.metadata, {
            meshCount,
            vertexCount,
            faceCount: Math.floor(faceCount)
        });
    }

    /**
     * Phân tích groups và materials
     */
    _analyzeGroups(root) {
        const materialSet = new Map();

        root.traverse(obj => {
            if (obj.isMesh) {
                // Tên group (nếu có)
                if (obj.name) {
                    this.groups.push({
                        name: obj.name,
                        vertexCount: obj.geometry?.attributes?.position?.count || 0,
                        type: obj.type
                    });
                }

                // Materials
                if (obj.material) {
                    const mats = Array.isArray(obj.material)
                        ? obj.material : [obj.material];

                    mats.forEach(m => {
                        if (!materialSet.has(m.uuid)) {
                            materialSet.set(m.uuid, {
                                name: m.name || 'Unnamed',
                                type: m.type,
                                color: m.color
                                    ? `#${m.color.getHexString()}`
                                    : null,
                                hasTexture: !!m.map
                            });
                        }
                    });
                }
            }
        });

        this.materials = Array.from(materialSet.values());
        this.metadata.materialCount = this.materials.length;
        this.metadata.groupCount = this.groups.length;
    }

    /**
     * Parse raw OBJ text để lấy thông tin bổ sung
     * (mtllib, usemtl, g, o, comments, vertex groups trong OBJ mở rộng)
     */
    _parseRawText(text) {
        const lines = text.split('\n');
        const comments = [];
        const mtlLibs = new Set();
        const objectNames = new Set();
        const groupNames = new Set();
        const usedMaterials = new Set();

        // Hỗ trợ OBJ mở rộng có ghi bone/weight (từ Blender export)
        let weightedVertexCount = 0;

        lines.forEach(line => {
            const trimmed = line.trim();
            if (!trimmed) return;

            // Comments
            if (trimmed.startsWith('#')) {
                comments.push(trimmed.substring(1).trim());
            }
            // mtllib
            else if (trimmed.startsWith('mtllib ')) {
                mtlLibs.add(trimmed.substring(7).trim());
            }
            // usemtl
            else if (trimmed.startsWith('usemtl ')) {
                usedMaterials.add(trimmed.substring(7).trim());
            }
            // object name
            else if (trimmed.startsWith('o ')) {
                objectNames.add(trimmed.substring(2).trim());
            }
            // group name
            else if (trimmed.startsWith('g ')) {
                groupNames.add(trimmed.substring(2).trim());
            }
            // Blender-style vertex group comments (một số exporter ghi)
            else if (trimmed.startsWith('# vg ')) {
                weightedVertexCount++;
            }
        });

        this.metadata.mtlLibs = Array.from(mtlLibs);
        this.metadata.objectNames = Array.from(objectNames);
        this.metadata.groupNames = Array.from(groupNames);
        this.metadata.usedMaterials = Array.from(usedMaterials);
        this.metadata.commentCount = comments.length;
        this.metadata.hasVertexGroupHints = weightedVertexCount > 0;

        // Lưu comments (có thể chứa thông tin exporter)
        if (comments.length > 0) {
            this.metadata.comments = comments.slice(0, 20); // giới hạn 20
        }
    }

    /**
     * Export JSON
     */
    static toJSON(parsedData) {
        return {
            metadata: parsedData.metadata,
            geometryStats: parsedData.geometryStats,
            groups: parsedData.groups,
            materials: parsedData.materials,
            note: 'OBJ không chứa skeleton data'
        };
    }

    /**
     * Export CSV (dùng geometry stats vì không có bone)
     */
    static toCSV(parsedData) {
        const headers = ['Property', 'Value'];
        const stats = parsedData.geometryStats || {};

        const rows = [
            ['Type', 'OBJ'],
            ['MeshCount', stats.meshCount || 0],
            ['VertexCount', stats.vertexCount || 0],
            ['FaceCount', stats.faceCount || 0],
            ['NormalCount', stats.normalCount || 0],
            ['UVCount', stats.uvCount || 0],
            ['GroupCount', parsedData.groups.length],
            ['MaterialCount', parsedData.materials.length],
            ['BBoxSizeX', stats.boundingBox?.size.x.toFixed(4) || '0'],
            ['BBoxSizeY', stats.boundingBox?.size.y.toFixed(4) || '0'],
            ['BBoxSizeZ', stats.boundingBox?.size.z.toFixed(4) || '0'],
        ];

        return [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
    }
}

window.OBJParser = OBJParser;
