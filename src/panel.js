import uPlot from 'uplot';
import 'uplot/dist/uPlot.min.css';
import './panel.css';
import { showToast } from "./toast.js";

const TOOLTIP_DELAY_MS = 500;
// Plot hover → map highlight: a trace counts if it is within HOVER_PROX_PX of the cursor
// (vertically), and traces within HOVER_TIE_PX of the nearest one are highlighted together.
const HOVER_PROX_PX = 30;
const HOVER_TIE_PX = 6;
const DELETE_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true"><path d="M3 4h18M9 4l1-1.5h4L15 4M5 4l1.89 16.13A1 1 0 0 0 7.88 21h8.24a1 1 0 0 0 .99-.87L19 4"/></svg>';

const timeFormat = new Intl.DateTimeFormat(undefined, {
    weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
});

// Parses "2026-10-10 01:00:00-05" and other ISO-like strings to epoch seconds.
// Done by hand because "-05" offsets are not portable through Date.parse.
const TIME_RE = /^(\d{4})-(\d\d)-(\d\d)[ T](\d\d):(\d\d)(?::(\d\d)(?:\.\d+)?)?\s*(Z|[+-]\d\d(?::?\d\d)?)?$/i;

function parseTime(value) {
    if (typeof value === 'number') return value; // already epoch seconds
    const m = TIME_RE.exec(String(value).trim());
    if (!m) return NaN;
    const [, y, mo, d, h, mi, s = '0', tz] = m;
    let offsetMin = 0;
    if (tz && tz.toUpperCase() !== 'Z') {
        const sign = tz[0] === '-' ? -1 : 1;
        const digits = tz.slice(1).replace(':', '');
        offsetMin = sign * (Number(digits.slice(0, 2)) * 60 + Number(digits.slice(2) || 0));
    }
    return Date.UTC(+y, +mo - 1, +d, +h, +mi, +s) / 1000 - offsetMin * 60;
}

const toNumber = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

// Converts { timestamps, data } to a Map of epoch seconds -> value.
function toSeries(input) {
    // API helpers return null on a failed request; treat it as an empty series.
    const { timestamps = [], data = [] } = input ?? {};
    const series = new Map();
    timestamps.forEach((timestamp, i) => {
        const t = parseTime(timestamp);
        if (Number.isFinite(t)) series.set(t, toNumber(data[i]));
    });
    return series;
}

// Fixed plot window around "now", so the x range is the same whether or not data is missing.
const HOUR = 3600;
const OBSERVED_SPAN = 10 * 24 * HOUR;
const FORECAST_SPAN = 5 * 24 * HOUR;

// Fills an empty series with hourly null values over [start, end], so its part of the
// time range is still drawn (as a gap) when the API returned no data.
function fillEmpty(series, start, end) {
    if (series.size > 0) return series;
    for (let t = start; t <= end; t += HOUR) series.set(t, null);
    return series;
}

const hasValue = (series) => [...series.values()].some((v) => v != null);

function earliestTime(series) {
    let earliest = null;
    for (const [t, v] of series) {
        if (v != null && (earliest == null || t < earliest)) earliest = t;
    }
    return earliest;
}

// Series colors, assigned in this order to new sources.
const PALETTE = [
    "#911EB4",
    "#FF0000",
    "#FF7F00",
    "#000000",
    "#FFFF00",
];

function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
}

function swatch(color) {
    const node = el('span', 'ifis-dp-swatch');
    node.style.setProperty('--ifis-dp-color', color);
    return node;
}

function yRange(u, min, max) {
    if (min == null || max == null) return [0, 1];
    const span = max - min;
    const pad = span > 0 ? span * 0.08 : Math.abs(min) * 0.05 || 1;
    return [min - pad, max + pad];
}

function axisDragPlugin() {
    return {
        hooks: {
            ready: (u) => {
                u.root.querySelectorAll('.u-axis').forEach((axisEl, i) => {
                    const key = u.axes[i].scale;
                    if (u.scales[key].ori === 0) return; // skip horizontal (x) axes

                    axisEl.style.cursor = 'ns-resize';

                    axisEl.addEventListener('mousedown', (down) => {
                        down.preventDefault();
                        const { min, max } = u.scales[key];
                        const start = down.clientY;
                        const unitsPerPx = (max - min) / u.over.clientHeight;
                        const rect = u.over.getBoundingClientRect();
                        const anchor = u.posToVal(down.clientY - rect.top, key);

                        const onMove = (move) => {
                            const d = move.clientY - start;
                            if (move.shiftKey) {
                                const f = Math.exp(d * 0.01);
                                u.setScale(key, { min: anchor - (anchor - min) * f, max: anchor + (max - anchor) * f });
                            } else {
                                const shift = d * unitsPerPx;
                                u.setScale(key, { min: min + shift, max: max + shift });
                            }
                        };
                        const onUp = () => {
                            document.removeEventListener('mousemove', onMove);
                            document.removeEventListener('mouseup', onUp);
                        };
                        document.addEventListener('mousemove', onMove);
                        document.addEventListener('mouseup', onUp);
                    });
                });
            },
        },
    };
}

