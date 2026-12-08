const { isFinishedSlot } = require('./analytics-metrics');
const { parisDate, currentVehicleCosts } = require('./vehicle-registry');

const round = value => Math.round((value + Number.EPSILON) * 100) / 100;
const money = value => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value)) && Number(value) >= 0 ? Number(value) : null;
const calendarDate = value => /^\d{4}-\d{2}-\d{2}$/.test(String(value || '')) ? value : parisDate(value);
const dateNumber = date => Date.parse(`${date}T12:00:00Z`);
const nextDate = date => new Date(dateNumber(date) + 86400000).toISOString().slice(0, 10);
const monthDays = date => new Date(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)), 0)).getUTCDate();
const normalize = value => String(value || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

function legacyVehicleAliases(value) {
    const text = normalize(value), ids = new Set();
    if (/\b(?:ew\s*426\s*sr|c3\s*(?:n(?:umero)?\s*)?1)\b/.test(text)) ids.add('c3-1');
    if (/\bc3\s*(?:(?:n(?:umero)?\s*)?2|permis)\b/.test(text)) ids.add('c3-2');
    // The old C4 is auto n°1. A suffixed model such as C4-2 is not that alias.
    if ((/\bc4(?![a-z0-9-])/i.test(String(value || '')) && /\bc4\b(?!\s*(?:n\s*)?[0-9]+\b)/.test(text))
        || /\b(?:boite\s+)?auto(?:matique)?\s*(?:n(?:umero)?\s*)?1\b/.test(text)) ids.add('c4');
    if (/\b(?:boite\s+)?auto(?:matique)?\s*(?:n(?:umero)?\s*)?2\b/.test(text)) ids.add('auto-2');
    return [...ids];
}

function activeOn(vehicle, date) {
    // Retirement is an exclusive date. is_active describes the present, not the past.
    return date >= (vehicle.active_from || '1900-01-01') && (!vehicle.retired_on || date < vehicle.retired_on);
}

function vehicleForRecord(record, vehicles) {
    const explicit = record.vehicle_id || record.vehicleId;
    if (explicit) return vehicles.find(vehicle => vehicle.id === explicit) || null;
    const text = String(record.notes || '');
    const markers = [...text.matchAll(/\bvehicle:([a-z0-9][a-z0-9-]{0,63})(?=\b|\])/gi)].map(match => match[1].toLowerCase());
    if (markers.length) {
        const distinct = [...new Set(markers)];
        return distinct.length === 1 ? vehicles.find(vehicle => vehicle.id === distinct[0]) || null : null;
    }
    const provided = [record.vehicle, record.vehicule, record.vehicle_name, record.vehicle_plate, record.plaque].filter(Boolean);
    const candidates = provided.map(normalize);
    const combined = [text, record.motif, ...provided].filter(Boolean).join(' ');
    const haystack = ` ${normalize(combined)} `;
    const aliases = legacyVehicleAliases(combined);
    const matches = vehicles.filter(vehicle => {
        if (aliases.includes(vehicle.id)) return true;
        if (candidates.includes(normalize(vehicle.id))) return true;
        const identities = [vehicle.name, vehicle.registration].filter(Boolean).map(normalize);
        return identities.some(identity => candidates.includes(identity)
            || (identity.length >= 2 && !/^(?:c4|c3\s*(?:n\s*)?[12]?)$/.test(identity) && haystack.includes(` ${identity} `)));
    });
    // Transmission and today's instructor preference cannot identify a historical car.
    return matches.length === 1 ? matches[0] : null;
}

function slotProduction(slot, vehicles, fallbackHourlyRate = 45) {
    const hours = Math.max(0, (Date.parse(slot.end_at) - Date.parse(slot.start_at)) / 3600000);
    const vehicle = vehicleForRecord(slot, vehicles);
    const setting = vehicle ? currentVehicleCosts(vehicle, parisDate(slot.start_at)) : null;
    const configuredRate = money(setting?.hourly_rate);
    const rate = configuredRate ?? money(fallbackHourlyRate) ?? 0;
    return { vehicle, hours, rate, revenue: hours * rate, estimatedRate: configuredRate === null, setting };
}

