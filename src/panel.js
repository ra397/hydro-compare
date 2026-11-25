import uPlot from 'uplot';
import 'uplot/dist/uPlot.min.css';
import './panel.css';
import {showToast} from "./toast.js";

const TOOLTIP_DELAY_MS = 500;
const CLOSE_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
const PIN_PATH = `
  <path d="M13.3 2.93C13.98 1.85 15.5 1.67 16.42 2.58L21.35 7.5C22.25 8.42 22.08 9.94 20.99 10.62L16.43 13.46C15.96 13.76 15.84 14.37 16 14.9 16.33 15.76 16.64 17.15 16.1 18.55 15.91 19.07 15.48 19.33 15 19.36 14.53 19.39 14 19.19 13.6 18.8L5.12 10.31C4.73 9.93 4.54 9.4 4.56 8.9 4.6 8.45 4.85 8 5.37 7.8 6.77 7.28 8.17 7.6 9.03 7.9 9.5 8.09 10.14 7.98 10.46 7.49Z"/>
  <path d="M9.36 14.56 2 21.92"/>`;

const OUTLINE_PIN = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.0" stroke-linecap="round" stroke-linejoin="round">${PIN_PATH}
</svg>`;

const FILLED_PIN = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="20" height="20" fill="black" stroke="currentColor" stroke-width="1.0" stroke-linecap="round" stroke-linejoin="round">${PIN_PATH}
</svg>`;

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

const hasValue = (series) => [...series.values()].some((v) => v != null);

function latestTime(series) {
    let latest = null;
    for (const [t, v] of series) {
        if (v != null && (latest == null || t > latest)) latest = t;
    }
    return latest;
}

