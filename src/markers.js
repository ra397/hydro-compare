export class Markers {
    static globalClickHandlers = [];

    constructor(map, style, size) {
        this.map = map;
        this.data = new google.maps.Data({ map: map });
        this.clickHandlers = [];

        // Normal look for every marker in this collection
        this.data.setStyle({
            icon: this.#toIcon(style, size),
            shape: { type: "circle", coords: [size / 2, size / 2, size / 4] },
        });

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
        return this.data.getStyle().icon.url;
    }

    changeStyle(id, svg, size) {
        const feature = this.data.getFeatureById(id);
        if (!feature) return;

        this.data.overrideStyle(feature, { icon: this.#toIcon(svg, size) });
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