/**
 * Frontend Script Builder
 * Generates frontend runtime scripts for chart initialization
 */

class FrontendScriptBuilder {
    constructor(hexo) {
        this.hexo = hexo;
    }

    /**
     * Build the configuration script that injects chart data
     * @param {object} scriptData - Chart options data
     * @param {object} pagePlaces - Resolved place coordinates
     * @returns {string} HTML script tag
     */
    buildConfigScript(scriptData, pagePlaces) {
        const dataJson = JSON.stringify(scriptData);
        const placesJson = JSON.stringify(pagePlaces);

        return `
<script>
  window.HEXO_NEXT_CHARTS_DATA = window.HEXO_NEXT_CHARTS_DATA || {};
  Object.assign(window.HEXO_NEXT_CHARTS_DATA, ${dataJson});
  window.HEXO_NEXT_CHARTS_DATA.places = Object.assign(window.HEXO_NEXT_CHARTS_DATA.places || {}, ${placesJson});
</script>`;
    }

    /**
     * Build the loader script that initializes ECharts
     * @param {object} mapDataPaths - Map type to path mapping
     * @returns {string} HTML script tags
     */
    getEChartsUrl() {
        const userConfig = this.hexo.config?.next_charts?.echarts;
        if (userConfig?.cdn) {
            return userConfig.cdn;
        }
        return 'https://cdn.jsdelivr.net/npm/echarts@6.0.0/dist/echarts.min.js';
    }

    getMapCdnFallback() {
        const userConfig = this.hexo.config?.next_charts?.echarts;
        const defaultFallback = {
            'world': 'https://cdn.jsdelivr.net/npm/echarts/map/js/world.js',
            'china': 'https://cdn.jsdelivr.net/npm/echarts/map/js/china.js'
        };

        if (userConfig?.map_cdn) {
            return { ...defaultFallback, ...userConfig.map_cdn };
        }

        return defaultFallback;
    }

