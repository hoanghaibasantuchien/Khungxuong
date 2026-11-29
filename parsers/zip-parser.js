/**
 * ZipParser - Đọc file nén (.zip, .obb) và trích xuất file 3D
 */
class ZipParser {
    constructor() {
        this.zip = null;
        this.fileList = [];
    }

    async analyze(file) {
        try {
            this.zip = await JSZip.loadAsync(file);
            const files = [];
            let totalSize = 0;
            const fileTypes = {};

            this.zip.forEach((relativePath, zipEntry) => {
                if (zipEntry.dir) return;
                const ext = this._getExtension(relativePath);
                const size = zipEntry._data ? zipEntry._data.uncompressedSize : 0;
                totalSize += size;
                fileTypes[ext] = (fileTypes[ext] || 0) + 1;
                files.push({
                    path: relativePath,
                    name: relativePath.split('/').pop(),
                    ext: ext,
                    size: size,
                    is3DAsset: this._is3DFile(ext, relativePath),
                    zipEntry: zipEntry
                });
            });

            files.sort((a, b) => (b.is3DAsset - a.is3DAsset) || (b.size - a.size));
            this.fileList = files;

            const first3DFile = files.find(f => f.is3DAsset);
            let extractedBlob = null;

            if (first3DFile) {
                extractedBlob = await first3DFile.zipEntry.async('blob');
            }

            return {
                fileName: file.name,
                totalFiles: files.length,
                totalSizeMB: +(totalSize / 1024 / 1024).toFixed(2),
                fileTypes: fileTypes,
                files: files,
                assets3DCount: files.filter(f => f.is3DAsset).length,
                first3DFile: first3DFile,
                extractedBlob: extractedBlob
            };
        } catch (err) {
            throw new Error('Lỗi đọc ZIP: ' + err.message);
        }
    }

    async extractByPath(path) {
        const fileInfo = this.fileList.find(f => f.path === path);
        if (!fileInfo) throw new Error('File không tồn tại');
        return await fileInfo.zipEntry.async('blob');
    }

    _getExtension(path) {
        const parts = path.split('.');
        return parts.length < 2 ? 'unknown' : parts.pop().toLowerCase();
    }

    _is3DFile(ext, path) {
        const exts = ['fbx', 'gltf', 'glb', 'obj', 'dae', 'assetbundle', 'bundle', 'unity3d'];
        if (exts.includes(ext)) return true;
        const name = path.toLowerCase();
        return name.includes('character') || name.includes('model') || name.includes('skeleton');
    }
}
window.ZipParser = ZipParser;