function calculateFleetProfitability({ vehicles = [], slots = [], expenses = [], start, end, nowMs = Date.now(), fallbackHourlyRate = 45 }) {
    const startDate = calendarDate(start), endDate = calendarDate(end);
    const rows = new Map();
    const warnings = new Set();
    const monthlyInsurance = new Map();
    const unassigned = { hours: 0, slots: 0, revenue: 0, expenses: 0, slotIds: [], expenseIds: [] };
    const finished = slots.filter(slot => isFinishedSlot(slot, nowMs) && Date.parse(slot.start_at) >= Date.parse(start) && Date.parse(slot.start_at) < Date.parse(end));
    function ensure(vehicle) {
        if (!rows.has(vehicle.id)) rows.set(vehicle.id, {
            id: vehicle.id, name: vehicle.name, registration: vehicle.registration || null,
            transmission: vehicle.transmission, label: vehicle.transmission === 'auto' ? 'BA' : 'BM',
            activeFrom: vehicle.active_from, retiredOn: vehicle.retired_on || null,
            hours: 0, slots: 0, revenue: 0, expenses: 0, expenseRows: [],
            capacityHours: 0, openDays: 0, activeDays: 0, insurance: 0, financing: 0, otherCosts: 0, energy: 0,
            missingCostFields: new Set(), costSources: new Set(), buckets: new Map(), hourlyRate: null
        });
        return rows.get(vehicle.id);
    }
    function bucketFor(row, date) {
        const key = date.slice(0, 7);
        if (!row.buckets.has(key)) row.buckets.set(key, { estimated: { insurance: 0, financing: 0, other: 0, energy: 0 }, actual: {}, insuranceMissing: false });
        return row.buckets.get(key);
    }
    function takeCost(row, setting, field, date, multiplier, category) {
        const value = money(setting?.[field]);
        const bucket = bucketFor(row, date);
        // The registry migration copied the agency's shared insurance onto each legacy car.
        // Keep it in the accounting charges only, unless a car has a confirmed individual cost.
        if (category === 'insurance' && (value === null || setting?.cost_source === 'legacy-settings')) {
            bucket.insuranceMissing = true;
            return;
        }
        if (value === null) { row.missingCostFields.add(field); return; }
        bucket.estimated[category] += value * multiplier;
    }
    for (let date = startDate; date < endDate; date = nextDate(date)) {
        for (const vehicle of vehicles) {
            if (!activeOn(vehicle, date)) continue;
            const row = ensure(vehicle), setting = currentVehicleCosts(vehicle, date);
            row.activeDays++;
            if (setting?.cost_source) row.costSources.add(setting.cost_source);
            const dailyCapacity = money(setting?.daily_capacity_hours);
            if (new Date(dateNumber(date)).getUTCDay() !== 0) {
                row.openDays++;
                if (dailyCapacity === null) row.missingCostFields.add('daily_capacity_hours');
                else row.capacityHours += dailyCapacity;
            }
            takeCost(row, setting, 'monthly_insurance', date, 1 / monthDays(date), 'insurance');
            takeCost(row, setting, 'monthly_financing', date, 1 / monthDays(date), 'financing');
            takeCost(row, setting, 'monthly_other_costs', date, 1 / monthDays(date), 'other');
            if (money(setting?.hourly_rate) === null) row.missingCostFields.add('hourly_rate');
            if (money(setting?.energy_cost_per_hour) === null) row.missingCostFields.add('energy_cost_per_hour');
            row.hourlyRate = money(setting?.hourly_rate);
        }
    }
    for (const slot of finished) {
        const production = slotProduction(slot, vehicles, fallbackHourlyRate);
        if (!production.vehicle) {
            unassigned.hours += production.hours; unassigned.slots++; unassigned.revenue += production.revenue; unassigned.slotIds.push(slot.id);
            continue;
        }
        const row = ensure(production.vehicle), date = parisDate(slot.start_at);
        row.hours += production.hours; row.slots++; row.revenue += production.revenue;
        if (production.estimatedRate) row.missingCostFields.add('hourly_rate');
        if (!activeOn(production.vehicle, date)) warnings.add('LESSON_OUTSIDE_VEHICLE_ACTIVITY');
        takeCost(row, production.setting, 'energy_cost_per_hour', date, production.hours, 'energy');
    }
    for (const expense of expenses) {
        const date = String(expense.date || '').slice(0, 10);
        if (date < startDate || date >= endDate) continue;
        const amount = money(expense.montant) ?? 0;
        const vehicle = vehicleForRecord(expense, vehicles);
        if (!vehicle) { unassigned.expenses += amount; unassigned.expenseIds.push(expense.id); continue; }
        const row = ensure(vehicle), bucket = bucketFor(row, date);
        row.expenses += amount; row.expenseRows.push({ ...expense, montant: amount, vehicle_id: vehicle.id });
        const kind = expense.vehicle_cost_kind || 'unplanned';
        // An actual invoice replaces that month's estimate for its explicit category.
        // Unclassified invoices are additional costs, never guessed from their wording.
        const category = ['insurance', 'financing', 'energy', 'other'].includes(kind) ? kind : 'unplanned';
        bucket.actual[category] = (bucket.actual[category] || 0) + amount;
    }
    const result = [...rows.values()].map(row => {
        let unplanned = 0;
        const insuranceMissingMonths = [];
        for (const [month, bucket] of row.buckets) {
            const insurance = bucket.actual.insurance ?? bucket.estimated.insurance;
            row.insurance += insurance;
            monthlyInsurance.set(month, (monthlyInsurance.get(month) || 0) + insurance);
            if (bucket.actual.insurance === undefined && bucket.insuranceMissing) insuranceMissingMonths.push(month);
            row.financing += bucket.actual.financing ?? bucket.estimated.financing;
            row.otherCosts += bucket.actual.other ?? bucket.estimated.other;
            row.energy += bucket.actual.energy ?? bucket.estimated.energy;
            unplanned += bucket.actual.unplanned || 0;
        }
        if (insuranceMissingMonths.length) row.missingCostFields.add('monthly_insurance');
        const totalCharges = row.insurance + row.financing + row.otherCosts + row.energy + unplanned;
        const knownProfitability = row.revenue - totalCharges;
        const complete = row.missingCostFields.size === 0;
        const { buckets, missingCostFields, costSources, ...publicRow } = row;
        const costValues = Object.fromEntries(['hours','revenue','expenses','insurance','financing','otherCosts','energy','capacityHours'].map(key => [key, round(row[key])]));
        return { ...publicRow, ...costValues, totalCharges: round(totalCharges),
            fixedCharges: round(row.insurance + row.financing + row.otherCosts),
            costsNotInLedger: round(totalCharges - row.expenses),
            profitability: complete ? round(knownProfitability) : null, knownProfitability: round(knownProfitability),
            costsComplete: complete, missingCostFields: [...missingCostFields], insuranceMissingMonths, costSources: [...costSources],
            breakEvenHours: complete && row.hourlyRate > 0 ? round(totalCharges / row.hourlyRate) : null,
            activityRate: row.capacityHours > 0 ? round(row.hours / row.capacityHours * 100) : 0
        };
    });
    if (unassigned.slots) warnings.add('UNASSIGNED_VEHICLE_LESSONS');
    if (unassigned.expenseIds.length) warnings.add('EXPENSES_WITHOUT_VEHICLE');
    if (result.some(row => !row.costsComplete)) warnings.add('INCOMPLETE_VEHICLE_COSTS');
    return { vehicles: result, unassigned: { ...unassigned, hours: round(unassigned.hours), revenue: round(unassigned.revenue), expenses: round(unassigned.expenses) },
        warnings: [...warnings], monthlyInsurance, capacityHours: round(result.reduce((sum, row) => sum + row.capacityHours, 0)),
        activeVehicleCount: result.filter(row => row.activeDays > 0).length };
}

module.exports = { activeOn, calendarDate, vehicleForRecord, slotProduction, calculateFleetProfitability };
