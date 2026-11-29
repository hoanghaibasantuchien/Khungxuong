// ===== Trạng thái toàn cục =====
let scene, camera, renderer, controls;
let loadedModel = null;
let skeletonHelper = null;
let currentZipParser = null;
let currentBoneAnalysis = null;

// ===== Khởi tạo Three.js =====
function initThreeJS() {
    const container = document.getElementById('viewer');
    const w = container.clientWidth, h = container.clientHeight;

    scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0a0a15);

    camera = new THREE.PerspectiveCamera(45, w / h, 0.1, 1000);
    renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setSize(w, h);
    container.appendChild(renderer.domElement);

    controls = new THREE.OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;

    scene.add(new THREE.AmbientLight(0xffffff, 0.6));
    const dir = new THREE.DirectionalLight(0xffffff, 1.2);
    dir.position.set(5, 10, 5);
    scene.add(dir);
    
    const grid = new THREE.GridHelper(20, 20, 0x00d9ff, 0x1a1a2e);
    scene.add(grid);

    window.addEventListener('resize', () => {
        const nw = container.clientWidth, nh = container.clientHeight;
        camera.aspect = nw / nh;
        camera.updateProjectionMatrix();
        renderer.setSize(nw, nh);
    });

    (function animate() {
        requestAnimationFrame(animate);
        controls.update();
        renderer.render(scene, camera);
    })();
}

// ===== Xử lý File =====
const fileInput = document.getElementById('fileInput');
const dropZone = document.getElementById('dropZone');
const loading = document.getElementById('loading');
const mainContent = document.getElementById('mainContent');

dropZone.addEventListener('click', () => fileInput.click());
dropZone.addEventListener('dragover', (e) => { e.preventDefault(); dropZone.classList.add('dragover'); });
dropZone.addEventListener('dragleave', () => dropZone.classList.remove('dragover'));
dropZone.addEventListener('drop', (e) => {
    e.preventDefault(); dropZone.classList.remove('dragover');
    if (e.dataTransfer.files.length) handleFile(e.dataTransfer.files[0]);
});
fileInput.addEventListener('change', (e) => {
    if (e.target.files.length) handleFile(e.target.files[0]);
});

