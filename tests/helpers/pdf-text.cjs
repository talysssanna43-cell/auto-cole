const decoder = new TextDecoder('windows-1252');

function decodeLiteral(value) {
    const bytes = [];
    for (let i = 0; i < value.length; i++) {
        if (value[i] !== '\\') { bytes.push(value.charCodeAt(i)); continue; }
        const tail = value.slice(i + 1), octal = tail.match(/^[0-7]{1,3}/);
        if (octal) { bytes.push(parseInt(octal[0], 8)); i += octal[0].length; continue; }
        const char = value[++i];
        bytes.push(({ n: 10, r: 13, t: 9, b: 8, f: 12 })[char] ?? char.charCodeAt(0));
    }
    return decoder.decode(Uint8Array.from(bytes));
}

function readPdfTextLines(pdf) {
    const source = Buffer.isBuffer(pdf) ? pdf.toString('binary') : pdf;
    return Array.from(source.matchAll(/BT \/F([12]) ([\d.]+) Tf ([\d.]+) ([\d.]+) Td \(((?:\\.|[^\\)])*)\) Tj ET/g), match => ({
        font: Number(match[1]), size: Number(match[2]), x: Number(match[3]), y: Number(match[4]), text: decodeLiteral(match[5])
    }));
}

function extractPdfText(pdf) { return readPdfTextLines(pdf).map(row => row.text).join('\n'); }

module.exports = { extractPdfText, readPdfTextLines };
