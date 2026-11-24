import { PbfReader } from "pbf";
import { decode as geobufDecode } from "geobuf";

const infoLog = window.infoLog ?? false;

export class pbfLayer {
    // lid (as string) -> partial style layered over featureStyle, kept across tile reloads
    #featureOverrides = new Map();

    constructor (conf) {
        this.tiles = new Map();
        this.loaded = new Set();

        this.TILE_SIZE = 256;
        this.loadTimer = 0;

        this.zoom_changed_delay = 10;
        // this.zoom = 1
        this.hidden = false;
        this.controller = null; // Single AbortController for batch requests
        this.featureStyle = null

        // this.check_exists = false;
        this.scaleFactor = 1;
        this.googleListenerHandles = {
            dragend: null,
            zoom_changed: null,
            bounds_changed: null,
            idle: null,
        };


        for (const [key, value] of Object.entries(conf)) {
            this[key] = value;
        }
        this.updateFeatureStyle(this.featureStyle)  //(feature, zoom)
    }

    #defaultFeatureStyle() {
        return {
            zIndex: 100,
            clickable: 0,
            fillOpacity: 1,
            fillColor: 'rgb(50, 104, 168)',
            strokeOpacity:1,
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
        // if (infoLog) console.info(`Redrawing PBF layer: ${this.name}, active tiles: ${this.tiles.size}`);
        const zoom = this.map.getZoom();
        this.tiles.forEach(
            layer => {
                if (layer && typeof layer.setStyle === 'function') {
                    layer.setStyle(this.featureStyle);
                }
            });
    }
    redrawPbfLayer = this.applyLayerStyle

    project = (latLng, tile_size=256) => {
        let sinY = Math.sin((latLng.lat()* Math.PI) / 180);
        sinY = Math.min(Math.max(sinY, -0.9999), 0.9999);

        return new google.maps.Point(
            tile_size * (0.5 + latLng.lng() / 360),
            tile_size * (0.5 - Math.log((1 + sinY) / (1 - sinY)) / (4 * Math.PI))
        );
    }

