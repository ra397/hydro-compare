import './markerLegend.css';

export class MarkerLegend {
    #style;
    #categories;          // [{ name, entries: [{ key, label, icon }] }]
    #visible = new Set(); // keys currently shown

    /**
     * @param {HTMLElement} container
     * @param {{ title?: string, categories: { name: string, entries: { key: string, label: string, icon: string, visible?: boolean }[] }[] }} config
     */
    constructor(container, { title, categories }) {
        this.container = container;
        this.title = title;
        this.#categories = categories;

        for (const { entries } of categories) {
            for (const entry of entries) {
                if (entry.visible) this.#visible.add(entry.key);
            }
        }

        this.#injectCSS();
        this.render();
    }

    show(key) { this.setVisible(key, true); }
    hide(key) { this.setVisible(key, false); }

    setVisible(key, visible) {
        visible ? this.#visible.add(key) : this.#visible.delete(key);
        this.render();
    }

    render() {
        const children = [this.#style];

        if (this.title) {
            const titleEl = document.createElement('div');
            titleEl.classList.add('title');
            titleEl.textContent = this.title;
            children.push(titleEl);
        }

        for (const { name, entries } of this.#categories) {
            const shown = entries.filter(e => this.#visible.has(e.key));
            if (shown.length === 0) continue;

            const categoryEl = document.createElement('div');
            categoryEl.classList.add('category');

            const headingEl = document.createElement('div');
            headingEl.classList.add('category-name');
            headingEl.textContent = name;
            categoryEl.appendChild(headingEl);

            for (const { icon, label } of shown) {
                const rowEl = document.createElement('div');
                rowEl.classList.add('row');

                const img = document.createElement('img');
                img.src = icon;
                img.alt = '';

                const labelEl = document.createElement('span');
                labelEl.textContent = label;

                rowEl.append(img, labelEl);
                categoryEl.appendChild(rowEl);
            }

            children.push(categoryEl);
        }

        const isEmpty = children.length === 1 + (this.title ? 1 : 0);
        this.container.classList.toggle('hidden', isEmpty);
        this.container.replaceChildren(...children);
    }

    #injectCSS() {
        this.#style = document.createElement('style');
        this.#style.textContent = `
            @scope {
                :scope {
                    background-color: #fff;
                    border-radius: 10px;
                    padding: 10px;
                    width: 175px;
                    font-size: 14px;
                }
            }
            
            .category {
                margin-bottom: 10px;
            }
            
            .category-name {
                font-weight: bold;
                margin-bottom: 5px;
                color: #ffcd00;
                background: #000;
                padding: .35em 3ch .35em 1.5ch;
                font-family: "Antonio", sans-serif;
            }
            
            .row {
                display: flex;
                align-items: center;    
            }
            
            .hidden {
                display: none;
            }
        `;
        this.container.appendChild(this.#style);
    }
}