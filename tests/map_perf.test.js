const fs = require('fs');
const os = require('os');
const path = require('path');
const MapProcessor = require('../lib/map_processor');
const FrontendScriptBuilder = require('../lib/frontend_script_builder');

const mockHexo = {
    log: { info: () => {}, warn: () => {}, error: () => {} },
    config: {}
};

describe('Map performance optimizations', () => {
    test('simplifyGeoJson reduces dense vertices, rounds coords, and prunes properties', () => {
        const denseRing = [];
        for (let i = 0; i <= 50; i++) denseRing.push([i * 0.2, 0.000123 * (i % 2)]);
        denseRing.push([10.123456, 10.654321], [0.000111, 10.999999], [0, 0]);

        const input = {
            type: 'FeatureCollection',
            features: [
                {
                    type: 'Feature',
                    properties: {
                        name: 'TestLand',
                        adcode: 100000,
                        acroutes: [100000],
                        cp: [5.123456, 5.654321]
                    },
                    geometry: { type: 'Polygon', coordinates: [denseRing] }
                }
            ]
        };

        const out = MapProcessor.simplifyGeoJson(input);
        const feat = out.features[0];
        const ring = feat.geometry.coordinates[0];

        expect(ring.length).toBeLessThan(10);
        expect(ring.length).toBeGreaterThanOrEqual(4);
        expect(ring[0]).toEqual(ring[ring.length - 1]);
        expect(feat.properties).toEqual({ name: 'TestLand', cp: [5.12, 5.65] });
    });

    test('simplifyGeoJson preserves tiny islands and UTF8Encoding coordinates', () => {
        const tinyIsland = [[103.81, 1.35], [103.82, 1.35], [103.82, 1.36], [103.81, 1.35]];
        const tinyOut = MapProcessor.simplifyGeoJson({
            type: 'FeatureCollection',
            features: [{
                type: 'Feature',
                properties: { name: 'Singapore' },
                geometry: { type: 'Polygon', coordinates: [tinyIsland] }
            }]
        });
        expect(tinyOut.features[0].geometry.coordinates[0].length).toBe(4);

        const encodedOut = MapProcessor.simplifyGeoJson({
            type: 'FeatureCollection',
            UTF8Encoding: true,
            features: [{
                type: 'Feature',
                properties: { name: 'World', extra: 'drop' },
                geometry: { type: 'Polygon', coordinates: ['@@encoded@@'], encodeOffsets: [[0, 0]] }
            }]
        });
        expect(encodedOut.features[0].geometry.coordinates).toEqual(['@@encoded@@']);
        expect(encodedOut.features[0].properties).toEqual({ name: 'World' });
    });

    test('optimizeFile shrinks GeoJSON in place and skips non-GeoJSON', () => {
        const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hnc-perf-'));
        const geoPath = path.join(tmpDir, 'map.json');
        const placesPath = path.join(tmpDir, 'places.json');

        const rawGeo = JSON.stringify({
            type: 'FeatureCollection',
            features: [{
                type: 'Feature',
                properties: { name: 'A', adcode: 1, level: 'province', parent: { adcode: 0 } },
                geometry: {
                    type: 'Polygon',
                    coordinates: [[[0.123456, 0.123456], [5.123456, 0.123456], [10.123456, 0.123456], [10.123456, 10.123456], [0.123456, 0.123456]]]
                }
            }]
        }, null, 2);
        fs.writeFileSync(geoPath, rawGeo);
        fs.writeFileSync(placesPath, JSON.stringify({ store: { shanghai: [121.47, 31.23] } }));

        const processor = new MapProcessor(mockHexo);
        expect(processor.optimizeFile(geoPath)).toBe(true);
        expect(fs.readFileSync(geoPath, 'utf8').length).toBeLessThan(rawGeo.length);
        expect(processor.optimizeFile(placesPath)).toBe(false);

        fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    test('FrontendScriptBuilder lazy-loads ECharts and charts via IntersectionObserver with debounced resize', () => {
        const builder = new FrontendScriptBuilder(mockHexo);
        const html = builder.buildLoaderScript({ world: '/assets/charts/maps/world.json' });

        expect(html).not.toContain('<script src=');
        expect(html).not.toContain('<script defer src=');
        expect(html).toContain('ensureEChartsLoaded');
        expect(html).toContain('IntersectionObserver');
        expect(html).toContain('loadingMaps');
        expect(html).toContain('clearTimeout(resizeTimer)');
        expect(html).toContain('if (nextTheme === currentTheme) return;');

        const match = html.match(/<script>\n([\s\S]*?)<\/script>/);
        expect(match).not.toBeNull();
        expect(() => new Function(match[1])).not.toThrow();
    });
});