    async loadTile(url, tileId, signal) {
        try {
            const response = await fetch( url, { signal } );
            if (response.status !== 200) {
                return 0;
            }

            const buffer = await response.arrayBuffer();
            if (!buffer || buffer.byteLength === 0) return 1;

            const geojson = geobufDecode(new PbfReader(new Uint8Array(buffer)));

            const layer = new google.maps.Data();
            layer.addGeoJson(geojson);
            // layer.setStyle(f => this.featureStyle(f, this.settledZoom));
            layer.setStyle(this.featureStyle);
            this.#applyFeatureOverrides(layer);

            if (typeof this.clickEvnt === 'function') {
                layer.addListener('click', event => {
                    const lid = event.feature.getProperty('lid');
                    this.clickEvnt(lid);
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
            return 0
        }
    }
    #destroyTile = (layer) => {
        if (!layer) return;
        if (layer.forEach && layer.remove) {
            layer.forEach(feature => layer.remove(feature));
        }
        layer.setMap?.(null);
        layer = null;
    }
    getPbfLyrBounds(z) {
        const view = this.map.getBounds();
        const lyr = new google.maps.LatLngBounds(
            { lat: this.extent.south, lng: this.extent.west },
            { lat: this.extent.north, lng: this.extent.east }
        );

        let lyr_ne = this.report(lyr.getNorthEast(), z);
        let lyr_sw = this.report(lyr.getSouthWest(), z);

        let vw_ne = this.report(view.getNorthEast(), z);
        let vw_sw = this.report(view.getSouthWest(), z);

        let x0 = lyr_sw.x, x1 = lyr_ne.x;
        let X0 = vw_sw.x,  X1 = vw_ne.x;
        let y1 = lyr_sw.y,  y0 = lyr_ne.y;
        let Y1 = vw_sw.y,  Y0 = vw_ne.y;

        const s = y1 >= Y1 ? Y1 : y1,
            n = y0 <= Y0 ? Y0 : y0;

        const e = x0 >= X0 ? x0 : X0,
            w = x1 <= X1 ? x1 : X1;

        return {
            ne: new google.maps.Point(w, n),
            sw: new google.maps.Point(e, s)
        };
    }

    #pruneTiles(predicate) {
        for (const [tileId, layer] of this.tiles.entries()) {
            if (predicate(tileId, layer)) {
                this.#destroyTile(layer);
                this.tiles.delete(tileId);
                this.loaded.delete(tileId);
            }
        }
    }

    #clearAllTiles() {
        this.tiles.forEach(tile => this.#destroyTile(tile));
        this.tiles.clear();
        this.loaded.clear();
        this.settledZoom = null;
    }
    async loadTiledLayer(reload = false) {
        if (this.hidden || !this.map) return;

        const bounds = this.map.getBounds();
        const rawZoom = this.map.getZoom();

        if (!bounds || rawZoom === undefined) return;

        // Standardize to integer zoom for tile requests
        const intZoom = Math.round(rawZoom);

        // Check zoom range and extent bounds
        const isOutOfZoom = (
            (this.z_min !== undefined && intZoom < this.z_min) ||
            (this.z_max !== undefined && intZoom > this.z_max)
        );
        const isOutOfBounds = this.extent && !bounds.intersects(this.extent);
        if (reload) this.#clearAllTiles();
        if (isOutOfZoom || isOutOfBounds) return;

        // Abort previous in-flight requests
        if (this.controller) this.controller.abort();
        this.controller = new AbortController();
        const abortSignal = this.controller.signal;
        this.settledZoom = intZoom;
        this.scaleFactor = typeof this.useScaleFactor === "function"
            ? this.useScaleFactor(this.settledZoom)
            : 1;

        const { ne, sw } = this.getPbfLyrBounds(this.settledZoom);
        const buff = 2; // 1-tile halo to prevent fringe gaps
        const requestTiles = [];
        const requestedZXY = [];

        for (let x = (sw.x - buff); x <= (ne.x + buff); x++) {
            for (let y = (ne.y - buff); y <= (sw.y + buff); y++) {
                const zxy = `${this.settledZoom}/${x}/${y}`;
                if (this.loaded.has(zxy)) {
                    continue;
                }
                requestedZXY.push(zxy);
                requestTiles.push(this.loadTile(this.tileURL(zxy), zxy, abortSignal));
            }
        }

        const results = await Promise.all(requestTiles);

        // Guard against race conditions after await
        if (requestTiles.length < 1 || abortSignal.aborted || (this.controller && this.controller.signal !== abortSignal)) {
            return;
        }

        // Attach and track newly loaded tiles
        results.forEach((tile, i) => {
            const zxy = requestedZXY[i];
            if (tile && typeof tile.setMap === 'function') {
                tile.setMap(this.map);
                this.tiles.set(zxy, tile);
                this.loaded.add(zxy);
            } else if (tile === 1) {
                this.tiles.set(zxy, null);
                this.loaded.add(zxy);
            }
        });

        // ZOOM IN: Prune parent tiles only AFTER child tiles have rendered
        // if (isZoomIn || (!isZoomOut && !reload)) {
        this.#pruneTiles((tileId) => {
            const tileZoom = parseInt(tileId.split('/')[0], 10);
            return tileZoom !== intZoom
        });
        this.controller = null;
    }


    deactivateEvents(event_name = null) {
        if (event_name === null || event_name === 'zoom_changed') {
            clearTimeout(this.loadTimer);
        }
        const events = ['zoom_changed', 'dragend', 'idle'];
        for (const ev of events) {
            if (ev === event_name || event_name === null) {
                this.googleListenerHandles[ev]?.remove();
                this.googleListenerHandles[ev] = null;
            }
        }
    }


    activateEvents() {
        this.deactivateEvents();
        if (!this.map) return;


        this.googleListenerHandles.idle = this.map.addListener(
            "bounds_changed",
            () => {
                if (this.hidden) return;
                clearTimeout(this.loadTimer);

                this.scaleFactor = typeof this.useScaleFactor === "function"
                    ? this.useScaleFactor(Math.round(this.map.getZoom()))
                    : 1;

                this.loadTimer = setTimeout(() => {
                    this.loadTiledLayer(false);
                }, this.zoom_changed_delay ?? 15);
            }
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

    setMap (opt) {
        this[!opt ? 'hide' : 'show']();
    }

    hide () {
        this.tiles.forEach(
            v=> {
                if (v) v?.setMap?.(null);
            }
        );
        this.hidden = true;
        this.deactivateEvents();
    }

    show () {
        this.hidden = false;
        this.loadTiledLayer(1);
        this.activateEvents();
    }

    remove () {
        this.tiles.forEach(
            v=> {
                if (v) v.setMap(null);
                v = null;
            }
        );
        this.deactivateEvents();
    }
}