    buildLoaderScript(mapDataPaths) {
        const echartsUrlJson = JSON.stringify(this.getEChartsUrl());
        const cdnFallback = this.getMapCdnFallback();
        const mapDataPathsJson = JSON.stringify(mapDataPaths);
        const cdnFallbackJson = JSON.stringify(cdnFallback);

        return `
<script>
(function() {
    const echartsUrl = ${echartsUrlJson};
    const mapDataPaths = ${mapDataPathsJson};
    const charts = {};
    const loadedMaps = new Set();
    const loadingMaps = new Map();
    let echartsPromise = null;

    // CDN fallback for common maps
    const cdnFallback = ${cdnFallbackJson};

    function getTheme() {
        return document.documentElement.getAttribute('data-theme') ||
               (document.documentElement.classList.contains('dark-mode') ? 'dark' : 'light');
    }

    // Load ECharts on demand when the first chart nears the viewport
    function ensureEChartsLoaded() {
        if (typeof echarts !== 'undefined') return Promise.resolve(true);
        if (echartsPromise) return echartsPromise;

        echartsPromise = new Promise((resolve) => {
            const script = document.createElement('script');
            script.src = echartsUrl;
            script.onload = () => resolve(true);
            script.onerror = () => {
                echartsPromise = null;
                resolve(false);
            };
            document.head.appendChild(script);
        });
        return echartsPromise;
    }

    // Load map data (deduplicated for concurrent charts using the same map)
    function ensureMapLoaded(mapType, mapPath) {
        if (loadedMaps.has(mapType)) return Promise.resolve(true);
        if (loadingMaps.has(mapType)) return loadingMaps.get(mapType);

        const task = (async () => {
            // Handle composite maps
            if (mapPath && mapPath.composite) {
                await Promise.all(
                    Object.entries(mapPath.maps).map(([subType, subPath]) =>
                        ensureMapLoaded(subType, subPath)
                    )
                );
                loadedMaps.add(mapType);
                return true;
            }

            // Try local GeoJSON first
            if (mapPath && typeof mapPath === 'string') {
                try {
                    const response = await fetch(mapPath);
                    if (response.ok) {
                        const geoJson = await response.json();
                        echarts.registerMap(mapType, geoJson);
                        loadedMaps.add(mapType);
                        return true;
                    }
                } catch (e) {
                    // Fallback to CDN
                }
            }

            // Fallback to CDN
            if (cdnFallback[mapType]) {
                return new Promise((resolve) => {
                    const script = document.createElement('script');
                    script.src = cdnFallback[mapType];
                    script.onload = () => {
                        loadedMaps.add(mapType);
                        resolve(true);
                    };
                    script.onerror = () => resolve(false);
                    document.head.appendChild(script);
                });
            }

            return false;
        })().finally(() => loadingMaps.delete(mapType));

        loadingMaps.set(mapType, task);
        return task;
    }

    // Resolve coordinates from GeoJSON
    function resolveGeoCoordinates(name, mapName) {
        try {
            const geoData = echarts.getMap(mapName);
            if (!geoData || !geoData.geoJSON) return null;

            const features = geoData.geoJSON.features || [];

            // Try exact match
            let feature = features.find(f =>
                f.properties && (
                    f.properties.name === name ||
                    f.properties.NAME === name ||
                    f.properties.name_zh === name ||
                    f.properties.name_en === name
                )
            );

            // Try case-insensitive
            if (!feature) {
                const lowerName = name.toLowerCase();
                feature = features.find(f =>
                    f.properties && (
                        (f.properties.name || '').toLowerCase() === lowerName ||
                        (f.properties.NAME || '').toLowerCase() === lowerName ||
                        (f.properties.name_zh || '').toLowerCase() === lowerName ||
                        (f.properties.name_en || '').toLowerCase() === lowerName
                    )
                );
            }

            if (feature && feature.properties && feature.properties.cp) {
                return feature.properties.cp;
            }
        } catch (e) {
            // Ignore errors
        }
        return null;
    }

    // Get pre-resolved place coordinates
    function resolveInlinedPlace(key) {
        const places = window.HEXO_NEXT_CHARTS_DATA.places || {};
        return places[key] || null;
    }

    function getRequiredMaps(option) {
        if (!option.geo) return [];
        const geos = Array.isArray(option.geo) ? option.geo : [option.geo];
        return [...new Set(geos.map(g => g.map).filter(Boolean))];
    }

    // Render a single chart (loading ECharts and only its required map data on demand)
    async function renderChart(id) {
        const data = window.HEXO_NEXT_CHARTS_DATA || {};
        const option = data[id];
        if (!option) return;

        const loaded = await ensureEChartsLoaded();
        if (!loaded || typeof echarts === 'undefined') return;

        const requiredMaps = getRequiredMaps(option);
        const container = document.getElementById(id);
        let loadingChart = null;

        if (requiredMaps.length > 0 && requiredMaps.some(m => !loadedMaps.has(m)) && container) {
            loadingChart = charts[id] || echarts.init(container, getTheme() === 'dark' ? 'dark' : null);
            charts[id] = loadingChart;
            loadingChart.showLoading({
                text: '地图加载中...',
                color: '#ff5722',
                textColor: getTheme() === 'dark' ? '#ccc' : '#666',
                maskColor: 'rgba(0,0,0,0)'
            });
        }

        if (requiredMaps.length > 0) {
            await Promise.all(
                requiredMaps.map(mapType => ensureMapLoaded(mapType, mapDataPaths[mapType]))
            );
        }

        if (loadingChart) {
            loadingChart.hideLoading();
        }

        if (option.series) {
            resolveSeriesCoordinates(option);
        }

        const theme = getTheme();

        if (option.geo) {
            processGeoOptions(option, theme);
        }

        createChartInstance(id, option, theme);
    }

    // Lazily initialize all charts when they approach the viewport
    function initCharts() {
        const data = window.HEXO_NEXT_CHARTS_DATA || {};
        const chartIds = Object.keys(data).filter(id => id !== 'places');
        if (chartIds.length === 0) return;

        if ('IntersectionObserver' in window) {
            const io = new IntersectionObserver((entries) => {
                entries.forEach((entry) => {
                    if (entry.isIntersecting) {
                        const id = entry.target.id;
                        io.unobserve(entry.target);
                        renderChart(id);
                    }
                });
            }, { rootMargin: '200px' });

            chartIds.forEach((id) => {
                const container = document.getElementById(id);
                if (container) io.observe(container);
            });
        } else {
            chartIds.forEach(renderChart);
        }
    }

    function escapeHtml(str) {
        return String(str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    function pointInRing(pt, ring) {
        if (!Array.isArray(ring) || ring.length < 3 || !Array.isArray(ring[0]) || typeof ring[0][0] !== 'number') {
            return false;
        }
        let inside = false;
        const x = pt[0], y = pt[1];
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
            const xi = ring[i][0], yi = ring[i][1];
            const xj = ring[j][0], yj = ring[j][1];
            const intersect = ((yi > y) !== (yj > y)) &&
                (x < ((xj - xi) * (y - yi)) / (yj - yi) + xi);
            if (intersect) inside = !inside;
        }
        return inside;
    }

    function findRegionByCoords(coords, mapName) {
        try {
            const geoData = echarts.getMap(mapName);
            const features = geoData?.geoJSON?.features || [];
            for (const f of features) {
                const name = f.properties?.name;
                if (!name || name === 'China_Border' || !f.geometry) continue;
                const { type, coordinates } = f.geometry;
                if (type === 'Polygon' && pointInRing(coords, coordinates[0])) return name;
                if (type === 'MultiPolygon' && coordinates.some(poly => pointInRing(coords, poly[0]))) return name;
            }
        } catch (e) {
            // Ignore errors
        }
        return null;
    }

    const GEO_THEME = {
        light: {
            areaColor: '#f3f3f3',
            borderColor: '#ccc',
            labelColor: '#666',
            chinaBorderColor: '#333',
            regionColor: 'rgba(255, 152, 0, 0.22)'
        },
        dark: {
            areaColor: '#2c2f36',
            borderColor: '#4a4f59',
            labelColor: '#9aa0a6',
            chinaBorderColor: '#b0b7c3',
            regionColor: 'rgba(255, 152, 0, 0.35)'
        }
    };

    // Process geo-specific options (theme palette + China border + visited region highlights)
    function processGeoOptions(option, theme) {
        const palette = theme === 'dark' ? GEO_THEME.dark : GEO_THEME.light;
        const geos = Array.isArray(option.geo) ? option.geo : [option.geo];
        geos.forEach(g => {
            g.itemStyle = g.itemStyle || {};
            if (!g.itemStyle.areaColor || g.itemStyle.areaColor === GEO_THEME.light.areaColor || g.itemStyle.areaColor === GEO_THEME.dark.areaColor) {
                g.itemStyle.areaColor = palette.areaColor;
            }
            if (!g.itemStyle.borderColor || g.itemStyle.borderColor === GEO_THEME.light.borderColor || g.itemStyle.borderColor === GEO_THEME.dark.borderColor) {
                g.itemStyle.borderColor = palette.borderColor;
            }

            g.label = g.label || {};
            if (!g.label.color || g.label.color === GEO_THEME.light.labelColor || g.label.color === GEO_THEME.dark.labelColor) {
                g.label.color = palette.labelColor;
            }

            g.regions = g.regions || [];

            if (g.map === 'world-cn') {
                const chinaBorder = g.regions.find(r => r.name === 'China_Border');
                if (chinaBorder) {
                    chinaBorder.itemStyle = chinaBorder.itemStyle || {};
                    chinaBorder.itemStyle.borderColor = palette.chinaBorderColor;
                } else {
                    g.regions.push({
                        name: 'China_Border',
                        itemStyle: {
                            areaColor: 'rgba(0,0,0,0)',
                            borderColor: palette.chinaBorderColor,
                            borderWidth: 1.0,
                            zIndex: 100
                        },
                        label: { show: false },
                        silent: true,
                        emphasis: { disabled: true },
                        select: { disabled: true },
                        tooltip: { show: false }
                    });
                }
            }

            if (g._highlightRegions && option.series) {
                const visited = new Set();
                option.series.forEach(s => {
                    if (s.coordinateSystem !== 'geo' || !Array.isArray(s.data)) return;
                    if (s.type !== 'scatter' && s.type !== 'effectScatter') return;
                    s.data.forEach(pt => {
                        if (pt._region) {
                            visited.add(pt._region);
                        } else if (Array.isArray(pt.value) && pt.value.length >= 2) {
                            const found = findRegionByCoords([pt.value[0], pt.value[1]], g.map);
                            if (found) visited.add(found);
                        }
                    });
                });

                const isDefaultRegionColor = !g._regionColor ||
                    g._regionColor === GEO_THEME.light.regionColor ||
                    g._regionColor === GEO_THEME.dark.regionColor;
                const areaColor = isDefaultRegionColor ? palette.regionColor : g._regionColor;

                visited.forEach(name => {
                    const existing = g.regions.find(r => r.name === name);
                    if (existing) {
                        if (existing._isVisitedHighlight) {
                            existing.itemStyle = { ...existing.itemStyle, areaColor };
                        }
                        return;
                    }
                    g.regions.push({ name, _isVisitedHighlight: true, itemStyle: { areaColor } });
                });
            }
        });
    }

    function lookupCoords(code, name, mapName) {
        return resolveInlinedPlace(code) ||
            resolveInlinedPlace(name) ||
            resolveGeoCoordinates(name, mapName) ||
            resolveGeoCoordinates(code, mapName);
    }

    // Resolve coordinates in series data (points and route lines)
    function resolveSeriesCoordinates(option) {
        const mapName = Array.isArray(option.geo)
            ? option.geo[0].map
            : (option.geo ? option.geo.map : 'world');

        option.series.forEach(series => {
            if (!series.data || series.coordinateSystem !== 'geo') return;

            if (series.type === 'lines') {
                series.data = series.data.filter(route => {
                    if (!route._needsRouteLookup) return true;
                    const fromCoords = lookupCoords(route._fromCode, route.fromName, mapName);
                    const toCoords = lookupCoords(route._toCode, route.toName, mapName);
                    if (fromCoords && toCoords) {
                        route.coords = [fromCoords, toCoords];
                        delete route._needsRouteLookup;
                        return true;
                    }
                    return false;
                });
                return;
            }

            series.data = series.data.filter(point => {
                if (!point._needsGeoLookup) return true;

                const coords = lookupCoords(point._code, point.name, mapName);
                if (coords) {
                    point.value[0] = coords[0];
                    point.value[1] = coords[1];
                    if (point._label) {
                        point.name = point._label;
                    }
                    delete point._needsGeoLookup;
                    delete point._label;
                    return true;
                }

                return false;
            });
        });
    }

    function attachMapTooltipAndClick(chart, option) {
        if (!option.geo) return;

        if (option.tooltip && typeof option.tooltip.formatter !== 'function') {
            option.tooltip.formatter = (params) => {
                const d = params.data || {};
                if (params.seriesType === 'lines' && d.fromName && d.toName) {
                    return escapeHtml(d.fromName) + ' → ' + escapeHtml(d.toName);
                }
                const lines = ['<strong>' + escapeHtml(params.name || '') + '</strong>'];
                if (d.date) lines.push('<span style="color:#999">' + escapeHtml(d.date) + '</span>');
                if (d.desc) lines.push(escapeHtml(d.desc));
                if (d.url) lines.push('<span style="color:#409eff">点击查看游记 ↗</span>');
                return lines.join('<br/>');
            };
        }

        chart.on('click', (params) => {
            const url = params.data && params.data.url;
            if (!url || typeof url !== 'string') return;
            // Allow only relative paths or http(s) URLs to prevent javascript: XSS
            if (url.startsWith('/')) {
                window.location.href = url;
            } else if (/^https?:\\/\\//i.test(url)) {
                window.open(url, '_blank', 'noopener,noreferrer');
            }
        });
    }

    // Create and configure a chart instance
    function createChartInstance(id, option, theme) {
        const container = document.getElementById(id);
        if (!container) return;

        if (charts[id]) {
            charts[id].dispose();
        }

        const chart = echarts.init(container, theme === 'dark' ? 'dark' : null);
        attachMapTooltipAndClick(chart, option);
        chart.setOption(option);
        charts[id] = chart;

        // Setup zoom scaling for scatter points
        setupZoomScaling(chart, option);
    }

    let resizeTimer = null;
    window.addEventListener('resize', () => {
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(() => {
            Object.values(charts).forEach(chart => chart.resize());
        }, 150);
    });

    // Setup zoom scaling for symbol sizes
    function setupZoomScaling(chart, option) {
        const getInitialZoom = (opt) => {
            if (!opt.geo) return 1;
            return Array.isArray(opt.geo)
                ? (opt.geo[0].zoom || 1)
                : (opt.geo.zoom || 1);
        };

        const initialZoom = getInitialZoom(option);

        const updateSymbolSizes = () => {
            const currentOption = chart.getOption();
            if (!currentOption.geo || !currentOption.geo[0]) return;

            const currentZoom = currentOption.geo[0].zoom;
            const scale = currentZoom / initialZoom;

            const newSeries = currentOption.series.map((s, idx) => {
                const originalSeries = option.series[idx];
                if (!originalSeries ||
                    (s.type !== 'scatter' && s.type !== 'effectScatter')) {
                    return s;
                }

                const baseSize = originalSeries.symbolSize || 4;
                return {
                    ...s,
                    symbolSize: Math.max(2, baseSize * Math.sqrt(scale))
                };
            });

            chart.setOption({ series: newSeries });
        };

        chart.on('georoam', updateSymbolSizes);
        chart.on('restore', () => setTimeout(updateSymbolSizes, 100));
    }

    // Observe theme changes (only re-render already-initialized charts on real theme change)
    let currentTheme = getTheme();
    const observer = new MutationObserver(() => {
        const nextTheme = getTheme();
        if (nextTheme === currentTheme) return;
        currentTheme = nextTheme;
        Object.keys(charts).forEach(renderChart);
    });

    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class'] });

    // Initialize once DOM is ready
    if (document.readyState !== 'loading') {
        initCharts();
    } else {
        document.addEventListener('DOMContentLoaded', initCharts);
    }
})();
</script>`;
    }

    /**
     * Build complete frontend scripts
     * @param {object} scriptData - Chart options data
     * @param {object} pagePlaces - Resolved place coordinates
     * @param {object} mapDataPaths - Map type to path mapping
     * @returns {string} Complete HTML scripts
     */
    build(scriptData, pagePlaces, mapDataPaths) {
        const configScript = this.buildConfigScript(scriptData, pagePlaces);
        const loaderScript = this.buildLoaderScript(mapDataPaths);

        return configScript + loaderScript;
    }
}

module.exports = FrontendScriptBuilder;