export class DataPanel {
    #sources = new Map();
    #yLabel;
    #unit;
    #height;
    #plot = null;
    #model = null;
    #tooltipTimer = 0;
    #hoveredIds = []; // sources under the pointer (legend row, or nearest plot trace(s))
    #resizeObserver;
    #root = el('div', 'ifis-dp');
    #plotWrap = el('div', 'ifis-dp-plot');
    #emptyState = el('div', 'ifis-dp-empty');
    #tooltip = el('div', 'ifis-dp-tooltip');
    #legend = el('ul', 'ifis-dp-legend');

    /**
     * @param {HTMLElement} container
     * @param {object} [options]
     * @param {Array} [options.sources]  see setSources
     * @param {string} [options.yLabel]  y axis title
     * @param {string} [options.unit]    shown on the y axis and in the tooltip
     * @param {number} [options.height]  plot height in px
     */
    constructor(container, { yLabel = '', unit = '', height = 400 } = {}) {
        this.container = container;
        this.#yLabel = yLabel;
        this.#unit = unit;
        this.#height = height;

        this.#plotWrap.style.height = `${height}px`;
        this.#tooltip.hidden = true;
        this.#plotWrap.append(this.#emptyState, this.#tooltip);
        this.#legend.setAttribute('aria-label', 'Data sources');

        const legendPanel = el('div', 'ifis-dp-legend-panel');
        legendPanel.style.height = `${height}px`;
        legendPanel.append(this.#legend, ...container.querySelectorAll('#add-data-source'));
        const plotLegendContainer = el('div', 'ifis-plt-legend-container');
        plotLegendContainer.append(this.#plotWrap, legendPanel);
        this.#root.append(...container.children, plotLegendContainer);
        container.append(this.#root);

        this.#legend.addEventListener('click', (e) => this.#onLegendClick(e));
        this.#plotWrap.addEventListener('dblclick', (e) => this.#onDblClick(e));
        this.#plotWrap.addEventListener('mouseleave', () => {
            this.#hideTooltip();
            this.#setHovered([]);
        });
        this.#legend.addEventListener('mouseover', (e) => {
            const id = e.target.closest('[data-id]')?.dataset.id;
            this.#setHovered(id == null ? [] : [id]);
        });
        this.#legend.addEventListener('mouseleave', () => this.#setHovered([]));

