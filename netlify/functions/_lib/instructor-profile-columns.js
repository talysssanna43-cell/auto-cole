// During an additive migration, retry only the optional column named by a
// genuine missing-column response. Permission and network failures propagate.
function missingOptionalColumn(error, optionalColumns) {
    const code = String(error?.code || '');
    const message = `${error?.message || ''} ${error?.details || ''}`;
    if (code && !['42703', 'PGRST204'].includes(code)) return null;
    if (!code && !/column[\s\S]*does not exist|could not find[\s\S]*column/i.test(message)) return null;
    return optionalColumns.find(column => new RegExp(`\\b${column}\\b`, 'i').test(message)) || null;
}

async function withInstructorColumns(read, columns, optionalColumns) {
    let selected = [...columns];
    for (;;) {
        try { return await read(selected.join(',')); }
        catch (error) {
            const missing = missingOptionalColumn(error, optionalColumns.filter(column => selected.includes(column)));
            if (!missing) throw error;
            selected = selected.filter(column => column !== missing);
        }
    }
}

module.exports = { missingOptionalColumn, withInstructorColumns };
