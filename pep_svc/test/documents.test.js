// Rodar: npm test  (dentro de pep_svc)
// Documentos clínicos: autor, signatário, alergia, reassinatura e tipos permitidos.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pep-doc-test-'));
process.env.PEP_DATA_DIR = tmp;
const app = require('../index');

let server;
let base;

test.before(async () => {
    await new Promise(resolve => { server = app.listen(0, '127.0.0.1', resolve); });
    base = `http://127.0.0.1:${server.address().port}/api`;
});

test.after(async () => {
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(tmp, { recursive: true, force: true });
});

async function call(method, url, body) {
    const res = await fetch(base + url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined
    });
    return { status: res.status, body: await res.json() };
}

const medicoA = { id: 'u-a', name: 'Dr. A (teste)', crm: 'CRM-XX 0001', specialty: 'Ortopedia' };
const medicoB = { id: 'u-b', name: 'Dra. B (teste)', crm: 'CRM-XX 0002', specialty: 'Clínica' };
const receita = med => ({ items: [{ medicamento: med, quantidade: '1 cx', via: 'oral', posologia: '6/6h' }] });

// Paciente 1 do seed: alérgico a Penicilina. Paciente 2: alérgico a Dipirona.

async function criar(patient, type, fields, professional = medicoA) {
    return call('POST', `/patients/${patient}/documents`, { type, fields, professional });
}

test('receita com o alérgeno do paciente nasce com alerta de regra', async () => {
    const r = await criar(2, 'receituario_simples', receita('Dipirona 500 mg'));
    assert.equal(r.status, 201);
    assert.equal(r.body.document.status, 'rascunho');
    assert.equal(r.body.document.ruleAlerts.length, 1);
    assert.equal(r.body.document.safety.allergyCheck, 'done');
    assert.equal(r.body.document.authorInfo.id, 'u-a');
});

test('receita sem alérgeno é conferida e não gera alerta', async () => {
    const r = await criar(2, 'receituario_simples', receita('Paracetamol 750 mg'));
    assert.equal(r.status, 201);
    assert.deepEqual(r.body.document.ruleAlerts, []);
    assert.equal(r.body.document.safety.allergyCheck, 'done');
});

test('alergia escrita em observações não dispara: só o que é prescrito é conferido', async () => {
    const r = await criar(2, 'receituario_simples', { ...receita('Paracetamol 750 mg'), observacoes: 'Alérgico a dipirona.' });
    assert.deepEqual(r.body.document.ruleAlerts, []);
});

test('atestado não prescreve: a checagem fica como "não se aplica"', async () => {
    const r = await criar(2, 'atestado', { dias: '3' });
    assert.equal(r.body.document.safety.allergyCheck, 'not_applicable');
});

test('assinar receita com alerta exige reconhecimento explícito', async () => {
    const d = (await criar(2, 'receituario_simples', receita('Dipirona 1 g'))).body.document;
    const semCiencia = await call('POST', `/documents/${d.id}/sign`, { mode: 'manual', professional: medicoA });
    assert.equal(semCiencia.status, 409);
    assert.equal(semCiencia.body.code, 'ALLERGY_ALERT');
    assert.equal(semCiencia.body.ruleAlerts.length, 1);

    const ainda = await call('GET', `/documents/${d.id}`);
    assert.equal(ainda.body.document.status, 'rascunho');
    assert.equal(ainda.body.document.signature, null);

    const comCiencia = await call('POST', `/documents/${d.id}/sign`, { mode: 'manual', professional: medicoA, acknowledgeAlerts: true });
    assert.equal(comCiencia.status, 200);
    assert.equal(comCiencia.body.document.signature.acknowledgedAlerts.length, 1);
});

test('a assinatura grava quem assinou, e o provedor é decidido pelo servidor', async () => {
    const d = (await criar(1, 'atestado', { dias: '2' })).body.document;
    const r = await call('POST', `/documents/${d.id}/sign`, { mode: 'digital', provider: 'ICP-Brasil', professional: medicoA });
    assert.equal(r.status, 200);
    const sig = r.body.document.signature;
    assert.equal(sig.provider, 'simulado');
    assert.equal(sig.simulated, true);
    assert.equal(sig.signer.id, 'u-a');
    assert.equal(sig.signer.crm, 'CRM-XX 0001');
    assert.equal(r.body.document.status, 'assinado_simulado');
    assert.match(sig.tx_hash, /^SIMULADO-/);
});

test('modo manual emite para assinatura à mão, sem se dizer assinado', async () => {
    const d = (await criar(1, 'atestado', { dias: '2' })).body.document;
    const r = await call('POST', `/documents/${d.id}/sign`, { mode: 'manual', professional: medicoA });
    assert.equal(r.body.document.status, 'emitido');
    assert.equal(r.body.document.signature.provider, 'manuscrita');
    assert.equal(r.body.document.signature.simulated, false);
});

test('documento emitido não pode ser assinado de novo nem editado', async () => {
    const d = (await criar(1, 'atestado', { dias: '2' })).body.document;
    const primeira = await call('POST', `/documents/${d.id}/sign`, { mode: 'digital', professional: medicoA });
    const segunda = await call('POST', `/documents/${d.id}/sign`, { mode: 'manual', provider: 'ICP-Brasil', professional: medicoA });
    assert.equal(segunda.status, 409);
    assert.equal(segunda.body.code, 'ALREADY_ISSUED');
    const depois = await call('GET', `/documents/${d.id}`);
    assert.deepEqual(depois.body.document.signature, primeira.body.document.signature);

    const edicao = await call('PUT', `/documents/${d.id}`, { fields: { dias: '30' } });
    assert.equal(edicao.status, 409);
});

test('só quem redigiu assina', async () => {
    const d = (await criar(1, 'atestado', { dias: '2' })).body.document;
    const r = await call('POST', `/documents/${d.id}/sign`, { mode: 'manual', professional: medicoB });
    assert.equal(r.status, 403);
    assert.equal(r.body.code, 'NOT_AUTHOR');
});

test('documento ou assinatura sem profissional identificado é recusado', async () => {
    const semAutor = await call('POST', '/patients/1/documents', { type: 'atestado', fields: {} });
    assert.equal(semAutor.status, 400);
    const d = (await criar(1, 'atestado', {})).body.document;
    const semSignatario = await call('POST', `/documents/${d.id}/sign`, { mode: 'manual' });
    assert.equal(semSignatario.status, 400);
});

test('Notificação de Receita A e B não são tipos aceitos', async () => {
    for (const type of ['notificacao_A', 'notificacao_B', 'toString']) {
        const r = await criar(1, type, receita('x'));
        assert.equal(r.status, 400, type);
    }
});

test('editar o rascunho recalcula o alerta de alergia', async () => {
    const d = (await criar(2, 'receituario_simples', receita('Paracetamol'))).body.document;
    const r = await call('PUT', `/documents/${d.id}`, { fields: receita('Novalgina gotas') });
    assert.equal(r.status, 200);
    assert.equal(r.body.document.ruleAlerts.length, 1);
});

test('item nulo ou malformado na lista é descartado na entrada', async () => {
    const r = await criar(1, 'receituario_simples', { items: [null, 'texto', 7, { medicamento: 'Paracetamol' }] });
    assert.equal(r.status, 201);
    assert.deepEqual(r.body.document.fields.items, [{ medicamento: 'Paracetamol' }]);
});
