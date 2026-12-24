/**
 * Map Chart Transformer
 * Renders location data on geographic maps
 * Coordinates are automatically resolved from ECharts geo data in the frontend
 */

const BaseTransformer = require('./base');

const toBool = (val, fallback) => {
    if (val === undefined || val === null) return fallback;
    if (typeof val === 'boolean') return val;
    if (val === 'true') return true;
    if (val === 'false') return false;
    return Boolean(val);
};

class MapTransformer extends BaseTransformer {
    /**
     * Get default configuration for map charts
     * @returns {object}
     */
    getDefaultConfig() {
        return {
            backgroundColor: 'transparent',
            map: 'world',
            center: null, // Will be set based on map type
            zoom: null,   // Will be set based on map type
            symbolSize: 6,
            color: '#ff5722',
            highlightRegions: true,
            regionColor: 'rgba(255, 152, 0, 0.22)',
            showRoutes: false,
            routeColor: '#ff7043'
        };
    }

    /**
     * Validate input data
     * @param {*} data - Input data
     * @returns {object}
     */
    validate(data) {
        if (!Array.isArray(data)) {
            return { valid: false, error: 'Map data must be an array' };
        }
        return { valid: true };
    }

    /**
     * Transform data to ECharts option
     * @param {Array} data - Array of location data
     * @returns {object} ECharts option
     */
    transform(data) {
        const validation = this.validate(data);
        if (!validation.valid) {
            return {};
        }

        const config = this.mergeConfig(this.config);
        const mapType = config.map || 'world';

        // Process data points and explicit routes
        const { normalPoints, effectPoints, orderedPoints, routes } = this.processDataPoints(data, config);

        // Build base option
        const option = {
            backgroundColor: config.backgroundColor,
            tooltip: this.buildTooltip('item'),
            toolbox: this.buildToolbox(),
            graphic: this.buildGraphic([{
                type: 'text',
                left: '10',
                bottom: '10',
                z: 100,
                style: {
                    text: '💡 鼠标滚轮缩放，拖拽移动',
                    font: '12px sans-serif',
                    fill: '#888'
                }
            }])
        };

        // Add geo configuration
        option.geo = this.buildGeoConfig(mapType, config);

        // Add series
        option.series = this.buildSeriesConfig(normalPoints, effectPoints, routes, orderedPoints, config);

        // Add title if provided
        const title = this.buildTitle(config.title);
        if (title) {
            option.title = title;
        }

        // Allow user config to override everything
        return this.merger.merge(option, config.option || {});
    }

    /**
     * Process data points into normal, effect, and route items
     * @param {Array} data - Input data
     * @param {object} config - Merged config
     * @returns {object} Processed points and routes
     */
    processDataPoints(data, config = {}) {
        const normalPoints = [];
        const effectPoints = [];
        const orderedPoints = [];
        const routes = [];

        data.forEach(item => {
            if (item && typeof item === 'object' && item.from && item.to) {
                routes.push(this.parseRouteItem(item));
                return;
            }

            const point = this.parseDataItem(item);
            orderedPoints.push(point);

            if (point.isEffect) {
                effectPoints.push(point);
            } else {
                normalPoints.push(point);
            }
        });

        if (toBool(config.showRoutes, false) && orderedPoints.length >= 2) {
            for (let i = 0; i < orderedPoints.length - 1; i++) {
                const a = orderedPoints[i];
                const b = orderedPoints[i + 1];
                routes.push({
                    fromName: a._label || a.name,
                    toName: b._label || b.name,
                    _fromCode: a._code,
                    _toCode: b._code,
                    coords: [
                        a._needsGeoLookup ? [0, 0] : [a.value[0], a.value[1]],
                        b._needsGeoLookup ? [0, 0] : [b.value[0], b.value[1]]
                    ],
                    _needsRouteLookup: a._needsGeoLookup || b._needsGeoLookup
                });
            }
        }

        return { normalPoints, effectPoints, orderedPoints, routes };
    }

    /**
     * Parse an explicit { from, to } route item
     * @param {object} item
     * @returns {object}
     */
    parseRouteItem(item) {
        const from = String(item.from).trim();
        const to = String(item.to).trim();
        const hasCoords = Array.isArray(item.fromCoords) && Array.isArray(item.toCoords);
        return {
            fromName: item.fromLabel || from,
            toName: item.toLabel || to,
            _fromCode: from,
            _toCode: to,
            coords: hasCoords ? [item.fromCoords, item.toCoords] : [[0, 0], [0, 0]],
            _needsRouteLookup: !hasCoords
        };
    }

