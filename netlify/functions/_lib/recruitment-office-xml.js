const { SaxesParser } = require('saxes');

// Parse every XML/relationship part; entity references and namespace aliases
// must have the same meaning here and in the document viewer.
function safeOfficeXml(text) {
    let safe = true;
    let depth = 0, nodes = 0;
    const parser = new SaxesParser({ xmlns: true });
    parser.on('doctype', () => { throw Error('UNSAFE_OFFICE_XML'); });
    parser.on('opentagstart', () => {
        if (++depth > 128 || ++nodes > 100000) throw Error('OFFICE_XML_LIMIT');
    });
    parser.on('closetag', () => { depth--; });
    parser.on('opentag', tag => {
        if (tag.local !== 'Relationship') return;
        const attrs = tag.attributes;
        if (Object.keys(attrs).length > 256) throw Error('OFFICE_XML_LIMIT');
        const mode = (attrs.TargetMode?.value || 'Internal').trim();
        if (mode.toLowerCase() !== 'external') return;
        const type = attrs.Type?.value || '';
        const target = attrs.Target?.value || '';
        // A normal CV may contain a clickable portfolio link. Automatically
        // resolved templates, images, OLE objects and network shares are denied.
        if (!/^https?:\/\/(?:schemas\.openxmlformats\.org\/officeDocument\/2006|purl\.oclc\.org\/ooxml\/officeDocument)\/relationships\/hyperlink$/.test(type)
            || !/^(?:https?:\/\/|mailto:)/i.test(target)) safe = false;
    });
    parser.on('error', error => { throw error; });
    parser.write(text).close();
    return safe;
}
module.exports = { safeOfficeXml };
