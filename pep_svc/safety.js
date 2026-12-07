/**
 * Checagem DETERMINÍSTICA de alergia — regra, não modelo.
 *
 * Cruza o texto do Plano com as alergias registradas no prontuário. Existe para que
 * o alerta de alergia não dependa de um LLM ter lido o prompt com atenção: o modelo
 * continua podendo alertar, mas esta camada roda sempre, inclusive quando a IA falha,
 * e roda de novo a cada edição da nota.
 *
 * LIMITES (deliberados, e que a interface precisa dizer ao médico):
 * - Só alergia. Interação medicamentosa NÃO é verificada por regra: exigiria uma base
 *   de interações, que este PoC não tem.
 * - Casamento por palavra. Não entende negação: "evitar dipirona" no Plano também
 *   dispara. É o lado seguro do erro — alerta a mais, nunca a menos.
 * - A tabela de classes abaixo é MÍNIMA e precisa de revisão clínica antes de qualquer
 *   uso real. Fármaco fora dela só é pego se o nome coincidir com a alergia registrada.
 */

function norm(s) {
    return String(s == null ? '' : s)
        .toLowerCase()
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '');
}

function escapeRe(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Palavra inteira no texto já normalizado (evita "aas" casar dentro de "faas").
function hasTerm(normText, term) {
    const t = norm(term).trim();
    if (!t) return false;
    return new RegExp('(^|[^a-z0-9])' + escapeRe(t) + '([^a-z0-9]|$)').test(normText);
}

/**
 * triggers: como a alergia costuma estar escrita no prontuário.
 * members:  fármacos/marcas da mesma classe (alerta de classe).
 * cross:    reatividade cruzada possível (alerta de menor força, mas visível).
 */
const ALLERGY_CLASSES = [
    {
        label: 'penicilinas',
        triggers: ['penicilina', 'penicilinas', 'betalactamico', 'betalactamicos', 'beta-lactamico', 'beta-lactamicos'],
        members: ['penicilina', 'amoxicilina', 'ampicilina', 'oxacilina', 'benzilpenicilina', 'benzetacil',
            'piperacilina', 'amoxil', 'clavulin', 'amoxicilina-clavulanato'],
        cross: ['cefalexina', 'cefazolina', 'cefadroxila', 'cefuroxima', 'ceftriaxona', 'cefepima', 'keflex']
    },
    {
        label: 'cefalosporinas',
        triggers: ['cefalosporina', 'cefalosporinas'],
        members: ['cefalexina', 'cefazolina', 'cefadroxila', 'cefuroxima', 'ceftriaxona', 'cefepima', 'keflex'],
        cross: ['amoxicilina', 'ampicilina', 'oxacilina', 'benzilpenicilina', 'benzetacil']
    },
    {
        label: 'dipirona (metamizol)',
        triggers: ['dipirona', 'metamizol', 'novalgina'],
        members: ['dipirona', 'metamizol', 'novalgina', 'neosaldina', 'lisador', 'dorflex', 'buscopan composto'],
        cross: []
    },
    {
        label: 'AINEs',
        triggers: ['aine', 'aines', 'anti-inflamatorio', 'anti-inflamatorios', 'antiinflamatorio', 'antiinflamatorios',
            'anti-inflamatorio nao esteroidal', 'aas', 'aspirina', 'acido acetilsalicilico'],
        members: ['ibuprofeno', 'diclofenaco', 'cetoprofeno', 'naproxeno', 'nimesulida', 'meloxicam', 'piroxicam',
            'tenoxicam', 'aceclofenaco', 'indometacina', 'cetorolaco', 'celecoxibe', 'etoricoxibe',
            'aas', 'aspirina', 'acido acetilsalicilico'],
        cross: []
    },
    {
        label: 'sulfas',
        triggers: ['sulfa', 'sulfas', 'sulfonamida', 'sulfonamidas'],
        members: ['sulfametoxazol', 'sulfadiazina', 'bactrim', 'sulfametoxazol-trimetoprima'],
        cross: []
    }
];

function classesFor(allergyNorm) {
    return ALLERGY_CLASSES.filter(c =>
        c.triggers.some(t => norm(t) === allergyNorm) ||
        c.members.some(m => norm(m) === allergyNorm)
    );
}

/**
 * @param {object|null} patient  registro do prontuário (ou null se não encontrado)
 * @param {string} text          texto a verificar (o Plano; ou a ditação crua se a IA falhou)
 * @returns {{checked:boolean, reason:string, allergiesOnRecord:number, alerts:Array}}
 */
function checkAllergies(patient, text) {
    if (!patient) {
        return {
            checked: false,
            reason: 'Paciente não encontrado no prontuário: alergias NÃO verificadas.',
            allergiesOnRecord: 0,
            alerts: []
        };
    }
    if (!Array.isArray(patient.allergies)) {
        return {
            checked: false,
            reason: 'Prontuário sem campo de alergias: alergias NÃO verificadas.',
            allergiesOnRecord: 0,
            alerts: []
        };
    }

    const allergies = patient.allergies.filter(a => typeof a === 'string' && a.trim());
    const normText = norm(text);
    const alerts = [];
    const seen = new Set();
    const push = (code, allergy, match, message) => {
        const key = code + '|' + norm(allergy) + '|' + norm(match);
        if (seen.has(key)) return;
        seen.add(key);
        alerts.push({ code, allergy, match, message });
    };

    allergies.forEach(allergy => {
        const a = norm(allergy).trim();

        if (hasTerm(normText, a)) {
            push('ALLERGY_DIRECT', allergy, allergy,
                `ALERGIA REGISTRADA: paciente alérgico a ${allergy}, e "${allergy}" aparece no texto conferido.`);
        }

        classesFor(a).forEach(cls => {
            cls.members.forEach(m => {
                if (norm(m) === a) return; // já coberto pelo casamento direto
                if (hasTerm(normText, m)) {
                    push('ALLERGY_CLASS', allergy, m,
                        `ALERGIA REGISTRADA: paciente alérgico a ${allergy}; "${m}" pertence à classe ${cls.label}.`);
                }
            });
            cls.cross.forEach(m => {
                if (hasTerm(normText, m)) {
                    push('ALLERGY_CROSS', allergy, m,
                        `POSSÍVEL REATIVIDADE CRUZADA: paciente alérgico a ${allergy}; "${m}" pode reagir de forma cruzada com ${cls.label}.`);
                }
            });
        });
    });

    return {
        checked: true,
        reason: allergies.length === 0
            ? 'Nenhuma alergia registrada no prontuário — confirme com o paciente.'
            : `Plano conferido contra ${allergies.length} alergia(s) registrada(s).`,
        allergiesOnRecord: allergies.length,
        alerts
    };
}

module.exports = { checkAllergies, norm, hasTerm, ALLERGY_CLASSES };
