const fs = require('fs');

const KEEP_PROPERTIES = ['name', 'NAME', 'name_zh', 'name_en', 'cp', 'childNum'];

function roundCoord(val, factor) {
    return Math.round(val * factor) / factor;
}

function perpDistSq(p, a, b) {
    let dx = b[0] - a[0];
    let dy = b[1] - a[1];
    if (dx !== 0 || dy !== 0) {
        const t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy);
        if (t > 1) {
            dx = p[0] - b[0];
            dy = p[1] - b[1];
        } else if (t > 0) {
            dx = p[0] - (a[0] + dx * t);
            dy = p[1] - (a[1] + dy * t);
        } else {
            dx = p[0] - a[0];
            dy = p[1] - a[1];
        }
    } else {
        dx = p[0] - a[0];
        dy = p[1] - a[1];
    }
    return dx * dx + dy * dy;
}

// Iterative Douglas-Peucker avoids call-stack overflow on high-detail DataV polygons
function douglasPeucker(points, tolSq) {
    const len = points.length;
    if (len <= 2) return points;

    const keep = new Uint8Array(len);
    keep[0] = 1;
    keep[len - 1] = 1;

    const stack = [[0, len - 1]];
    while (stack.length > 0) {
        const [first, last] = stack.pop();
        let maxDist = 0;
        let index = 0;

        for (let i = first + 1; i < last; i++) {
            const dist = perpDistSq(points[i], points[first], points[last]);
            if (dist > maxDist) {
                maxDist = dist;
                index = i;
            }
        }

        if (maxDist > tolSq && index > first) {
            keep[index] = 1;
            stack.push([first, index], [index, last]);
        }
    }

    const result = [];
    for (let i = 0; i < len; i++) {
        if (keep[i]) result.push(points[i]);
    }
    return result;
}

function simplifyRing(ring, tolSq, factor) {
    if (!Array.isArray(ring) || ring.length === 0 || !Array.isArray(ring[0]) || typeof ring[0][0] !== 'number') {
        return ring;
    }

    const roundPoint = (pt) => [roundCoord(pt[0], factor), roundCoord(pt[1], factor)];
    if (ring.length <= 4) {
        return ring.map(roundPoint);
    }

    const first = ring[0];
    const last = ring[ring.length - 1];
    const isClosed = first[0] === last[0] && first[1] === last[1];
    const openChain = isClosed ? ring.slice(0, -1) : ring;
    const simplified = douglasPeucker(openChain, tolSq);

    const rounded = [];
    for (let i = 0; i < simplified.length; i++) {
        const pt = roundPoint(simplified[i]);
        const prev = rounded[rounded.length - 1];
        if (!prev || prev[0] !== pt[0] || prev[1] !== pt[1]) {
            rounded.push(pt);
        }
    }

    if (isClosed && rounded.length > 0) {
        const rFirst = rounded[0];
        const rLast = rounded[rounded.length - 1];
        if (rFirst[0] !== rLast[0] || rFirst[1] !== rLast[1]) {
            rounded.push([rFirst[0], rFirst[1]]);
        }
    }

    // Preserve valid polygons for tiny islands/countries
    if (isClosed && rounded.length < 4) {
        return ring.map(roundPoint);
    }

    return rounded;
}

function pruneProperties(props, factor) {
    if (!props || typeof props !== 'object') return {};
    const pruned = {};
    for (const key of KEEP_PROPERTIES) {
        if (props[key] !== undefined) {
            if (key === 'cp' && Array.isArray(props.cp) && props.cp.length >= 2 && typeof props.cp[0] === 'number') {
                pruned.cp = [roundCoord(props.cp[0], factor), roundCoord(props.cp[1], factor)];
            } else {
                pruned[key] = props[key];
            }
        }
    }
    return pruned;
}

function simplifyGeoJson(geoJson, tolerance = 0.02, precision = 2) {
    if (!geoJson || !Array.isArray(geoJson.features)) {
        return geoJson;
    }

    const factor = Math.pow(10, precision);
    const tolSq = tolerance * tolerance;
    const isEncoded = Boolean(geoJson.UTF8Encoding);

    const features = geoJson.features.map(feature => {
        const next = {
            ...feature,
            properties: pruneProperties(feature.properties, factor)
        };

        if (!isEncoded && feature.geometry && Array.isArray(feature.geometry.coordinates)) {
            const { type, coordinates } = feature.geometry;
            if (type === 'Polygon') {
                next.geometry = {
                    type,
                    coordinates: coordinates.map(ring => simplifyRing(ring, tolSq, factor))
                };
            } else if (type === 'MultiPolygon') {
                next.geometry = {
                    type,
                    coordinates: coordinates.map(poly => poly.map(ring => simplifyRing(ring, tolSq, factor)))
                };
            }
        }

        return next;
    });

    return { ...geoJson, features };
}

