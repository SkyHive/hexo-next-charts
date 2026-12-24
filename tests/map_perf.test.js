const fs = require('fs');
const os = require('os');
const path = require('path');
const MapProcessor = require('../lib/map_processor');
const FrontendScriptBuilder = require('../lib/frontend_script_builder');
const mapTransformer = require('../lib/charts/map');
const calendarTransformer = require('../lib/charts/calendar');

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
        expect(html).toContain('showLoading');
        expect(html).toContain('findRegionByCoords');
        expect(html).toContain('attachMapTooltipAndClick');
        expect(html).toContain('clearTimeout(resizeTimer)');
        expect(html).toContain('if (nextTheme === currentTheme) return;');
        expect(html).toContain('GEO_THEME');
        expect(html).toContain('processGeoOptions(option, theme)');

        const match = html.match(/<script>\n([\s\S]*?)<\/script>/);
        expect(match).not.toBeNull();
        expect(() => new Function(match[1])).not.toThrow();
    });

    test('BaseTransformer.buildTitle omits invalid CSS inherit color so ECharts theme controls title color', () => {
        const option = mapTransformer([{ name: 'Shanghai' }], { title: '我的足迹' });
        expect(option.title.text).toBe('我的足迹');
        expect(option.title.textStyle.color).toBeUndefined();
    });

    test('MapTransformer supports routes, rich point metadata, and region highlight toggle', () => {
        const option = mapTransformer([
            { name: 'Shanghai', date: '2026-05-01', desc: '出发', url: '/posts/shanghai/', region: '上海市' },
            { name: 'Tokyo', date: '2026-05-02', url: 'https://example.com/tokyo' },
            { from: 'Beijing', to: 'London' }
        ], { showRoutes: 'true', highlightRegions: 'false' });

        expect(option.geo._highlightRegions).toBe(false);
        const point = option.series[0].data[0];
        expect(point.date).toBe('2026-05-01');
        expect(point.desc).toBe('出发');
        expect(point.url).toBe('/posts/shanghai/');
        expect(point._region).toBe('上海市');

        const linesSeries = option.series.find(s => s.type === 'lines');
        expect(linesSeries).not.toBeNull();
        expect(linesSeries.data.length).toBe(2);
        expect(linesSeries.data[0].fromName).toBe('Beijing');
        expect(linesSeries.data[1].fromName).toBe('Shanghai');
        expect(linesSeries.data[1].toName).toBe('Tokyo');
    });

    test('CalendarTransformer handles object, tuple, and map formats', () => {
        const opt1 = calendarTransformer([
            { date: '2026-01-01', value: 2 },
            { date: '2026-06-15', value: 5 }
        ], { title: '写作打卡' });
        expect(opt1.calendar.range).toBe('2026');
        expect(opt1.visualMap.max).toBe(5);
        expect(opt1.series[0].type).toBe('heatmap');
        expect(opt1.series[0].data.length).toBe(2);

        const opt2 = calendarTransformer({ '2025-03-01': 3, '2025-03-02': 1 });
        expect(opt2.calendar.range).toBe('2025');
        expect(opt2.series[0].data.length).toBe(2);
    });
});
