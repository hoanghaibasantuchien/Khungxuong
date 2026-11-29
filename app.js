// ===== Global state =====
let scene, camera, renderer, controls;
let loadedModel = null;
let skeletonHelper = null;
let bonesData = [];
let selectedBone = null;

// ===== Three.js setup =====
function initThreeJS() {
    const container = document.getElementById('viewer');
    const width = container.clientWidth;
    const height = container.clientHeight;

    scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0a0a15);

    camera = new THREE.PerspectiveCamera(45, width / height, 0.1, 1000);
    camera.position.set(5, 3, 5);

    renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setSize(width, height);
    renderer.setPixelRatio(window.devicePixelRatio);
    renderer.shadowMap.enabled = true;
    container.appendChild(renderer.domElement);

    controls = new THREE.OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;

    // Lights
    const ambient = new THREE.AmbientLight(0xffffff, 0.6);
    scene.add(ambient);

    const dirLight = new THREE.DirectionalLight(0xffffff, 1.2);
    dirLight.position.set(5, 10, 5);
    dirLight.castShadow = true;
    scene.add(dirLight);

    const fillLight = new THREE.DirectionalLight(0x00d9ff, 0.4);
    fillLight.position.set(-5, 3, -5);
    scene.add(fillLight);

    // Grid
    const grid = new THREE.GridHelper(20, 20, 0x00d9ff, 0x1a1a2e);
    scene.add(grid);

    // Resize handler
    window.addEventListener('resize', () => {
        const w = container.clientWidth;
        const h = container.clientHeight;
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
    });

    animate();
}

function animate() {
    requestAnimationFrame(animate);
    controls.update();
    renderer.render(scene, camera);
}

// ===== File handling =====
const dropZone = document.getElementById('dropZone');
const fileInput = document.getElementById('fileInput');
const loading = document.getElementById('loading');
const mainContent = document.getElementById('mainContent');

dropZone.addEventListener('click', () => fileInput.click());

dropZone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropZone.classList.add('dragover');
});

dropZone.addEventListener('dragleave', () => {
    dropZone.classList.remove('dragover');
});

dropZone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropZone.classList.remove('dragover');
    if (e.dataTransfer.files.length) {
        handleFile(e.dataTransfer.files[0]);
    }
});

fileInput.addEventListener('change', (e) => {
    if (e.target.files.length) {
        handleFile(e.target.files[0]);
    }
});

async function handleFile(file) {
    loading.classList.remove('hidden');
    dropZone.classList.add('hidden');

    try {
        if (!scene) initThreeJS();
        clearScene();

        const ext = file.name.split('.').pop().toLowerCase();
        const url = URL.createObjectURL(file);

        if (ext === 'gltf' || ext === 'glb') {
            await loadGLTF(url);
        } else if (ext === 'fbx') {
            await loadFBX(url);
        } else if (ext === 'obj') {
            await loadOBJ(url);
        } else {
            throw new Error('Định dạng không hỗ trợ: ' + ext);
        }

        mainContent.classList.remove('hidden');
    } catch (err) {
        console.error(err);
        alert('❌ Lỗi: ' + err.message);
        dropZone.classList.remove('hidden');
    } finally {
        loading.classList.add('hidden');
    }
}

function clearScene() {
    if (loadedModel) {
        scene.remove(loadedModel);
        loadedModel.traverse(obj => {
            if (obj.geometry) obj.geometry.dispose();
            if (obj.material) {
                if (Array.isArray(obj.material)) {
                    obj.material.forEach(m => m.dispose());
                } else obj.material.dispose();
            }
        });
        loadedModel = null;
    }
    if (skeletonHelper) {
        scene.remove(skeletonHelper);
        skeletonHelper = null;
    }
    bonesData = [];
    selectedBone = null;
}

// ===== Loaders =====
function loadGLTF(url) {
    return new Promise((resolve, reject) => {
        const loader = new THREE.GLTFLoader();
        loader.load(url, (gltf) => {
            loadedModel = gltf.scene;
            setupModel(loadedModel);
            extractBones(loadedModel, 'gltf');
            resolve();
        }, undefined, reject);
    });
}

function loadFBX(url) {
    return new Promise((resolve, reject) => {
        const loader = new THREE.FBXLoader();
        loader.load(url, (fbx) => {
            loadedModel = fbx;
            // FBX thường có scale lớn, thu nhỏ lại
            const box = new THREE.Box3().setFromObject(fbx);
            const size = box.getSize(new THREE.Vector3());
            const maxDim = Math.max(size.x, size.y, size.z);
            if (maxDim > 10) {
                fbx.scale.setScalar(1 / maxDim * 3);
            }
            setupModel(loadedModel);
            extractBones(loadedModel, 'fbx');
            resolve();
        }, undefined, reject);
    });
}