    /**
     * Parse a single data item
     * @param {*} item - Data item
     * @returns {object} Parsed point
     */
    parseDataItem(item) {
        let name, coords, isEffect = false, val = 10;
        let date, desc, url, region;

        if (typeof item === 'string') {
            name = item.trim();
            coords = null;
        } else {
            name = item.label || item.name || item.code || 'Unknown';
            if (name) name = name.trim();
            coords = item.coords;
            isEffect = item.active || item.effect;
            val = item.value || 10;
            date = item.date;
            desc = item.desc;
            url = item.url;
            region = item.region;
        }

        const code = (typeof item === 'object' ? (item.code || item.name) : item).trim();

        const point = {
            name,
            _code: code,
            _label: (typeof item === 'object' && item.label) ? item.label : undefined,
            value: coords ? [...coords, val] : [0, 0, val],
            _needsGeoLookup: !coords,
            isEffect
        };

        if (date) point.date = String(date);
        if (desc) point.desc = String(desc);
        if (url) point.url = String(url);
        if (region) point._region = String(region);

        return point;
    }

    /**
     * Build geo configuration
     * @param {string} mapType - Map type
     * @param {object} config - Configuration
     * @returns {object}
     */
    buildGeoConfig(mapType, config) {
        const isChina = mapType === 'china';

        return {
            map: mapType,
            roam: true,
            center: config.center || (isChina ? [105, 35] : [110, 25]),
            zoom: config.zoom || (isChina ? 1.2 : 3.5),
            _highlightRegions: toBool(config.highlightRegions, true),
            _regionColor: config.regionColor || 'rgba(255, 152, 0, 0.22)',
            label: {
                show: true,
                color: '#666',
                fontSize: 10
            },
            itemStyle: {
                areaColor: '#f3f3f3',
                borderColor: '#ccc',
                borderWidth: 0.5
            },
            emphasis: {
                itemStyle: {
                    areaColor: 'rgba(255, 152, 0, 0.5)',
                    borderColor: '#ff9800',
                    borderWidth: 1
                },
                label: {
                    show: true,
                    color: '#fff',
                    fontSize: 12,
                    fontWeight: 'bold'
                }
            }
        };
    }

    /**
     * Check if jitter should be enabled based on data density
     * @param {Array} normalPoints - Normal scatter points
     * @param {Array} effectPoints - Effect scatter points
     * @returns {boolean}
     */
    shouldEnableJitter(normalPoints, effectPoints) {
        const totalPoints = normalPoints.length + effectPoints.length;
        // Enable jitter when there are many points that might overlap
        return totalPoints >= 8;
    }

    /**
     * Build series configuration
     * @param {Array} normalPoints - Normal scatter points
     * @param {Array} effectPoints - Effect scatter points
     * @param {Array} routes - Route line items
     * @param {Array} _orderedPoints - Ordered points
     * @param {object} config - Configuration
     * @returns {Array}
     */
    buildSeriesConfig(normalPoints, effectPoints, routes, _orderedPoints, config) {
        const baseSize = config.symbolSize || 6;
        const color = config.color || '#ff5722';
        const enableJitter = this.shouldEnableJitter(normalPoints, effectPoints);

        const series = [
            {
                name: 'Points',
                type: 'scatter',
                coordinateSystem: 'geo',
                data: normalPoints,
                symbolSize: baseSize,
                itemStyle: { color, opacity: 0.9 },
                // Enable jitter for dense data points (ECharts v6 feature)
                jitter: enableJitter ? 0.3 : undefined,
                jitterOverlap: enableJitter ? true : undefined
            },
            {
                name: 'Highlights',
                type: 'effectScatter',
                coordinateSystem: 'geo',
                data: effectPoints,
                symbolSize: baseSize * 1.2,
                showEffectOn: 'render',
                rippleEffect: { brushType: 'stroke', scale: 3, period: 4 },
                itemStyle: { color, shadowBlur: 5 }
            }
        ];

        if (routes.length > 0) {
            const routeColor = config.routeColor || color;
            series.push({
                name: 'Routes',
                type: 'lines',
                coordinateSystem: 'geo',
                zlevel: 1,
                effect: {
                    show: true,
                    period: 4,
                    trailLength: 0.4,
                    color: routeColor,
                    symbol: 'arrow',
                    symbolSize: 5
                },
                lineStyle: {
                    color: routeColor,
                    width: 1.2,
                    opacity: 0.45,
                    curveness: 0.2
                },
                data: routes
            });
        }

        return series;
    }
}

// Export factory function for backward compatibility
module.exports = function(data, config = {}) {
    const transformer = new MapTransformer(config);
    return transformer.transform(data);
};

// Also export the class for direct use
module.exports.MapTransformer = MapTransformer;
