// Rodar: npm test  (dentro de pep_svc)
const test = require('node:test');
const assert = require('node:assert/strict');
const { checkAllergies } = require('../safety');

const penicilina = { allergies: ['Penicilina'] };
const dipirona = { allergies: ['Dipirona'] };

test('alergia citada pelo nome no plano dispara alerta direto', () => {
    const r = checkAllergies(dipirona, 'Dipirona 1g 6/6h se dor.');
    assert.equal(r.checked, true);
    assert.equal(r.alerts.length, 1);
    assert.equal(r.alerts[0].code, 'ALLERGY_DIRECT');
});

test('fármaco da mesma classe dispara alerta de classe (penicilina -> amoxicilina)', () => {
    const r = checkAllergies(penicilina, 'Amoxicilina 500mg 8/8h por 7 dias.');
    assert.deepEqual(r.alerts.map(a => a.code), ['ALLERGY_CLASS']);
    assert.match(r.alerts[0].message, /amoxicilina/);
});

test('marca comercial que contém o fármaco dispara (dipirona -> Dorflex, Novalgina)', () => {
    const r = checkAllergies(dipirona, 'Dorflex 1cp 8/8h. Novalgina se febre.');
    assert.deepEqual(r.alerts.map(a => a.match).sort(), ['dorflex', 'novalgina']);
});

test('reatividade cruzada é sinalizada como tal (penicilina -> cefalexina)', () => {
    const r = checkAllergies(penicilina, 'Cefalexina 500mg 6/6h.');
    assert.deepEqual(r.alerts.map(a => a.code), ['ALLERGY_CROSS']);
});

test('acento e caixa não escondem o fármaco', () => {
    const r = checkAllergies({ allergies: ['AINEs'] }, 'CETOPROFENO 100 mg EV; ácido acetilsalicílico 100mg.');
    assert.deepEqual(r.alerts.map(a => a.match).sort(), ['acido acetilsalicilico', 'cetoprofeno']);
});

test('casamento é por palavra inteira: "aas" não casa dentro de outra palavra', () => {
    const r = checkAllergies({ allergies: ['AAS'] }, 'Orientadas baastante medidas posturais.');
    assert.equal(r.alerts.length, 0);
});

test('alergia registrada pelo nome do fármaco alcança a classe (amoxicilina -> ampicilina)', () => {
    const r = checkAllergies({ allergies: ['Amoxicilina'] }, 'Ampicilina 1g EV.');
    assert.deepEqual(r.alerts.map(a => a.code), ['ALLERGY_CLASS']);
});

test('plano sem o alérgeno: checado, zero alertas', () => {
    const r = checkAllergies(penicilina, 'Paracetamol 750mg 6/6h. Fisioterapia.');
    assert.equal(r.checked, true);
    assert.equal(r.alerts.length, 0);
    assert.equal(r.allergiesOnRecord, 1);
});

test('paciente inexistente: NÃO checado, com motivo — nunca "sem alertas"', () => {
    const r = checkAllergies(null, 'Dipirona 1g.');
    assert.equal(r.checked, false);
    assert.match(r.reason, /NÃO verificadas/);
});

test('prontuário sem campo de alergias: NÃO checado', () => {
    const r = checkAllergies({ name: 'x' }, 'Dipirona 1g.');
    assert.equal(r.checked, false);
});

test('lista de alergias vazia: checado, e o motivo manda confirmar com o paciente', () => {
    const r = checkAllergies({ allergies: [] }, 'Dipirona 1g.');
    assert.equal(r.checked, true);
    assert.match(r.reason, /confirme com o paciente/);
});

test('limite conhecido: negação também dispara (lado seguro do erro)', () => {
    const r = checkAllergies(dipirona, 'Evitar dipirona.');
    assert.equal(r.alerts.length, 1);
});