function loadOBJ(url) {
    // OBJ không có skeleton, chỉ load mesh
    return new Promise((resolve, reject) => {
        const loader = new THREE.OBJLoader ? new THREE.OBJLoader() : null;
        if (!loader) {
            reject(new Error('OBJLoader chưa được nạp'));
            return;
        }
        loader.load(url, (obj) => {
            loadedModel = obj;
            setupModel(loadedModel);
            extractBones(loadedModel, 'obj');
            resolve();
        }, undefined, reject);
    });
}

function setupModel(model) {
    scene.add(model);

    // Tự động căn giữa & zoom
    const box = new THREE.Box3().setFromObject(model);
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z);

    model.position.sub(center);

    const dist = maxDim * 2;
    camera.position.set(dist, maxDim, dist);
    camera.lookAt(0, 0, 0);
    controls.target.set(0, 0, 0);
    controls.update();
}

// ===== Bone extraction =====
function extractBones(model, sourceType) {
    bonesData = [];
    const boneMap = new Map();

    model.traverse((obj) => {
        // Nếu là Bone hoặc có skeleton
        if (obj.isBone) {
            registerBone(obj, boneMap);
        }
    });

    // Trường hợp GLTF: tìm skeleton qua SkinnedMesh
    if (bonesData.length === 0) {
        model.traverse((obj) => {
            if (obj.isSkinnedMesh && obj.skeleton) {
                obj.skeleton.bones.forEach(b => registerBone(b, boneMap));
            }
        });
    }

    // Nếu vẫn không có → cảnh báo
    if (bonesData.length === 0) {
        console.warn('⚠️ Không tìm thấy bone trong file này');
    }

    updateBoneList();
    updateStats(sourceType);

    // Skeleton helper
    if (bonesData.length > 0) {
        let rootBone = bonesData.find(b => !b.object.parent || !b.object.parent.isBone);
        if (rootBone) {
            skeletonHelper = new THREE.SkeletonHelper(model);
            skeletonHelper.material.linewidth = 2;
            scene.add(skeletonHelper);
        }
    }
}

function registerBone(boneObj, boneMap) {
    if (boneMap.has(boneObj.uuid)) return;

    const worldPos = new THREE.Vector3();
    boneObj.getWorldPosition(worldPos);

    const worldQuat = new THREE.Quaternion();
    boneObj.getWorldQuaternion(worldQuat);

    const worldScale = new THREE.Vector3();
    boneObj.getWorldScale(worldScale);

    const euler = new THREE.Euler().setFromQuaternion(worldQuat, 'XYZ');

    const boneInfo = {
        uuid: boneObj.uuid,
        name: boneObj.name || 'Unnamed_Bone',
        object: boneObj,
        position: { x: worldPos.x, y: worldPos.y, z: worldPos.z },
        rotation: {
            x: THREE.MathUtils.radToDeg(euler.x),
            y: THREE.MathUtils.radToDeg(euler.y),
            z: THREE.MathUtils.radToDeg(euler.z)
        },
        scale: { x: worldScale.x, y: worldScale.y, z: worldScale.z },
        parent: boneObj.parent ? (boneObj.parent.name || 'Root') : 'None',
        childrenCount: boneObj.children.filter(c => c.isBone).length
    };

    boneMap.set(boneObj.uuid, boneInfo);
    bonesData.push(boneInfo);
}

// ===== UI updates =====
function updateStats(sourceType) {
    const statsGrid = document.getElementById('statsGrid');
    const totalBones = bonesData.length;
    const totalMeshes = countMeshes(loadedModel);
    const totalVertices = countVertices(loadedModel);

    statsGrid.innerHTML = `
        <div class="stat-item">
            <div class="label">Xương</div>
            <div class="value">${totalBones}</div>
        </div>
        <div class="stat-item">
            <div class="label">Mesh</div>
            <div class="value">${totalMeshes}</div>
        </div>
        <div class="stat-item">
            <div class="label">Đỉnh</div>
            <div class="value">${totalVertices.toLocaleString()}</div>
        </div>
        <div class="stat-item">
            <div class="label">Định dạng</div>
            <div class="value" style="font-size: 1rem;">${sourceType.toUpperCase()}</div>
        </div>
    `;
}

function countMeshes(model) {
    let count = 0;
    model.traverse(o => { if (o.isMesh) count++; });
    return count;
}

