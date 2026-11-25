import { PbfReader } from "pbf";
import { decode as geobufDecode } from "geobuf";

const infoLog = window.infoLog ?? false;

const zoomOf = (zxy) => parseInt(zxy, 10); // "z/x/y" -> z

export class pbfLayer {
    // lid (as string) -> partial style layered over featureStyle, kept across tile reloads
    #featureOverrides = new Map();
    // zxy -> AbortController for tiles currently being fetched
    #pending = new Map();

    constructor (conf) {
        this.tiles = new Map();
        this.loaded = new Set();

        this.TILE_SIZE = 256;
        this.loadTimer = 0;

        this.zoom_changed_delay = 100; // debounce for bounds_changed, ms
        this.tileBuffer = 1;           // extra ring of tiles fetched around the view
        this.retainBuffer = 3;         // same-zoom tiles further out than this are dropped
        this.hidden = false;
        this.featureStyle = null;
        this.settledZoom = null;

        this.scaleFactor = 1;
        this.googleListenerHandles = {
            bounds_changed: null,
        };

        for (const [key, value] of Object.entries(conf)) {
            this[key] = value;
        }
        this.updateFeatureStyle(this.featureStyle);
    }

    #defaultFeatureStyle() {
        return {
            zIndex: 100,
            clickable: 0,
            fillOpacity: 1,
            fillColor: 'rgb(50, 104, 168)',
            strokeOpacity: 1,
            strokeColor: 'rgb(50, 104, 168)',
            strokeWeight: 1
        };
    }

    updateFeatureStyle = (functionStyle) => {
        this.featureStyle =
            typeof functionStyle === "function"
                ? functionStyle
                : this.#defaultFeatureStyle;
    }
    useDefaultStyle(fid) {
        this.updateFeatureStyle(null);
    }

    /** Overrides the style of every loaded (and future) feature with this lid. */
    setFeatureOverride(lid, style) {
        const key = String(lid);
        this.#featureOverrides.set(key, style);
        this.#forEachFeatureWithLid(key, (layer, feature) => layer.overrideStyle(feature, style));
    }

    /** Restores the features with this lid to the layer's featureStyle. */
    clearFeatureOverride(lid) {
        const key = String(lid);
        if (!this.#featureOverrides.delete(key)) return;
        this.#forEachFeatureWithLid(key, (layer, feature) => layer.revertStyle(feature));
    }

    #forEachFeatureWithLid(key, fn) {
        this.tiles.forEach((layer) => {
            layer?.forEach((feature) => {
                if (String(feature.getProperty('lid')) === key) fn(layer, feature);
            });
        });
    }

    #applyFeatureOverrides(layer) {
        if (this.#featureOverrides.size === 0) return;
        layer.forEach((feature) => {
            const style = this.#featureOverrides.get(String(feature.getProperty('lid')));
            if (style) layer.overrideStyle(feature, style);
        });
    }

    applyLayerStyle() {
        this.tiles.forEach(layer => layer?.setStyle(this.featureStyle));
    }
    redrawPbfLayer = this.applyLayerStyle

    project = (latLng, tile_size = 256) => {
        let sinY = Math.sin((latLng.lat() * Math.PI) / 180);
        sinY = Math.min(Math.max(sinY, -0.9999), 0.9999);

        return new google.maps.Point(
            tile_size * (0.5 + latLng.lng() / 360),
            tile_size * (0.5 - Math.log((1 + sinY) / (1 - sinY)) / (4 * Math.PI))
        );
    }

    report(latLng, zoom) {
        const scale = Math.pow(2, zoom);
        const worldCoordinate = this.project(latLng);

        return new google.maps.Point(
            Math.floor((worldCoordinate.x * scale) / this.TILE_SIZE),
            Math.floor((worldCoordinate.y * scale) / this.TILE_SIZE)
        );
    }

    /**
     * Fetches and decodes one tile.
     * Returns a google.maps.Data layer, null when the tile has no data (cached as empty),
     * or undefined when the request failed or was aborted (retried on a later view change).
     */
    async loadTile(url, tileId, signal) {
        try {
            const response = await fetch(url, { signal });
            if (response.status === 204 || response.status === 404) return null;
            if (!response.ok) return undefined;

            const buffer = await response.arrayBuffer();
            if (!buffer || buffer.byteLength === 0) return null;

            const geojson = geobufDecode(new PbfReader(new Uint8Array(buffer)));
            if (signal.aborted) return undefined;

            const layer = new google.maps.Data();
            layer.addGeoJson(geojson);
            layer.setStyle(this.featureStyle);
            this.#applyFeatureOverrides(layer);

            if (typeof this.clickEvnt === 'function') {
                layer.addListener('click', event => {
                    this.clickEvnt(event.feature.getProperty('lid'));
                });
            }
            return layer;
        }
        catch (err) {
            if (err.name === 'AbortError') {
                if (infoLog) console.debug(`Tile aborted: ${tileId}`);
            }
            else {
                console.error(`Tile load failed: ${tileId}`, err);
            }
            return undefined;
        }
    }

    #destroyTile(layer) {
        // Detaching is enough; the features are released with the layer.
        layer?.setMap?.(null);
    }

    /** Tile range covering the view plus `pad` tiles, clipped to the layer extent. */
    #tileRange(bounds, z, pad) {
        const vNE = this.report(bounds.getNorthEast(), z);
        const vSW = this.report(bounds.getSouthWest(), z);
        let x0 = vSW.x - pad, x1 = vNE.x + pad;
        let y0 = vNE.y - pad, y1 = vSW.y + pad;

        if (this.extent) {
            const eNE = this.report(new google.maps.LatLng(this.extent.north, this.extent.east), z);
            const eSW = this.report(new google.maps.LatLng(this.extent.south, this.extent.west), z);
            x0 = Math.max(x0, eSW.x); x1 = Math.min(x1, eNE.x);
            y0 = Math.max(y0, eNE.y); y1 = Math.min(y1, eSW.y);
        }
        const max = 2 ** z - 1;
        return {
            x0: Math.max(x0, 0), x1: Math.min(x1, max),
            y0: Math.max(y0, 0), y1: Math.min(y1, max),
        };
    }

    #inRange(zxy, r) {
        const [, x, y] = zxy.split('/').map(Number);
        return x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1;
    }

    #pruneTiles(predicate) {
        for (const [tileId, layer] of this.tiles) {
            if (predicate(tileId, layer)) {
                this.#destroyTile(layer);
                this.tiles.delete(tileId);
                this.loaded.delete(tileId);
            }
        }
    }

    #abortPending(predicate = () => true) {
        for (const [zxy, ctrl] of this.#pending) {
            if (predicate(zxy)) {
                ctrl.abort();
                this.#pending.delete(zxy);
            }
        }
    }

    /** Once every tile for the current zoom has settled, drop tiles from other zooms. */
    #pruneOtherZoomsIfReady(z) {
        if (z !== this.settledZoom) return;
        for (const zxy of this.#pending.keys()) {
            if (zoomOf(zxy) === z) return;
        }
        this.#pruneTiles((tileId) => zoomOf(tileId) !== z);
    }

    #clearAllTiles() {
        this.#abortPending();
        this.tiles.forEach(tile => this.#destroyTile(tile));
        this.tiles.clear();
        this.loaded.clear();
        this.settledZoom = null;
    }

    async #fetchTile(zxy) {
        const ctrl = new AbortController();
        this.#pending.set(zxy, ctrl);

        const result = await this.loadTile(this.tileURL(zxy), zxy, ctrl.signal);

        // Aborted or superseded while in flight
        if (this.#pending.get(zxy) !== ctrl) {
            this.#destroyTile(result);
            return;
        }
        this.#pending.delete(zxy);
        if (result === undefined) return;

        this.tiles.set(zxy, result);
        this.loaded.add(zxy);
        if (result && !this.hidden) result.setMap(this.map);

        this.#pruneOtherZoomsIfReady(zoomOf(zxy));
    }

    async loadTiledLayer(reload = false) {
        if (reload) this.#clearAllTiles();
        if (this.hidden || !this.map) return;

        const bounds = this.map.getBounds();
        const rawZoom = this.map.getZoom();
        if (!bounds || rawZoom === undefined) return;

        const z = Math.round(rawZoom);
        const isOutOfZoom = (
            (this.z_min !== undefined && z < this.z_min) ||
            (this.z_max !== undefined && z > this.z_max)
        );
        const isOutOfBounds = this.extent && !bounds.intersects(this.extent);
        if (isOutOfZoom || isOutOfBounds) {
            this.#abortPending();
            return;
        }

        this.settledZoom = z;
        this.scaleFactor = typeof this.useScaleFactor === "function"
            ? this.useScaleFactor(z)
            : 1;

        const view = this.#tileRange(bounds, z, 0);
        const want = this.#tileRange(bounds, z, this.tileBuffer);
        const retain = this.#tileRange(bounds, z, this.retainBuffer);

        // Cancel only the requests the new view no longer needs
        this.#abortPending((zxy) => zoomOf(zxy) !== z || !this.#inRange(zxy, want));
        // Drop same-zoom tiles that have scrolled well out of view
        this.#pruneTiles((zxy) => zoomOf(zxy) === z && !this.#inRange(zxy, retain));

        // Request missing tiles, nearest to the view centre first
        const cx = (view.x0 + view.x1) / 2;
        const cy = (view.y0 + view.y1) / 2;
        const missing = [];
        for (let x = want.x0; x <= want.x1; x++) {
            for (let y = want.y0; y <= want.y1; y++) {
                const zxy = `${z}/${x}/${y}`;
                if (this.tiles.has(zxy) || this.#pending.has(zxy)) continue;
                missing.push({ zxy, d: (x - cx) ** 2 + (y - cy) ** 2 });
            }
        }
        missing.sort((a, b) => a.d - b.d);

        const fetches = missing.map(({ zxy }) => this.#fetchTile(zxy));
        this.#pruneOtherZoomsIfReady(z);
        await Promise.all(fetches);
    }

    deactivateEvents(event_name = null) {
        if (event_name === null || event_name === 'bounds_changed') {
            clearTimeout(this.loadTimer);
        }
        for (const ev of Object.keys(this.googleListenerHandles)) {
            if (ev === event_name || event_name === null) {
                this.googleListenerHandles[ev]?.remove();
                this.googleListenerHandles[ev] = null;
            }
        }
    }

    activateEvents() {
        this.deactivateEvents();
        if (!this.map) return;

        this.googleListenerHandles.bounds_changed = this.map.addListener(
            "bounds_changed",
            () => {
                if (this.hidden) return;
                clearTimeout(this.loadTimer);
                this.loadTimer = setTimeout(
                    () => this.loadTiledLayer(false),
                    this.zoom_changed_delay ?? 100
                );
            }
        );
    }

    setMap (opt) {
        this[!opt ? 'hide' : 'show']();
    }

    hide () {
        this.hidden = true;
        this.#abortPending();
        this.tiles.forEach(v => v?.setMap(null));
        this.deactivateEvents();
    }

    show () {
        this.hidden = false;
        // Re-attach what we already have instead of refetching everything
        this.tiles.forEach(v => v?.setMap(this.map));
        this.loadTiledLayer(false);
        this.activateEvents();
    }

    remove () {
        this.deactivateEvents();
        this.#clearAllTiles();
    }
}