export class Markers {
    static globalClickHandlers = [];

    #icon;
    #shape;
    #filter = null;
    #styleFn = (feature) => ({
        icon: this.#icon,
        shape: this.#shape,
        visible: this.#filter ? this.#filter(feature.getId()) : true,
    });

    constructor(map, style, size) {
        this.map = map;
        this.data = new google.maps.Data({ map: map });
        this.clickHandlers = [];

        // Normal look for every marker in this collection; markers rejected
        // by the filter (see setFilter) are hidden.
        this.#icon = this.#toIcon(style, size);
        this.#shape = { type: "circle", coords: [size / 2, size / 2, size / 4] };
        this.data.setStyle(this.#styleFn);

        // When a marker is clicked, tell the user's functions
        this.data.addListener("click", (event) => {
            const id = event.feature.getId();
            this.clickHandlers.forEach((fn) => fn(id));
            Markers.globalClickHandlers.forEach((fn) => fn(id, this));
        });
    }

    // Add a marker. Same id again = replaces the old one.
    add(id, lat, lng) {
        this.data.add({ id: id, geometry: { lat: lat, lng: lng } });
    }

    // Register a function that receives the clicked marker id
    onClick(fn) {
        this.clickHandlers.push(fn);
    }

    static onGlobalClick(fn) {
        Markers.globalClickHandlers.push(fn);
    }

    getStyle() {
        return this.#icon.url;
    }

    /**
     * Shows only markers whose id passes `fn`; null shows every marker.
     * Independent of per-marker style overrides and of hideAll/showAll.
     */
    setFilter(fn) {
        if (fn === this.#filter) return;
        this.#filter = fn;
        this.data.setStyle(this.#styleFn); // re-evaluates every feature
    }

    // extra: other Data style options for this marker, e.g. { zIndex }
    changeStyle(id, svg, size, extra = {}) {
        const feature = this.data.getFeatureById(id);
        if (!feature) return;

        this.data.overrideStyle(feature, { icon: this.#toIcon(svg, size), ...extra });
    }

    // Restore one marker to the collection's default style
    restoreStyle(id) {
        const feature = this.data.getFeatureById(id);
        if (!feature) return;

        this.data.revertStyle(feature);
    }

    hideAll() {
        this.data.setMap(null);
    }

    showAll() {
        this.data.setMap(this.map);
    }

    #toIcon(svg, size) {
        return {
            url: "data:image/svg+xml;charset=UTF-8," + encodeURIComponent(svg),
            anchor: new google.maps.Point(size / 2, size / 2),
        };
    }
}