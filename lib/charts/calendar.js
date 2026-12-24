/**
 * Calendar Heatmap Transformer (GitHub contribution graph style)
 * Renders daily activity counts across a calendar range
 */

const BaseTransformer = require('./base');

const DEFAULT_COLORS = ['#ebedf0', '#9be9a8', '#40c463', '#30a14e', '#216e39'];

class CalendarTransformer extends BaseTransformer {
    getDefaultConfig() {
        return {
            backgroundColor: 'transparent',
            year: null,
            range: null,
            max: null,
            cellSize: ['auto', 14],
            colors: DEFAULT_COLORS
        };
    }

    validate(data) {
        if (!data || (typeof data !== 'object')) {
            return { valid: false, error: 'Calendar data must be an array or date-value object' };
        }
        return { valid: true };
    }

    processData(data) {
        const pairs = [];

        if (Array.isArray(data)) {
            data.forEach(item => {
                if (Array.isArray(item) && item.length >= 2) {
                    pairs.push([String(item[0]), Number(item[1]) || 0]);
                } else if (item && typeof item === 'object') {
                    const date = item.date || item.day;
                    const value = item.value ?? item.count ?? 1;
                    if (date) pairs.push([String(date), Number(value) || 0]);
                }
            });
        } else {
            Object.entries(data).forEach(([date, value]) => {
                pairs.push([String(date), Number(value) || 0]);
            });
        }

        return pairs;
    }

    inferRange(pairs, config) {
        if (config.range) return config.range;
        if (config.year) return String(config.year);

        let latestYear = String(new Date().getFullYear());
        pairs.forEach(([date]) => {
            const match = /^(\d{4})/.exec(date);
            if (match && match[1] > latestYear) latestYear = match[1];
        });
        if (pairs.length > 0) {
            const years = pairs.map(([d]) => /^(\d{4})/.exec(d)?.[1]).filter(Boolean).sort();
            if (years.length > 0) return years[years.length - 1];
        }
        return latestYear;
    }

    transform(data) {
        const validation = this.validate(data);
        if (!validation.valid) return {};

        const config = this.mergeConfig(this.config);
        const pairs = this.processData(data);
        if (pairs.length === 0) return {};

        const range = this.inferRange(pairs, config);
        const maxVal = config.max !== null && config.max !== undefined
            ? Number(config.max)
            : Math.max(1, ...pairs.map(([, v]) => v));

        const option = {
            backgroundColor: config.backgroundColor,
            tooltip: this.buildTooltip('item', {
                formatter: '{c}'
            }),
            toolbox: this.buildToolbox({ restore: false }),
            visualMap: {
                min: 0,
                max: maxVal,
                type: 'piecewise',
                orient: 'horizontal',
                left: 'center',
                bottom: 10,
                inRange: {
                    color: Array.isArray(config.colors) ? config.colors : DEFAULT_COLORS
                },
                textStyle: { color: '#666' }
            },
            calendar: {
                top: config.title ? 60 : 30,
                left: 30,
                right: 30,
                cellSize: config.cellSize,
                range,
                itemStyle: {
                    borderWidth: 2,
                    borderColor: '#fff'
                },
                splitLine: { show: false },
                yearLabel: { show: true, color: '#666' },
                monthLabel: { color: '#666' },
                dayLabel: { firstDay: 1, color: '#666' }
            },
            series: [{
                type: 'heatmap',
                coordinateSystem: 'calendar',
                data: pairs
            }]
        };

        const title = this.buildTitle(config.title);
        if (title) option.title = title;

        return this.merger.merge(option, config.option || {});
    }
}

module.exports = function(data, config = {}) {
    const transformer = new CalendarTransformer(config);
    return transformer.transform(data);
};

module.exports.CalendarTransformer = CalendarTransformer;
