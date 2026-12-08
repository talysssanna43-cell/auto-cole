const { assertSessionActive, getBearerToken, getSupabaseAdmin, verifySession } = require('./_lib/auth');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');
const { isFinishedSlot, globalProfitability } = require('./_lib/analytics-metrics');
const { readVehicleRegistry, validVehicleId, dateOnly, parisDate } = require('./_lib/vehicle-registry');
const { calculateFleetProfitability, slotProduction } = require('./_lib/vehicle-profitability');
const { parseParisLocal } = require('./_lib/booking-date');
const { loadFixedExpenseVersions, fixedChargesForMonth, SHARED_VEHICLE_INSURANCE_ID } = require('./_lib/accounting-fixed-expenses');
const { normalizeInstructorName, isRetiredInstructor } = require('./_lib/instructor-visibility');

function parseDate(value, fallback) {
    const date = new Date(value || fallback);
    return Number.isNaN(date.getTime()) ? new Date(fallback) : date;
}

async function fetchAll(buildQuery) {
    const pageSize = 1000;
    const rows = [];
    for (let from = 0; from < 10000; from += pageSize) {
        const { data, error } = await buildQuery().range(from, from + pageSize - 1);
        if (error) throw error;
        rows.push(...(data || []));
        if (!data || data.length < pageSize) return rows;
    }
    // A truncated ledger would show a convincing but incorrect margin.
    throw new Error('PROFITABILITY_DATA_LIMIT_EXCEEDED');
}

function monthBounds(params = {}) {
    const now = new Date();
    const currentMonth = parisDate(now).slice(0, 7);
    const nextMonth = new Date(`${currentMonth}-15T12:00:00Z`);
    nextMonth.setUTCMonth(nextMonth.getUTCMonth() + 1);
    const fallbackStart = parseParisLocal(`${currentMonth}-01`, '00:00');
    const fallbackEnd = parseParisLocal(`${nextMonth.toISOString().slice(0, 7)}-01`, '00:00');
    const start = parseDate(params.start, fallbackStart.toISOString());
    const end = parseDate(params.end, fallbackEnd.toISOString());
    if (end <= start || end - start > 366 * 86400000) {
        const error = new Error('INVALID_PROFITABILITY_RANGE');
        error.statusCode = 400;
        throw error;
    }
    return { start, end };
}

function countWeekdays(start, end) {
    let count = 0;
    const cursor = new Date(`${parisDate(start)}T12:00:00Z`);
    const limit = new Date(`${parisDate(end)}T12:00:00Z`);
    while (cursor < limit) {
        const day = cursor.getUTCDay();
        if (day >= 1 && day <= 5) count += 1;
        cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
    return count;
}

function countOpenDays(start, end) {
    let count = 0;
    const cursor = new Date(`${parisDate(start)}T12:00:00Z`);
    const limit = new Date(`${parisDate(end)}T12:00:00Z`);
    while (cursor < limit) {
        if (cursor.getUTCDay() !== 0) count += 1;
        cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
    return count;
}

function normaliseName(value) {
    return String(value || '').trim() || 'Non attribue';
}

function isMissingColumnError(error) {
    const message = String(error?.message || '').toLowerCase();
    return ['PGRST204', '42703'].includes(error?.code)
        || message.includes('monthly_salary_charges') || message.includes('schema cache');
}

function isMissingSettingsTableError(error) {
    const message = String(error?.message || '').toLowerCase();
    return error?.code === '42P01' || error?.code === 'PGRST205' || message.includes('profitability_settings');
}

function moneyValue(value, fallback = 0) {
    if (value === null || value === undefined || value === '') return fallback;
    const number = Number(value);
    return Number.isFinite(number) && number >= 0 ? number : fallback;
}

const DAY_MS = 86400000;
const round = value => Number(value.toFixed(2));

function payrollApplies(profile, month) {
    const name = profile.prenom || profile.nom;
    if (profile.is_active !== true || isRetiredInstructor(name)) return false;
    const firstName = normalizeInstructorName(name).split(' ')[0];
    if (firstName === 'sammy' || (firstName === 'elodie' && month < '2027-01')) return false;
    const created = Date.parse(profile.created_at);
    return !Number.isFinite(created) || parisDate(created).slice(0, 7) <= month;
}

async function fetchInstructors(supabase) {
    const base = 'id,prenom,nom,email,is_active';
    for (const extra of [',monthly_salary_charges,created_at', ',monthly_salary_charges', ',created_at', '']) {
        try {
            return await fetchAll(() => supabase.from('instructors').select(base + extra).order('id'));
        } catch (error) {
            if (!extra || !isMissingColumnError(error)) throw error;
        }
    }
}

async function fetchProfitabilitySettings(supabase, endIso) {
    try {
        return await fetchAll(() => supabase.from('instructor_profitability_settings')
            .select('instructor_name,effective_date,hours_per_day,salary_and_social_charges,extra_fixed_charges,created_at')
            .lt('effective_date', parisDate(endIso))
            .order('effective_date', { ascending: true }).order('created_at', { ascending: true }));
    } catch (error) {
        if (isMissingSettingsTableError(error)) return [];
        throw error;
    }
}

function calendarDays(start, end) {
    const days = [];
    const limit = Date.parse(parisDate(end) + 'T12:00:00Z');
    for (let date = Date.parse(parisDate(start) + 'T12:00:00Z'); date < limit; date += DAY_MS) {
        const cursor = new Date(date);
        const day = cursor.toISOString().slice(0, 10);
        const monthDays = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 0)).getUTCDate();
        days.push({ day, month: day.slice(0, 7), weight: 1 / monthDays, weekday: cursor.getUTCDay() });
    }
    return days;
}