function countVertices(model) {
    let total = 0;
    model.traverse(o => {
        if (o.isMesh && o.geometry) {
            const pos = o.geometry.attributes.position;
            if (pos) total += pos.count;
        }
    });
    return total;
}

function updateBoneList(filter = '') {
    const list = document.getElementById('boneList');
    const filtered = bonesData.filter(b =>
        b.name.toLowerCase().includes(filter.toLowerCase())
    );

    if (filtered.length === 0) {
        list.innerHTML = '<p class="placeholder">Không tìm thấy xương</p>';
        return;
    }

    list.innerHTML = filtered.map(b => `
        <div class="bone-item" data-uuid="${b.uuid}">
            <div class="bone-name">${b.name}</div>
            <div class="bone-info">
                📍 ${b.position.x.toFixed(2)}, ${b.position.y.toFixed(2)}, ${b.position.z.toFixed(2)}
                · ${b.childrenCount} con
            </div>
        </div>
    `).join('');

    list.querySelectorAll('.bone-item').forEach(el => {
        el.addEventListener('click', () => selectBone(el.dataset.uuid));
    });
}

function selectBone(uuid) {
    const bone = bonesData.find(b => b.uuid === uuid);
    if (!bone) return;

    selectedBone = bone;

    // Highlight trong list
    document.querySelectorAll('.bone-item').forEach(el => {
        el.classList.toggle('selected', el.dataset.uuid === uuid);
    });

    // Highlight bone trong 3D bằng cách focus camera
    const worldPos = new THREE.Vector3();
    bone.object.getWorldPosition(worldPos);

    // Show chi tiết
    const detail = document.getElementById('boneDetail');
    detail.innerHTML = `
        <div class="detail-row">
            <span class="detail-label">Tên</span>
            <span class="detail-value">${bone.name}</span>
        </div>
        <div class="detail-row">
            <span class="detail-label">Parent</span>
            <span class="detail-value">${bone.parent}</span>
        </div>
        <div class="detail-row">
            <span class="detail-label">Position X</span>
            <span class="detail-value">${bone.position.x.toFixed(4)}</span>
        </div>
        <div class="detail-row">
            <span class="detail-label">Position Y</span>
            <span class="detail-value">${bone.position.y.toFixed(4)}</span>
        </div>
        <div class="detail-row">
            <span class="detail-label">Position Z</span>
            <span class="detail-value">${bone.position.z.toFixed(4)}</span>
        </div>
        <div class="detail-row">
            <span class="detail-label">Rotation X°</span>
            <span class="detail-value">${bone.rotation.x.toFixed(2)}</span>
        </div>
        <div class="detail-row">
            <span class="detail-label">Rotation Y°</span>
            <span class="detail-value">${bone.rotation.y.toFixed(2)}</span>
        </div>
        <div class="detail-row">
            <span class="detail-label">Rotation Z°</span>
            <span class="detail-value">${bone.rotation.z.toFixed(2)}</span>
        </div>
        <div class="detail-row">
            <span class="detail-label">Scale</span>
            <span class="detail-value">${bone.scale.x.toFixed(2)}, ${bone.scale.y.toFixed(2)}, ${bone.scale.z.toFixed(2)}</span>
        </div>
        <div class="detail-row">
            <span class="detail-label">Số xương con</span>
            <span class="detail-value">${bone.childrenCount}</span>
        </div>
    `;
}

// ===== Search =====
document.getElementById('boneSearch').addEventListener('input', (e) => {
    updateBoneList(e.target.value);
});

// ===== Viewer controls =====
document.getElementById('toggleWireframe').addEventListener('click', (e) => {
    if (!loadedModel) return;
    const isActive = e.target.classList.toggle('active');
    loadedModel.traverse(o => {
        if (o.isMesh && o.material) {
            if (Array.isArray(o.material)) {
                o.material.forEach(m => m.wireframe = isActive);
            } else {
                o.material.wireframe = isActive;
            }
        }
    });
});

document.getElementById('toggleSkeleton').addEventListener('click', (e) => {
    if (!skeletonHelper) return;
    const isActive = e.target.classList.toggle('active');
    skeletonHelper.visible = isActive;
});

document.getElementById('resetCamera').addEventListener('click', () => {
    if (!loadedModel) return;
    const box = new THREE.Box3().setFromObject(loadedModel);
    const size = box.getSize(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z);
    const dist = maxDim * 2;
    camera.position.set(dist, maxDim, dist);
    controls.target.set(0, 0, 0);
    controls.update();
});
