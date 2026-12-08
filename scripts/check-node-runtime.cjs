'use strict';

// Minimum patched releases from the Node.js 21 October 2026 security advisory.
// Unknown major releases require an explicit review before this project uses them.
const MINIMUM_PATCHED_RELEASES = Object.freeze({
    22: Object.freeze([22, 23, 4]),
    24: Object.freeze([24, 22, 1]),
    26: Object.freeze([26, 12, 1])
});
const ENGINE_RANGE = '^22.23.4 || ^24.22.1 || ^26.12.1';
const PROJECT_RELEASE = '24.22.1';

function checkNodeVersion(version) {
    const match = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(String(version || ''));
    if (!match) return { ok: false, reason: 'invalid_or_prerelease' };
    const current = match.slice(1).map(Number);
    if (!current.every(Number.isSafeInteger)) return { ok: false, reason: 'invalid_or_prerelease' };
    const minimum = MINIMUM_PATCHED_RELEASES[current[0]];
    if (!minimum) return { ok: false, reason: 'unsupported_major' };
    const ok = current[1] > minimum[1]
        || (current[1] === minimum[1] && current[2] >= minimum[2]);
    return { ok, reason: ok ? 'patched_release' : 'security_patch_required' };
}

function main() {
    const result = checkNodeVersion(process.version);
    if (!result.ok) {
        console.error(`Version Node.js refusée : ${process.version}. Installez Node.js ${PROJECT_RELEASE} (version du projet) ou une version corrigée compatible : ${ENGINE_RANGE}.`);
        console.error('Le contrôle de sécurité empêche la préparation du site avec une version non corrigée ou non vérifiée.');
        process.exitCode = 1;
        return;
    }
    console.log(`Node.js ${process.version} : correctif de sécurité minimal présent.`);
}

if (require.main === module) main();

module.exports = { checkNodeVersion, MINIMUM_PATCHED_RELEASES, ENGINE_RANGE, PROJECT_RELEASE };