// Series colors, assigned in this order to new sources.
const PALETTE = [
    "#E69F00", // Orange
    "#2cd0ec", // Sky Blue
    "#08ff02", // Bluish Green
    "#c6b505", // Yellow
    "#2157f3", // Blue
    "#D55E00", // Vermillion
    "#f82c9f", // Reddish Purple
    "#000000", // Black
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
    #model = null; // { xs, items, latestObs } for the current plot
    #tooltipTimer = 0;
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
        this.#plotWrap.addEventListener('mouseleave', () => this.#hideTooltip());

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
        const parsed = this.#parseSource(source);
        if (parsed.color === undefined) {
            showToast("Limit reached.");
            return;
        }
        this.#sources.set(parsed.id, parsed);
        this.#render();
        this.#emitSeriesColors();
    }

    removeSource(id) {
        if (!this.#sources.delete(String(id))) return;
        this.#render();
        this.#emitSeriesColors();
    }

    removeUnpinnedSources() {
        const pinnedSources = new Map();

        for (const [id, source] of this.#sources) {
            if (source.pinned) pinnedSources.set(id, source);
        }

        this.#sources = pinnedSources;
        this.#render();
        this.#emitSeriesColors();
    }


    togglePinned(id) {
        const source = this.#sources.get(String(id));
        if (!source) return;
        source.pinned = !source.pinned;
        this.#render();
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

    #parseSource({ id, label = '', kind, apiId, observed, forecasted }) {
        if (id == null || id === '') throw new TypeError('DataPanel: each source needs an id');

        const source = this.#sources.get(String(id));

        let color;
        if (source) {
            color = source.color;
            label = source.label;
            kind ??= source.kind;
            apiId ??= source.apiId;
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
            color: color,
            visible: this.#sources.get(String(id))?.visible ?? true,
            pinned: this.#sources.get(String(id))?.pinned ?? false,
            observed: toSeries(observed),
            forecasted: toSeries(forecasted),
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

            const pin = el('button', 'ifis-dp-icon');
            pin.type = 'button';
            pin.dataset.action = 'pin-click';

            if (source.pinned) pin.innerHTML = FILLED_PIN;
            else pin.innerHTML = OUTLINE_PIN;

            const remove = el('button', 'ifis-dp-icon');
            remove.type = 'button';
            remove.dataset.action = 'remove';
            remove.setAttribute('aria-label', `Remove ${source.label || source.id}`);
            remove.title = 'Remove';
            remove.innerHTML = CLOSE_ICON;

            row.append(swatchEl, label, pin, remove);
            return row;
        }));
    }

    #onLegendClick(e) {
        const target = e.target.closest('[data-action]');
        const id = target?.closest('[data-id]')?.dataset.id;
        if (id == null) return;
        if (target.dataset.action === 'toggle') this.toggleVisible(id);
        else if (target.dataset.action === 'remove') this.removeSource(id);
        else if (target.dataset.action === 'pin-click') this.togglePinned(id);
    }

    // One shared x array, plus an observed and a forecast series per visible source.
    // Times a source lacks stay undefined so uPlot draws straight across them;
    // an explicit null in the data is a gap in the line.
    #buildModel() {
        const visible = [...this.#sources.values()]
            .filter((s) => s.visible && (hasValue(s.observed) || hasValue(s.forecasted)));
        const times = new Set(visible.flatMap((s) => [...s.observed.keys(), ...s.forecasted.keys()]));
        const xs = Float64Array.from(times).sort();

        let latestObs = null;
        const items = visible.map((source) => {
            const obs = Array.from(xs, (t) => source.observed.get(t));
            const fcRaw = Array.from(xs, (t) => source.forecasted.get(t));
            const fc = [...fcRaw];
            const last = latestTime(source.observed);
            if (last != null) {
                latestObs = latestObs == null ? last : Math.max(latestObs, last);
                // Seed the forecast with the last observation so the two lines join.
                if (hasValue(source.forecasted)) fc[xs.indexOf(last)] = source.observed.get(last);
            }
            return { source, obs, fc, fcRaw };
        });
        return { xs, items, latestObs };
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
        const axis = { stroke: muted, grid: { stroke: 'rgba(128,128,128,0.15)' }, ticks: { stroke: 'rgba(128,128,128,0.3)' } };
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
                    labelSize: 10,
                    labelGap: -10,
                },
                {
                    ...axis,
                    label: axisLabel,
                    labelSize: 10,
                    labelGap: -10,
                }
            ],
            series,
            hooks: {
                drawClear: [(u) => this.#drawForecastShade(u)],
                draw: [(u) => this.#drawLatestObservation(u)],
                setCursor: [(u) => this.#onCursorMove(u)],
            },
            plugins: [axisDragPlugin()],
        }, data, this.#plotWrap);
    }

    #drawForecastShade(u) {
        const t = this.#model.latestObs;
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

    #drawLatestObservation(u) {
        const t = this.#model.latestObs;
        if (t == null) return;
        const { left, top, width, height } = u.bbox;
        const x = Math.round(u.valToPos(t, 'x', true)) + 0.5;
        if (x < left || x > left + width) return;
        const { ctx } = u;
        const px = uPlot.pxRatio;
        ctx.save();
        ctx.strokeStyle = 'rgba(90, 100, 120, 0.85)';
        ctx.lineWidth = px;
        ctx.setLineDash([3 * px, 3 * px]);
        ctx.beginPath();
        ctx.moveTo(x, top);
        ctx.lineTo(x, top + height);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.font = `${11 * px}px system-ui, sans-serif`;
        ctx.fillStyle = 'rgba(90, 100, 120, 1)';
        ctx.textBaseline = 'top';
        const text = 'Latest Observation';
        const fitsRight = x + 4 * px + ctx.measureText(text).width <= left + width;
        ctx.textAlign = fitsRight ? 'left' : 'right';
        ctx.fillText(text, fitsRight ? x + 4 * px : x - 4 * px, top + 4 * px);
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
        this.#emitSeriesColors();
    }

    get isOpen() {
        return this.container.classList.contains('active');
    }

    get sourceIds() {
        return [...this.#sources].map(source => source[0]);
    }

    /** What callers need to refetch each source: [{ id, kind, apiId }]. */
    get sourceRefs() {
        return [...this.#sources.values()].map(({ id, kind, apiId }) => ({ id, kind, apiId }));
    }
}