        this.#resizeObserver = new ResizeObserver(() => {
            this.#plot?.setSize({ width: this.#plotWidth(), height: this.#height });
        });
        this.#resizeObserver.observe(this.#plotWrap);

    }

    /**
     * Replaces all data sources. Each source looks like:
     * { id, label, kind, apiId, observed: { timestamps, data }, forecasted: { timestamps, data } }
     * kind ('object' | 'segment') and apiId are kept so callers know how to refetch it.
     * Timestamps are ISO-like strings or epoch seconds.
     */
    changeSources(sources) {
        for (const source of sources) {
            if (!this.#sources.has(String(source.id))) continue;
            this.#sources.set(String(source.id), this.#parseSource(source));
        }
        this.#render();
    }

    setAxis(yLabel, unit) {
        this.#yLabel = yLabel;
        this.#unit = unit;
        this.#renderPlot();
    }

    /** Adds a data source or replaces the one with the same id. */
    addSource(source) {
        console.log("Adding source:", source);

        const parsed = this.#parseSource(source);
        if (parsed.color === undefined) {
            showToast("Limit reached.");
            return;
        }
        this.#sources.set(parsed.id, parsed);
        this.#render();
        this.#emitSeriesColors();
        this.#emitSourcesChanged();
    }

    removeSource(id) {
        if (!this.#sources.delete(String(id))) return;
        this.#render();
        this.#emitSeriesColors();
        this.#emitSourcesChanged();

        if (this.#sources.size === 0) {
            this.hide();
        }
    }

    toggleVisible(id) {
        const source = this.#sources.get(String(id));
        if (!source) return;
        source.visible = !source.visible;
        this.#render();
    }

    destroy() {
        clearTimeout(this.#tooltipTimer);
        this.#resizeObserver.disconnect();
        this.#plot?.destroy();
        this.#plot = null;
        this.#root.remove();
        this.#emitSeriesColors(true);
    }

    /**
     * Tells the map which features to color: every source (visible or hidden)
     * while the panel is open, nothing while it is closed or destroyed.
     */
    #emitSeriesColors(clear = false) {
        const series = clear || !this.isOpen
            ? []
            : [...this.#sources.values()].map(({ kind, apiId, color }) => ({ kind, apiId, color }));
        document.dispatchEvent(new CustomEvent('data-panel:series-colors', { detail: { series } }));
    }

    // Tells listeners (the variable buttons) that the set of sources changed.
    #emitSourcesChanged() {
        document.dispatchEvent(new CustomEvent('data-panel:sources-changed'));
    }

    #parseSource({ id, label = '', kind, apiId, variables, observed, forecasted }) {
        if (id == null || id === '') throw new TypeError('DataPanel: each source needs an id');

        const source = this.#sources.get(String(id));

        let color;
        if (source) {
            color = source.color;
            label = source.label;
            kind ??= source.kind;
            apiId ??= source.apiId;
            variables ??= source.variables;
        }
        else {
            const used = new Set([...this.#sources.values()].map((s) => s.color));
            color = PALETTE.find((c) => !used.has(c));
        }

        return {
            id: String(id),
            label,
            kind,
            apiId: apiId ?? id,
            variables: variables ?? null, // null = unknown, treated as all variables
            color: color,
            visible: this.#sources.get(String(id))?.visible ?? true,
            ...this.#parseSeries(observed, forecasted),
        };
    }

    // Parses both series; a missing one is filled with nulls covering its part of the window
    // (observed: now - 10 days -> now, forecast: now -> now + 5 days).
    #parseSeries(observed, forecasted) {
        const now = Math.floor(Date.now() / 1000 / HOUR) * HOUR;
        return {
            observed: fillEmpty(toSeries(observed), now - OBSERVED_SPAN, now),
            forecasted: fillEmpty(toSeries(forecasted), now, now + FORECAST_SPAN),
        };
    }

    #render() {
        this.#renderLegend();
        this.#renderPlot();
    }

    #renderLegend() {
        this.#legend.replaceChildren(...[...this.#sources.values()].map((source) => {
            const row = el('li', `ifis-dp-row${source.visible ? '' : ' is-hidden'} is-ready`);
            row.dataset.id = source.id;

            const label = el('span', 'ifis-dp-label', source.label);
            label.title = source.label;

            const swatchEl = swatch(source.color);
            swatchEl.dataset.action = 'toggle';
            swatchEl.title = 'Toggle';

            const remove = el('button', 'ifis-dp-icon');
            remove.type = 'button';
            remove.dataset.action = 'remove';
            remove.setAttribute('aria-label', `Remove ${source.label || source.id}`);
            remove.title = 'Remove';
            remove.innerHTML = DELETE_ICON;

            row.append(swatchEl, label, remove);
            return row;
        }));
        // The hovered source may have just been removed.
        this.#setHovered(this.#hoveredIds);
    }

    /**
     * Tells the map which source the pointer is on, so it can enlarge that object.
     * Fires only on change; detail is { kind, apiId } or null.
     */
    #setHovered(ids) {
        const next = this.isOpen
            ? [...new Set(ids.map(String))].filter((id) => this.#sources.has(id)).sort()
            : [];
        if (next.join('\n') === this.#hoveredIds.join('\n')) return;
        this.#hoveredIds = next;
        const detail = next.map((id) => {
            const { kind, apiId } = this.#sources.get(id);
            return { kind, apiId };
        });
        document.dispatchEvent(new CustomEvent('data-panel:hover', { detail }));
    }

    /**
     * Finds the source(s) whose trace is nearest the cursor, measured vertically at the
     * cursor's time. Every source within HOVER_TIE_PX of the nearest one counts as a tie,
     * so overlapping traces are highlighted together instead of flickering between them
     * (and identical values don't always resolve to the same source).
     */
    #updatePlotHover(u) {
        const { idx, top, left } = u.cursor;
        if (idx == null || left < 0 || !this.#model) {
            this.#setHovered([]);
            return;
        }
        const hits = []; // [distance px, source id]
        this.#model.items.forEach(({ source, obs, fc }) => {
            for (const v of [obs[idx], fc[idx]]) {
                if (v == null) continue;
                hits.push([Math.abs(u.valToPos(v, 'y') - top), source.id]);
            }
        });
        const nearest = Math.min(...hits.map(([d]) => d));
        if (!(nearest <= HOVER_PROX_PX)) {
            this.#setHovered([]);
            return;
        }
        this.#setHovered(hits.filter(([d]) => d <= nearest + HOVER_TIE_PX).map(([, id]) => id));
    }

    #onLegendClick(e) {
        const target = e.target.closest('[data-action]');
        const id = target?.closest('[data-id]')?.dataset.id;
        if (id == null) return;
        if (target.dataset.action === 'toggle') this.toggleVisible(id);
        else if (target.dataset.action === 'remove') this.removeSource(id);
    }

    // One shared x array, plus an observed and a forecast series per visible source.
    // Times a source lacks stay undefined so uPlot draws straight across them;
    // an explicit null in the data is a gap in the line.
    #buildModel() {
        const visible = [...this.#sources.values()]
            .filter((s) => s.visible && (hasValue(s.observed) || hasValue(s.forecasted)));
        const times = new Set(visible.flatMap((s) => [...s.observed.keys(), ...s.forecasted.keys()]));
        const xs = Float64Array.from(times).sort();

        let forecastStart = null;
        const items = visible.map((source) => {
            const obs = Array.from(xs, (t) => source.observed.get(t));
            const fc = Array.from(xs, (t) => source.forecasted.get(t));
            // Fall back to the first (null) timestamp so a missing forecast is still shaded.
            const first = earliestTime(source.forecasted)
                ?? (source.forecasted.size ? Math.min(...source.forecasted.keys()) : null);
            if (first != null) {
                forecastStart = forecastStart == null ? first : Math.min(forecastStart, first);
            }
            return { source, obs, fc, fcRaw: fc };
        });
        return { xs, items, forecastStart };
    }

    #emptyMessage() {
        const sources = [...this.#sources.values()];
        if (sources.length === 0) return 'Add a data source to see data.';
        if (!sources.some((s) => s.visible)) return 'All data sources are hidden.';
        return 'No data for the visible sources.';
    }

    #plotWidth() {
        return Math.max(200, Math.floor(this.#plotWrap.clientWidth));
    }

    #getXTicks() {
        const DAY = 86400;
        const dayFmt = new Intl.DateTimeFormat(undefined, { month: 'numeric', day: 'numeric' });
        const hourFmt = new Intl.DateTimeFormat(undefined, { hour: 'numeric' });

        return (u, splits, axisIdx, space, incr) =>
            splits.map((t) => (incr >= DAY ? dayFmt : hourFmt).format(new Date(t * 1000)));
    }

    #renderPlot() {
        this.#hideTooltip();
        this.#plot?.destroy();
        this.#plot = null;
        this.#model = this.#buildModel();
        const { xs, items } = this.#model;

        this.#emptyState.hidden = xs.length > 0;
        if (xs.length === 0) {
            this.#emptyState.textContent = this.#emptyMessage();
            return;
        }

        // Axes are drawn on canvas, which can't resolve CSS vars; read the computed color.
        const muted = getComputedStyle(this.#root).getPropertyValue('--ifis-dp-text-muted').trim() || '#555';
        const axis = {
            stroke: muted,
            grid: {
                show: true,
                stroke: "rgba(0, 0, 0, 0.08)",
                width: 0.8,
            },
            ticks: { show: false },
        };
        const axisLabel = this.#unit ? `${this.#yLabel} (${this.#unit})`.trim() : this.#yLabel;

        const series = [{}];
        const data = [xs];
        for (const { source, obs, fc } of items) {
            const line = { stroke: source.color, width: 2, spanGaps: false, points: { show: false } };
            series.push(
                { ...line, label: `${source.label} (observed)` },
                { ...line, label: `${source.label} (forecast)`, dash: [3, 3] },
            );
            data.push(obs, fc);
        }

        this.#plot = new uPlot({
            width: this.#plotWidth(),
            height: this.#height,
            legend: { show: false },
            cursor: {
                y: false,
                drag: { x: true, y: true, setScale: true, dist: 3 },
                points: { size: 7 },
                bind: { dblclick: () => null },
            },
            scales: {
                x: { time: true },
                y: { range: yRange },
            },
            axes: [
                {
                    ...axis,
                    values: this.#getXTicks(),
                    size: 20,
                    gap: 7.5,
                },
                {
                    ...axis,
                    label: axisLabel,
                    size: 45,
                    labelGap: 2,
                }
            ],
            series,
            hooks: {
                drawClear: [(u) => this.#drawForecastShade(u)],
                setCursor: [(u) => { this.#onCursorMove(u); this.#updatePlotHover(u); }],
            },
            plugins: [axisDragPlugin()],
        }, data, this.#plotWrap);
    }

    #drawForecastShade(u) {
        const t = this.#model.forecastStart;
        if (t == null) return;
        const { left, top, width, height } = u.bbox;
        const x = Math.max(left, Math.round(u.valToPos(t, 'x', true)));
        if (x >= left + width) return;
        const { ctx } = u;
        ctx.save();
        ctx.fillStyle = 'rgba(120, 130, 150, 0.10)';
        ctx.fillRect(x, top, left + width - x, height);
        ctx.restore();
    }
    #hideTooltip() {
        clearTimeout(this.#tooltipTimer);
        this.#tooltip.hidden = true;
    }

    #onCursorMove(u) {
        this.#hideTooltip();
        if (u.cursor.idx == null || u.cursor.left < 0) return;
        this.#tooltipTimer = setTimeout(() => this.#showTooltip(u), TOOLTIP_DELAY_MS);
    }

    #formatValue(value) {
        if (value == null) return '—';
        const text = value.toLocaleString(undefined, { maximumFractionDigits: 2 });
        return this.#unit ? `${text} ${this.#unit}` : text;
    }

    #showTooltip(u) {
        const idx = u.cursor.idx;
        if (idx == null || u !== this.#plot) return;
        const { xs, items } = this.#model;
        const tooltip = this.#tooltip;

        tooltip.replaceChildren(el('div', 'ifis-dp-tooltip-time', timeFormat.format(new Date(xs[idx] * 1000))));
        for (const { source, obs, fcRaw } of items) {
            const isObserved = obs[idx] != null;
            const value = isObserved ? obs[idx] : fcRaw[idx];
            const row = el('div', 'ifis-dp-tooltip-row');
            row.append(
                swatch(source.color),
                el('span', 'ifis-dp-tooltip-label', source.label),
                el('span', 'ifis-dp-tooltip-value', this.#formatValue(value)),
                el('span', 'ifis-dp-tooltip-kind', value == null ? '' : isObserved ? 'observed' : 'forecast'),
            );
            tooltip.append(row);
        }

        tooltip.hidden = false;
        const overRect = u.over.getBoundingClientRect();
        const wrapRect = this.#plotWrap.getBoundingClientRect();
        const cx = overRect.left - wrapRect.left + u.cursor.left;
        const cy = overRect.top - wrapRect.top + u.cursor.top;
        const gap = 14;
        const { offsetWidth: w, offsetHeight: h } = tooltip;
        const x = cx + gap + w > wrapRect.width ? cx - gap - w : cx + gap;
        const y = Math.min(Math.max(0, cy - h / 2), wrapRect.height - h);
        tooltip.style.transform = `translate(${Math.max(0, x)}px, ${Math.max(0, y)}px)`;
    }

    // Double-click on the plot area resets the zoom.
    #onDblClick(e) {
        if (!this.#plot) return;
        const r = this.#plot.over.getBoundingClientRect();
        const inside = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
        if (inside) this.#renderPlot();
    }

    show() {
        this.container.classList.add('active');
        this.#emitSeriesColors();
    }

    hide() {
        this.container.classList.remove('active');
        this.#setHovered([]);
        this.#emitSeriesColors();
    }

    reset() {
        this.hide();
        this.#sources.clear();
        this.#render();
        this.#setHovered([]);
        this.#emitSeriesColors();
    }

    get isOpen() {
        return this.container.classList.contains('active');
    }

    get sourceIds() {
        return [...this.#sources].map(source => source[0]);
    }

    /** What callers need to refetch each source: [{ id, kind, apiId }]. */
    /**
     * Variables that at least one source has, or null if there
     * are no sources. A source with unknown variables counts as having all of them.
     * @param {string[]} allVariables
     * @returns {Set<string>|null}
     */
    availableVariables(allVariables) {
        if (this.#sources.size === 0) return null;
        const available = new Set();
        for (const { variables } of this.#sources.values()) {
            for (const v of variables ?? allVariables) available.add(v);
        }
        return available;
    }

    get sourceRefs() {
        return [...this.#sources.values()].map(({ id, kind, apiId }) => ({ id, kind, apiId }));
    }
}