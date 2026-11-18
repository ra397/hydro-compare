export function getLabel(oid) {
    return objectLabelMap.get(oid);
}

const objectLabelMap = new Map();
export function initObjectLabels(riverObjects) {
    for (const obj of riverObjects) {
        const { ifis_id: oid, src_id: label } = obj;
        objectLabelMap.set(oid, label);
    }
}