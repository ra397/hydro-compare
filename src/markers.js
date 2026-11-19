export class Markers {
    static selected = null;
    static globalClickHandlers = [];

    constructor(map, style, selectedStyle, size) {
        this.map = map;
        this.data = new google.maps.Data({ map: map });
        this.clickHandlers = [];
        this.selectedIcon = this.#toIcon(selectedStyle, size);

        // Normal look for every marker in this collection
        this.data.setStyle({
            icon: this.#toIcon(style, size),
            shape: { type: "circle", coords: [size / 2, size / 2, size / 4] },
        });

        // When a marker is clicked: select it, then tell the user's functions
        this.data.addListener("click", (event) => {
            const id = event.feature.getId();
            this.select(id);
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

    // Select a marker in this collection (unselects any other, in any collection)
    select(id) {
        Markers.clearSelection();

        const feature = this.data.getFeatureById(id);
        if (!feature) return;

        this.data.overrideStyle(feature, { icon: this.selectedIcon, zIndex: 999 });
        Markers.selected = { collection: this, id: id };
    }

    getStyle() {
        return this.data.getStyle().icon.url;
    }

    changeStyle(id, svg, size) {
        const feature = this.data.getFeatureById(id);
        if (!feature) return;

        this.data.overrideStyle(feature, { icon: this.#toIcon(svg, size) });
    }

    resetStyles() {
        this.data.revertStyle();
    }

    // Unselect whatever is selected, in whichever collection
    static clearSelection() {
        const current = Markers.selected;
        if (current) {
            current.collection.data.revertStyle();
            Markers.selected = null;
        }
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