function fixedCostSummary(days, fixedHistory, monthlyInsurance) {
    const weights = new Map();
    for (const { month, weight } of days) weights.set(month, (weights.get(month) || 0) + weight);
    let fixedEntered = 0;
    let insuranceOverlap = 0;
    const sharedInsuranceMonths = new Set();
    const fixedRows = [];
    for (const [month, weight] of weights) {
        for (const charge of fixedChargesForMonth(fixedHistory.versions, month)) {
            const amount = round(charge.amount * weight);
            if (amount <= 0) continue;
            const sharedInsurance = charge.id === SHARED_VEHICLE_INSURANCE_ID;
            const overlap = sharedInsurance ? round(Math.min(amount, monthlyInsurance.get(month) || 0)) : 0;
            if (sharedInsurance) sharedInsuranceMonths.add(month);
            fixedEntered += amount;
            insuranceOverlap += overlap;
            fixedRows.push({ month, label: charge.label, category: charge.category, amount, overlap });
        }
    }
    return { fixedEntered: round(fixedEntered), insuranceOverlap: round(insuranceOverlap),
        fixedAdded: round(fixedEntered - insuranceOverlap), sharedInsuranceMonths, fixedRows };
}

function instructorCosts(profile, settings, days, currentMonth, historical) {
    let salary = 0, extra = 0, capacity = 0;
    let salaryMissing = false, capacityMissing = false;
    let activeSetting = null, index = 0;
    for (const { day, month, weight, weekday } of days) {
        while (index < settings.length && settings[index].effective_date <= day) activeSetting = settings[index++];
        const payroll = profile && payrollApplies(profile, month);
        if (!payroll && !historical) continue;
        const historicalSalary = moneyValue(activeSetting?.salary_and_social_charges, null);
        const currentSalary = payroll ? moneyValue(profile.monthly_salary_charges, null) : null;
        const monthlySalary = payroll && month >= currentMonth ? currentSalary : historicalSalary ?? currentSalary;
        if (monthlySalary === null) salaryMissing = true;
        else salary += monthlySalary * weight;
        extra += moneyValue(activeSetting?.extra_fixed_charges) * weight;
        const dailyHours = moneyValue(activeSetting?.hours_per_day, null);
        if (dailyHours === null) capacityMissing = true;
        else if (weekday > 0 && weekday < 6) capacity += dailyHours;
    }
    return { salaryAndSocialCharges: salaryMissing && salary === 0 ? null : round(salary), salaryMissing,
        extraFixedCharges: round(extra), fixedCharges: round(salary + extra),
        hoursPerDay: moneyValue(activeSetting?.hours_per_day, null), capacityHours: capacityMissing ? null : round(capacity) };
}