class MapProcessor {

    constructor(hexo) {
        this.hexo = hexo;
        this.log = hexo.log;
    }

    /**
     * Simplify and prune a GeoJSON file in place to reduce payload size
     * @param {string} filePath Path to GeoJSON file
     */
    optimizeFile(filePath) {
        try {
            const raw = fs.readFileSync(filePath, 'utf8');
            const data = JSON.parse(raw);
            if (!data || !Array.isArray(data.features)) return false;

            const optimized = JSON.stringify(simplifyGeoJson(data));
            fs.writeFileSync(filePath, optimized);

            const beforeKB = (Buffer.byteLength(raw, 'utf8') / 1024).toFixed(1);
            const afterKB = (Buffer.byteLength(optimized, 'utf8') / 1024).toFixed(1);
            this.log.info(`[Charts] Optimized ${filePath}: ${beforeKB}KB -> ${afterKB}KB`);
            return true;
        } catch (err) {
            this.log.warn(`[Charts] Skipped GeoJSON optimization for ${filePath}: ${err.message}`);
            return false;
        }
    }

    /**
     * Merge China provinces into World map
     * @param {string} worldPath Path to world.json
     * @param {string} chinaPath Path to china.json
     * @param {string} chinaContourPath Path to china-contour.json
     * @param {string} outputPath Path to save world_cn.json
     */
    async merge(worldPath, chinaPath, chinaContourPath, outputPath) {
        try {
            this.log.info('[Charts] Merging world map with China provinces (AliYun Standard GeoJSON)...');

            // 1. Read source files
            const worldData = JSON.parse(fs.readFileSync(worldPath, 'utf8'));
            const chinaData = JSON.parse(fs.readFileSync(chinaPath, 'utf8'));
            let chinaContourData = null;
            if (chinaContourPath && fs.existsSync(chinaContourPath)) {
                chinaContourData = JSON.parse(fs.readFileSync(chinaContourPath, 'utf8'));
            }

            // 2. Validate GeoJSON structure
            if (!worldData.features || !chinaData.features) {
                throw new Error('Invalid GeoJSON format: missing features array');
            }

            // 3. Filter out China from world map
            const chinaNames = new Set([
                'China',
                "People's Republic of China",
                'CN',
                'CHN'
            ]);

            const originalFeatureCount = worldData.features.length;

            worldData.features = worldData.features.filter(feature => {
                const name = feature.properties.name;
                const id = feature.id || feature.properties.id;
                if (chinaNames.has(name) || chinaNames.has(id)) {
                    return false;
                }
                return true;
            });

            if (worldData.features.length === originalFeatureCount) {
                this.log.warn('[Charts] Warning: "China" feature not found in world map (or already removed). Proceeding.');
            }

            // 4. Inject China provinces (Standard GeoJSON, no decoding needed)
            const provinceFeatures = chinaData.features.map(f => {
                f.properties = f.properties || {};
                f.properties._is_province = true;
                return f;
            });

            worldData.features = worldData.features.concat(provinceFeatures);

            // 4.5 Inject China Contour if available (Standard GeoJSON, no decoding needed)
            if (chinaContourData && chinaContourData.features) {
                const contourFeatures = chinaContourData.features.map(f => {
                    f.properties = f.properties || {};
                    f.properties.name = 'China_Border'; // Special name for styling
                    f.properties._is_contour = true;
                    return f;
                });
                worldData.features = worldData.features.concat(contourFeatures);
            }

            // 5. Write simplified output
            fs.writeFileSync(outputPath, JSON.stringify(simplifyGeoJson(worldData)));

            this.log.info(`[Charts] Map merged successfully. Output: ${outputPath}`);
            return true;

        } catch (err) {
            this.log.error(`[Charts] Map merge failed: ${err.message}`);
            return false;
        }
    }
}

MapProcessor.simplifyGeoJson = simplifyGeoJson;

module.exports = MapProcessor;