async function handleFile(file) {
    loading.classList.remove('hidden');
    dropZone.classList.add('hidden');

    try {
        if (!scene) initThreeJS();
        clearScene();

        const ext = file.name.split('.').pop().toLowerCase();

        // 1. Xử lý file ZIP / OBB
        if (ext === 'zip' || ext === 'obb') {
            currentZipParser = new ZipParser();
            const zipResult = await currentZipParser.analyze(file);
            
            renderZipList(zipResult);

            if (zipResult.first3DFile && zipResult.extractedBlob) {
                await loadModelFromBlob(zipResult.extractedBlob, zipResult.first3DFile.ext);
            } else {
                alert('Không tìm thấy file mô hình 3D nào bên trong file ZIP này.');
            }
        } 
        // 2. Xử lý file 3D trực tiếp
        else {
            document.getElementById('tab-zip').innerHTML = '<p class="placeholder">Không có dữ liệu ZIP</p>';
            const url = URL.createObjectURL(file);
            await loadModelFromBlob(file, ext); // Dùng luôn Blob cho đồng bộ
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

// ===== Load Model =====
async function loadModelFromBlob(blob, ext) {
    const url = URL.createObjectURL(blob);

    if (ext === 'gltf' || ext === 'glb') {
        await new Promise((res, rej) => {
            new THREE.GLTFLoader().load(url, (gltf) => {
                loadedModel = gltf.scene;
                setupModel(loadedModel);
                analyzeAll(loadedModel);
                res();
            }, undefined, rej);
        });
    } else if (ext === 'fbx') {
        await new Promise((res, rej) => {
            new THREE.FBXLoader().load(url, (fbx) => {
                loadedModel = fbx;
                const box = new THREE.Box3().setFromObject(fbx);
                const size = box.getSize(new THREE.Vector3());
                const maxDim = Math.max(size.x, size.y, size.z);
                if (maxDim > 10) fbx.scale.setScalar((1 / maxDim) * 3);
                setupModel(loadedModel);
                analyzeAll(loadedModel);
                res();
            }, undefined, rej);
        });
    } else if (ext === 'obj') {
        await new Promise((res, rej) => {
            new THREE.OBJLoader().load(url, (obj) => {
                loadedModel = obj;
                setupModel(loadedModel);
                analyzeAll(loadedModel);
                res();
            }, undefined, rej);
        });
    } else {
        throw new Error('Định dạng không hỗ trợ: ' + ext);
    }
}

function setupModel(model) {
    scene.add(model);
    const box = new THREE.Box3().setFromObject(model);
    const size = box.getSize(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z);
    
    model.position.sub(box.getCenter(new THREE.Vector3()));
    
    const dist = maxDim * 2;
    camera.position.set(dist, maxDim, dist);
    controls.target.set(0, 0, 0);
    controls.update();
}

function clearScene() {
    if (loadedModel) {
        scene.remove(loadedModel);
        loadedModel.traverse(o => {
            if (o.geometry) o.geometry.dispose();
            if (o.material) {
                (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => m.dispose());
            }
        });
        loadedModel = null;
    }
    if (skeletonHelper) { scene.remove(skeletonHelper); skeletonHelper = null; }
    currentBoneAnalysis = null;
}

// ===== Phân tích =====
function analyzeAll(model) {
    // 1. Phân tích xương (chỉ nhánh lớn)
    const skelAnalyzer = new SkeletonAnalyzer({ maxDepth: 3 });
    currentBoneAnalysis = skelAnalyzer.analyze(model);
    
    renderBoneTree(currentBoneAnalysis.tree);
    renderOverviewStats(model);

    // 2. Skeleton Helper
    if (currentBoneAnalysis.majorBones.length > 0) {
        skeletonHelper = new THREE.SkeletonHelper(model);
        skeletonHelper.material.linewidth = 2;
        scene.add(skeletonHelper);
    }
}

function renderOverviewStats(model) {
    let meshes = 0, tris = 0, mats = new Set();
    model.traverse(o => {
        if (o.isMesh) {
            meshes++;
            if (o.geometry.index) tris += o.geometry.index.count / 3;
            else if (o.geometry.attributes.position) tris += o.geometry.attributes.position.count / 3;
            if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => mats.add(m.uuid));
        }
    });

    document.getElementById('overviewStats').innerHTML = `
        <div class="stat-item"><div class="label">Mesh</div><div class="value">${meshes}</div></div>
        <div class="stat-item"><div class="label">Material</div><div class="value">${mats.size}</div></div>
        <div class="stat-item"><div class="label">Tam giác</div><div class="value">${Math.floor(tris).toLocaleString()}</div></div>
        <div class="stat-item"><div class="label">Xương gốc</div><div class="value">${currentBoneAnalysis.stats.totalBones}</div></div>
    `;
}

// ===== Render Cây Xương =====
function renderBoneTree(tree) {
    const container = document.getElementById('boneTree');
    if (!tree || tree.length === 0) {
        container.innerHTML = '<p class="placeholder">Không tìm thấy xương</p>';
        return;
    }

    const buildHTML = (node, level) => {
        const indent = level * 16;
        let html = `
            <div class="bone-item" data-uuid="${node.uuid}" style="margin-left:${indent}px; border-left-color:${level===0?'#00d9ff':'#2a2a45'};">
                <div style="font-weight:${level===0?'700':'400'}; color:${level===0?'#00d9ff':'#fff'};">
                    ${level===0?'▼':'└'} ${node.name}
                </div>
            </div>
        `;
        if (node.children) html += node.children.map(c => buildHTML(c, level + 1)).join('');
        return html;
    };

    container.innerHTML = tree.map(n => buildHTML(n, 0)).join('');

    container.querySelectorAll('.bone-item').forEach(el => {
        el.addEventListener('click', () => {
            const bone = currentBoneAnalysis.majorBones.find(b => b.uuid === el.dataset.uuid);
            if (bone) renderBoneDetail(bone);
        });
    });
}

function renderBoneDetail(bone) {
    document.getElementById('boneDetail').innerHTML = `
        <div class="detail-row"><span class="detail-label">Tên xương</span><span class="detail-value">${bone.name}</span></div>
        <div class="detail-row"><span class="detail-label">Parent</span><span class="detail-value">${bone.majorParentName}</span></div>
        <div class="detail-row"><span class="detail-label">Vị trí X</span><span class="detail-value">${bone.worldPosition.x.toFixed(4)}</span></div>
        <div class="detail-row"><span class="detail-label">Vị trí Y</span><span class="detail-value">${bone.worldPosition.y.toFixed(4)}</span></div>
        <div class="detail-row"><span class="detail-label">Vị trí Z</span><span class="detail-value">${bone.worldPosition.z.toFixed(4)}</span></div>
        <div class="detail-row"><span class="detail-label">Số con</span><span class="detail-value">${bone.childCount}</span></div>
    `;
}

// ===== Render Danh sách file trong ZIP =====
function renderZipList(zipResult) {
    const container = document.getElementById('zipFileList');
    const stats = document.getElementById('zipStats');

    stats.innerHTML = `
        <div class="detail-row"><span class="detail-label">Tổng file</span><span class="detail-value">${zipResult.totalFiles}</span></div>
        <div class="detail-row"><span class="detail-label">Dung lượng</span><span class="detail-value">${zipResult.totalSizeMB} MB</span></div>
        <div class="detail-row"><span class="detail-label">File 3D tìm thấy</span><span class="detail-value">${zipResult.assets3DCount}</span></div>
    `;

    container.innerHTML = zipResult.files.map(f => `
        <div class="file-item" style="${f.is3DAsset ? 'border-left: 3px solid #00d9ff;' : ''}">
            <div style="font-size:0.85rem; color:${f.is3DAsset ? '#00d9ff' : '#ccc'}; word-break:break-all;">
                ${f.is3DAsset ? '⭐ ' : '📄 '} ${f.path}
            </div>
            <div style="font-size:0.75rem; color:#666; margin-top:4px;">
                ${(f.size / 1024 / 1024).toFixed(2)} MB
            </div>
        </div>
    `).join('');

    // Gắn sự kiện click để load file khác trong ZIP
    container.querySelectorAll('.file-item').forEach((el, index) => {
        const fileInfo = zipResult.files[index];
        if (fileInfo.is3DAsset) {
            el.style.cursor = 'pointer';
            el.addEventListener('click', async () => {
                loading.classList.remove('hidden');
                try {
                    const blob = await currentZipParser.extractByPath(fileInfo.path);
                    clearScene();
                    await loadModelFromBlob(blob, fileInfo.ext);
                } catch (err) {
                    alert('Lỗi khi tải file: ' + err.message);
                } finally {
                    loading.classList.add('hidden');
                }
            });
        }
    });
}

// ===== Tab Logic =====
document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
        document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
        document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
        btn.classList.add('active');
        document.getElementById(btn.dataset.tab).classList.add('active');
    });
});

// ===== Nút Điều khiển =====
document.getElementById('toggleWireframe').addEventListener('click', (e) => {
    if (!loadedModel) return;
    const active = e.target.classList.toggle('active');
    loadedModel.traverse(o => {
        if (o.isMesh && o.material) {
            (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => m.wireframe = active);
        }
    });
});

document.getElementById('toggleSkeleton').addEventListener('click', (e) => {
    if (!skeletonHelper) return;
    skeletonHelper.visible = e.target.classList.toggle('active');
});

document.getElementById('resetCamera').addEventListener('click', () => {
    if (!loadedModel) return;
    const box = new THREE.Box3().setFromObject(loadedModel);
    const size = box.getSize(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z);
    camera.position.set(maxDim * 2, maxDim, maxDim * 2);
    controls.target.set(0, 0, 0);
    controls.update();
});

document.getElementById('exportJSON').addEventListener('click', () => {
    if (!currentBoneAnalysis) return alert('Chưa có dữ liệu!');
    const data = {
        stats: currentBoneAnalysis.stats,
        bones: currentBoneAnalysis.majorBones.map(b => ({
            name: b.name, parent: b.majorParentName, pos: b.worldPosition
        }))
    };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'skeleton-analysis.json';
    a.click();
});