exports.handler = async (event) => {
    const options = handleOptions(event);
    if (options) return options;
    if (!['GET', 'POST'].includes(event.httpMethod)) {
        return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
    }

    try {
        const session = verifySession(getBearerToken(event), ['admin']);
        const supabase = getSupabaseAdmin();
        await assertSessionActive(session, supabase);

        if (event.httpMethod === 'POST') {
            const body = parseJsonBody(event);
            if (!body) return response(400, { ok: false, error: 'INVALID_JSON' });

            const instructorName = normaliseName(body.instructor_name);
            const motif = String(body.motif || '').trim();
            const montant = Number(body.montant);
            const date = String(body.date || '').trim();
            const photoUrl = String(body.photo_url || '').trim() || null;
            const vehicleId = String(body.vehicle_id || '').trim() || null;
            const costKind = String(body.vehicle_cost_kind || 'unplanned');

            if (!motif || !Number.isFinite(montant) || montant <= 0 || !dateOnly(date)) {
                return response(400, { ok: false, error: 'INVALID_EXPENSE' });
            }
            if (!['insurance','financing','energy','other','unplanned'].includes(costKind) || (!vehicleId && costKind !== 'unplanned')) {
                return response(400, { ok: false, error: 'INVALID_VEHICLE_COST_KIND' });
            }
            if (vehicleId) {
                const registry = await readVehicleRegistry(supabase, { includeRetired: true });
                if (!validVehicleId(vehicleId) || !registry.some(vehicle => vehicle.id === vehicleId)) {
                    return response(400, { ok: false, error: 'INVALID_VEHICLE' });
                }
            }

            const { data, error } = await supabase
                .from('expenses')
                .insert({
                    instructor_name: instructorName === 'Non attribue' ? null : instructorName,
                    motif,
                    montant,
                    date,
                    photo_url: photoUrl,
                    vehicle_id: vehicleId,
                    vehicle_cost_kind: costKind
                })
                .select('*')
                .single();

            if (error) throw error;
            return response(200, { ok: true, expense: data });
        }

        const { start, end } = monthBounds(event.queryStringParameters || {});
        const hourlyRate = Number(event.queryStringParameters?.hourlyRate ?? 45);
        if (!Number.isFinite(hourlyRate) || hourlyRate < 0) return response(400, { ok: false, error: 'INVALID_HOURLY_RATE' });
        const startIso = start.toISOString();
        const endIso = end.toISOString();
        const weekdays = countWeekdays(start, end);
        const openDays = countOpenDays(start, end);
        const days = calendarDays(start, end);

        const [instructors, slots, expenses, bonuses, settingsRows, fleet, fixedHistory] = await Promise.all([
            fetchInstructors(supabase),
            fetchAll(() => supabase
                .from('slots')
                .select('id, start_at, end_at, status, instructor, notes')
                .gte('start_at', startIso)
                .lt('start_at', endIso)
                .order('start_at', { ascending: true })),
            fetchAll(() => supabase
                .from('expenses')
                .select('id, motif, montant, date, created_at, instructor_name, photo_url, vehicle_id, vehicle_cost_kind')
                .gte('date', parisDate(start))
                .lt('date', parisDate(end))
                .order('date', { ascending: false })),
            fetchAll(() => supabase
                .from('instructor_bonuses')
                .select('id, instructor, bonus_amount, status, period_start, period_end, updated_at, created_at')
                .order('updated_at', { ascending: false })),
            fetchProfitabilitySettings(supabase, endIso),
            readVehicleRegistry(supabase, { includeRetired: true }),
            loadFixedExpenseVersions(supabase)
        ]);

        const nowMs = Date.now();
        const currentMonth = parisDate(new Date(nowMs)).slice(0, 7);
        const fleetProfitability = calculateFleetProfitability({ vehicles: fleet, slots, expenses, start: startIso, end: endIso, nowMs, fallbackHourlyRate: hourlyRate });
        const overhead = fixedCostSummary(days, fixedHistory, fleetProfitability.monthlyInsurance);
        const months = new Set(days.map(({ month }) => month));
        const byInstructor = new Map();
        const aliases = new Map();
        const settingsByInstructor = new Map();

        function registerAlias(alias, identity) {
            const key = normalizeInstructorName(alias);
            if (!key) return;
            if (!aliases.has(key)) aliases.set(key, identity);
            else if (aliases.get(key) !== identity) aliases.set(key, null);
        }

        const roster = instructors.map((profile) => {
            const fullName = [profile.prenom, profile.nom].filter(Boolean).join(' ');
            const identity = { profile, fullName, label: normaliseName(profile.prenom || fullName || profile.email) };
            for (const name of [profile.prenom, fullName, profile.email]) registerAlias(name, identity);
            return identity;
        });

        function identityFor(name) {
            const key = normalizeInstructorName(name);
            if (!key) return null;
            if (!aliases.has(key)) aliases.set(key, { profile: null, label: normaliseName(name), fullName: normaliseName(name) });
            return aliases.get(key);
        }

        for (const setting of settingsRows) {
            const identity = identityFor(setting.instructor_name);
            if (!identity) continue;
            if (!settingsByInstructor.has(identity)) settingsByInstructor.set(identity, []);
            settingsByInstructor.get(identity).push(setting);
        }

        function instructorRow(identity, historical) {
            if (!byInstructor.has(identity)) {
                const profile = identity.profile;
                const settings = settingsByInstructor.get(identity) || [];
                const label = aliases.get(normalizeInstructorName(identity.label)) === null ? identity.fullName : identity.label;
                byInstructor.set(identity, {
                    instructor: label, fullName: identity.fullName || label, email: profile?.email || null, historical,
                    ...instructorCosts(profile, settings, days, currentMonth, historical),
                    hours: 0, slots: 0, revenue: 0, expenses: 0, bonuses: 0, expenseRows: []
                });
            }
            return byInstructor.get(identity);
        }

        for (const identity of roster) {
            if ([...months].some(month => payrollApplies(identity.profile, month))) instructorRow(identity, false);
        }

        const unassigned = { label: 'Non attribue', fullName: 'Non attribue', profile: null };
        function unassignedRow() {
            return instructorRow(unassigned, false);
        }

        for (const slot of slots) {
            if (!isFinishedSlot(slot, nowMs)) continue;
            const identity = identityFor(slot.instructor);
            const row = identity ? instructorRow(identity, true) : unassignedRow();
            if (!identity) {
                row.salaryMissing = true;
                row.salaryAndSocialCharges = null;
            }
            const production = slotProduction(slot, fleet, hourlyRate);
            row.slots += 1;
            row.hours += production.hours;
            row.revenue += production.revenue;
        }

        for (const expense of expenses) {
            const row = byInstructor.get(identityFor(expense.instructor_name)) || unassignedRow();
            const amount = moneyValue(expense.montant);
            row.expenses += amount;
            row.expenseRows.push({ ...expense, montant: amount });
        }

        for (const bonus of bonuses) {
            const bonusDate = new Date(bonus.period_end || bonus.updated_at || bonus.created_at);
            if (Number.isNaN(bonusDate.getTime()) || bonusDate < start || bonusDate >= end) continue;
            const amount = moneyValue(bonus.bonus_amount);
            if (amount === 0) continue;
            const row = byInstructor.get(identityFor(bonus.instructor)) || unassignedRow();
            row.bonuses += amount;
        }

        const rows = [...byInstructor.values()].filter(row => row.slots || row.fixedCharges || row.expenses || row.bonuses || row.salaryMissing)
            .map(row => {
                const totalCharges = round(row.fixedCharges + row.expenses + row.bonuses);
                const knownProfitability = round(row.revenue - totalCharges);
                const costsComplete = !row.salaryMissing;
                const activityRate = row.capacityHours > 0 ? row.hours / row.capacityHours * 100 : null;
                return {
                    ...row, weekdays, costsComplete, knownProfitability, totalCharges,
                    hours: round(row.hours), revenue: round(row.revenue), expenses: round(row.expenses), bonusCharges: round(row.bonuses),
                    activityRate: activityRate === null ? null : Number(activityRate.toFixed(1)),
                    breakEvenHours: costsComplete && hourlyRate > 0 ? round(totalCharges / hourlyRate) : null,
                    profitability: costsComplete ? knownProfitability : null
                };
            }).sort((a, b) => b.knownProfitability - a.knownProfitability);

        const vehicles = fleetProfitability.vehicles.sort((a, b) => b.knownProfitability - a.knownProfitability);
        const sum = (items, field) => round(items.reduce((total, row) => total + (row[field] || 0), 0));
        const staffPartial = rows.some(row => !row.costsComplete);
        const vehiclePartial = vehicles.some(vehicle => vehicle.missingCostFields.some(field => {
            if (field === 'monthly_insurance') {
                return vehicle.insuranceMissingMonths.some(month => !overhead.sharedInsuranceMonths.has(month));
            }
            return field !== 'daily_capacity_hours';
        }));
        const warnings = new Set(fleetProfitability.warnings);
        if (staffPartial) warnings.add('INCOMPLETE_INSTRUCTOR_COSTS');
        if (!fixedHistory.writable) warnings.add('FIXED_EXPENSES_MIGRATION_REQUIRED');

        const instructorTotals = { hours: sum(rows, 'hours'), revenue: sum(rows, 'revenue'),
            expenses: sum(rows, 'totalCharges'), profitability: sum(rows, 'knownProfitability'), partial: staffPartial };
        const vehicleTotals = { hours: sum(vehicles, 'hours'), revenue: sum(vehicles, 'revenue'),
            expenses: sum(vehicles, 'totalCharges'), profitability: sum(vehicles, 'knownProfitability'),
            partial: vehicles.some(vehicle => !vehicle.costsComplete) };
        const global = globalProfitability(rows, vehicles);
        const totalExpenses = round(global.expenses + overhead.fixedAdded);
        const costBreakdown = {
            staff: round(sum(rows, 'fixedCharges') + sum(rows, 'bonusCharges')),
            oneOff: sum(rows, 'expenses'), vehicleEstimates: sum(vehicles, 'costsNotInLedger'),
            fixedEntered: overhead.fixedEntered, insuranceOverlap: overhead.insuranceOverlap, fixedAdded: overhead.fixedAdded
        };

        return response(200, {
            ok: true,
            range: { start: startIso, end: endIso },
            hourlyRate,
            capacity: {
                weekdays,
                openDays,
                dailyHours: null,
                hours: rows.some(row => row.capacityHours === null) ? null : sum(rows, 'capacityHours'),
                vehicleDailyHours: null, // Each vehicle has its own dated capacity setting.
                vehicleHours: fleetProfitability.capacityHours,
                vehiclesCount: fleetProfitability.activeVehicleCount
            },
            rows,
            vehicles,
            vehicleUnassigned: fleetProfitability.unassigned,
            fixedExpenseRows: overhead.fixedRows,
            warnings: [...warnings],
            profitabilityBasis: 'finished_lessons_hourly_estimate_not_cash_receipts',
            totals: {
                instructors: instructorTotals,
                vehicles: vehicleTotals,
                ...global,
                expenses: totalExpenses,
                profitability: round(global.revenue - totalExpenses),
                costBreakdown,
                partial: staffPartial || vehiclePartial || !fixedHistory.writable
            }
        });
    } catch (error) {
        const authErrors = ['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'FORBIDDEN', 'ACCOUNT_DISABLED'];
        const status = authErrors.includes(error.message) ? 401 : error.statusCode || 500;
        console.error('admin-profitability-data:', error.message);
        return response(status, { ok: false, error: status === 401 ? 'AUTH_REQUIRED' : status === 424 ? error.message : 'PROFITABILITY_LOAD_FAILED' });
    }
};

